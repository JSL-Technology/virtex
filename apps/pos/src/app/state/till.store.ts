import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { VirtexTranslateStore, errorParamsOf, resolveErrorKey, wordCitedParams } from '@virtex/shared/ui-i18n';
import {
  MonoTypeOperatorFunction,
  Observable,
  catchError,
  finalize,
  forkJoin,
  from,
  map,
  of,
  tap,
  throwError,
} from 'rxjs';
import { AuthService } from '../core/auth.service';
import {
  CatalogueItem,
  ContingencyDeclaration,
  MyBranches,
  PosApiService,
  PosContext,
  PosSale,
  PosSaleReturn,
  PosShift,
  ShiftReport,
  TenderMethod,
} from '../core/pos-api.service';
import { TerminalConfigService } from '../core/terminal-config.service';
import { ConnectivityService } from '../core/connectivity.service';
import { OfflineStore } from '../core/offline-store.service';
import { ToastService } from '../core/toast.service';
import {
  CartLine,
  addToCart,
  cartTotals,
  findByCode,
  isOutOfStock,
  repriceCart,
  setQuantity,
} from '../domain/cart';
import { newIdempotencyKey } from '../domain/idempotency';
import { TenderDraft, tenders } from '../domain/payment';
import {
  ContingencyAttestation,
  OfflineHolding,
  QueuedSale,
  isUnreachable,
  offlineTicket,
  paperAllowed,
  takeNumber,
  undeclaredContingency,
} from '../domain/offline-sale';
import { sumAmounts } from '@virtex/shared/money';

/** A ticket set aside while the customer fetches something, to be recalled later. */
export interface ParkedTicket {
  id: string;
  lines: CartLine[];
  customer: string;
  /** The buyer's tax ID, kept with the ticket (absent on a ticket parked by an older till). */
  customerTaxId?: string;
  parkedAt: string;
}

const PARKED_KEY = 'virtex.pos.parked';
/**
 * How many comprobantes a terminal keeps for offline sales: enough for a long outage at a busy
 * counter, few enough that the ones never used — which the company reports to its authority as
 * unused — stay a handful.
 */
const OFFLINE_RESERVE = 20;
/** The longest reference the server keeps of a declared contingency. */
export const CONTINGENCY_REFERENCE_MAX = 64;
/** How often a till cut off from the server, or with sales waiting, tries it again. */
const SYNC_RETRY_MS = 30_000;
/** More than this many tickets on hold is a forgotten queue, not a busy counter. */
const MAX_PARKED = 20;

/**
 * The till's state: what it sells, the shift it sells into, and the ticket being rung up.
 *
 * One store rather than one component holding everything, because four surfaces read and change
 * the same ticket — the catalogue adds to it, the ticket edits it, the payment dialog charges it,
 * the journal reprints and voids what it became — and each of them used to keep its own copy.
 */
@Injectable({ providedIn: 'root' })
export class TillStore {
  private readonly api = inject(PosApiService);
  private readonly auth = inject(AuthService);
  private readonly config = inject(TerminalConfigService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly catalogueStore = inject(VirtexTranslateStore);
  private readonly connectivity = inject(ConnectivityService);
  private readonly offlineStore = inject(OfflineStore);

  readonly terminalId = this.config.terminalId;

  // ── Company context ──────────────────────────────────────────────────────────
  readonly context = signal<PosContext | null>(null);
  readonly currency = computed(() => this.context()?.currency ?? null);
  readonly standardRate = computed(() => this.context()?.standardTaxRate ?? 0);
  readonly taxNeedsConfiguration = computed(
    () => this.context()?.taxRequiresConfiguration === true,
  );

  // ── Catalogue ────────────────────────────────────────────────────────────────
  readonly catalogue = signal<CatalogueItem[]>([]);
  readonly catalogueLoading = signal(false);
  readonly catalogueError = signal(false);
  readonly categories = computed(() => {
    const seen = new Map<string, string>();
    for (const item of this.catalogue()) {
      if (item.categoryId && item.categoryName)
        seen.set(item.categoryId, item.categoryName);
    }
    return [...seen.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  // ── Branches & shift ─────────────────────────────────────────────────────────
  readonly branches = signal<MyBranches['branches']>([]);
  /** The branch a new shift opens in: the cashier's default proposed, changeable before opening. */
  readonly branchId = signal<string | null>(null);
  readonly shift = signal<PosShift | null>(null);
  readonly shiftLoading = signal(true);
  /** Why the till cannot take a sale, as a catalogue key, when it cannot. */
  readonly shiftError = signal<string | null>(null);
  readonly shiftReady = computed(() => this.shift()?.status === 'OPEN');
  /** The open shift was opened by someone else: only a supervisor may ring on it or close it. */
  readonly shiftIsForeign = computed(() => {
    const shift = this.shift();
    const user = this.auth.user();
    return !!shift && !!user && shift.userId !== user.id;
  });
  readonly canSell = computed(
    () =>
      this.shiftReady() &&
      this.auth.canOperate() &&
      (!this.shiftIsForeign() || this.auth.canSupervise()),
  );
  readonly shiftBranchName = computed(() => {
    const id = this.shift()?.branchId;
    const branch = id ? this.branches().find((b) => b.id === id) : null;
    return branch ? `${branch.code} · ${branch.name}` : null;
  });

  // ── Ticket ───────────────────────────────────────────────────────────────────
  readonly lines = signal<CartLine[]>([]);
  /** Empty means the walk-in customer. */
  readonly customer = signal('');
  /** The buyer's tax ID; empty for a consumer sale. Offered where the market takes it at the till. */
  readonly customerTaxId = signal('');
  readonly buyerTaxIdAccepted = computed(() => this.context()?.buyerTaxIdAccepted === true);
  /** The line the keyboard acts on (+, −, Delete). */
  readonly selectedId = signal<string | null>(null);
  readonly totals = computed(() =>
    cartTotals(this.lines(), this.standardRate()),
  );
  readonly charging = signal(false);
  /** The sale just completed, for the receipt dialog. */
  readonly lastSale = signal<PosSale | null>(null);
  readonly parked = signal<ParkedTicket[]>(this.readParked());

  /**
   * The key the NEXT charge is sent with. It survives a failed attempt, so retrying the same cart
   * cannot ring it twice, and is replaced once the sale succeeds or the cart changes.
   */
  private saleKey = newIdempotencyKey();

  // ── Offline ──────────────────────────────────────────────────────────────────
  /** The comprobantes this terminal holds for sales it rings without the server. */
  readonly offlineHolding = signal<OfflineHolding | null>(null);
  /** Sales rung offline that the server has not received yet, oldest first. */
  readonly offlineQueue = signal<QueuedSale[]>([]);
  readonly offlinePending = computed(() => this.offlineQueue().length);
  /** Of those, the ones the server refused for a reason a person must fix. */
  readonly offlineRefused = computed(() => this.offlineQueue().filter((sale) => sale.errorKey).length);
  readonly offlineNumbersLeft = computed(() => this.offlineHolding()?.numbers.length ?? 0);
  /** The contingency the cashier recorded as declared, for sales the server could not cover. */
  readonly contingencyAttestation = signal<ContingencyAttestation | null>(null);
  /** Offline, an e-CF issuer, and no contingency known to cover the next receipt: the till must not print. */
  readonly contingencyMissing = computed(() => {
    const holding = this.offlineHolding();
    return Boolean(holding) && !paperAllowed(holding as OfflineHolding, new Date(), this.contingencyAttestation());
  });
  /** How many calendar days a contingency lasts, where one may be needed. */
  readonly contingencyTermDays = computed(() => this.offlineHolding()?.contingencyTermDays ?? null);
  /** The last moment the registered contingency lets this till issue on paper; null when none does. */
  readonly contingencyUntil = computed(() => {
    const holding = this.offlineHolding();
    return holding?.contingencyRequired ? (holding.contingencyCoveredUntil ?? null) : null;
  });
  /** The queued sales that wait for their contingency to be registered. */
  readonly contingencyUndeclared = computed(() => undeclaredContingency(this.offlineQueue()));
  /** The device has a network, but the last thing asked of the server got no answer. */
  private readonly unanswered = signal(false);
  /** Whether the till is on its own: no network, or no server behind it. */
  readonly offline = computed(() => !this.connectivity.online() || this.unanswered());
  readonly syncing = signal(false);
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Back online: what was rung meanwhile goes to the server first.
    effect(() => {
      // Only the network is watched: what handing the queue over reads must not run this again.
      if (this.connectivity.online()) untracked(() => void this.syncOffline());
    });
  }

  /** Everything the till needs before the first sale, in parallel. */
  init(): void {
    this.loadContext();
    this.loadCatalogue();
    this.loadBranches();
    this.loadShift();
    void this.restoreOffline();
  }

  // ── Loading ──────────────────────────────────────────────────────────────────

  loadContext(): void {
    this.api.context().subscribe({
      next: (context) => this.context.set(context),
      error: () => this.toast.error('pos.context_error'),
    });
  }

  loadCatalogue(): void {
    this.catalogueLoading.set(true);
    this.catalogueError.set(false);
    this.api
      .catalogue()
      .pipe(finalize(() => this.catalogueLoading.set(false)))
      .subscribe({
        next: (items) => {
          this.catalogue.set(items);
          // Keep the open ticket's prices and stock limits current with what was just read.
          this.lines.update((lines) => repriceCart(lines, items));
        },
        error: () => {
          this.catalogueError.set(true);
          this.toast.error('pos.load_products_error');
        },
      });
  }

  /** This device becomes another till: its shift and its parked tickets are that till's. */
  switchTerminal(id: string): boolean {
    if (!this.config.setTerminalId(id)) return false;
    this.parked.set(this.readParked());
    this.loadShift();
    void this.restoreOffline();
    return true;
  }

  private loadBranches(): void {
    this.api.myBranches().subscribe({
      next: (mine) => {
        this.branches.set(mine.branches);
        const proposed =
          mine.defaultBranchId ??
          (mine.branches.length === 1 ? mine.branches[0].id : null) ??
          mine.branches.find((b) => b.isHeadquarters)?.id ??
          null;
        if (!this.branchId()) this.branchId.set(proposed);
      },
      // No branch list: the shift opens where the server decides, as before branches existed.
      error: () => this.branches.set([]),
    });
  }

  /** Adopt the terminal's open shift, if it has one. Opening one is the cashier's act. */
  loadShift(): void {
    this.shiftLoading.set(true);
    this.shiftError.set(null);
    this.api
      .activeShift(this.terminalId())
      .pipe(this.watchServer(), finalize(() => this.shiftLoading.set(false)))
      .subscribe({
        next: (shift) => {
          this.shift.set(shift);
          if (shift?.status === 'OPEN') this.topUpOfflineNumbers();
        },
        error: (err) => {
          // Unreachable, the till keeps the shift it knew: offline it can still sell into it.
          if (isUnreachable(err) && this.shift()) return;
          this.shift.set(null);
          this.shiftError.set(this.errorKey(err, 'pos.shift_error'));
        },
      });
  }

  // ── Shift ────────────────────────────────────────────────────────────────────

  /** Open a shift with the float the cashier counted into the drawer. */
  openShift(openingBalance: number): Observable<PosShift> {
    this.shiftError.set(null);
    return this.api
      .openShift(this.terminalId(), openingBalance, this.branchId())
      .pipe(
        tap((shift) => {
          this.shift.set(shift);
          this.toast.success('pos.shift_opened');
          this.topUpOfflineNumbers();
        }),
        catchError((err) => {
          const key = this.errorKey(err, 'pos.open_shift_error');
          // Someone opened one meanwhile (another tab, another device on this terminal id): adopt it.
          if (key === 'pos.there_already_active_shift_for_this_terminal')
            this.loadShift();
          this.shiftError.set(key);
          this.toast.error(key);
          return throwError(() => err);
        }),
      );
  }

  /**
   * Close with the cash the cashier COUNTED. The till once sent the shift's sales total as the
   * closing balance, so the cash-up compared the takings with themselves and always balanced.
   */
  closeShift(countedCash: number, notes?: string): Observable<PosShift> {
    const shift = this.shift();
    if (!shift) return throwError(() => new Error('no shift'));
    return this.api.closeShift(shift.id, countedCash, notes).pipe(
      tap((closed) => {
        this.shift.set(null);
        const variance = Number(closed?.closingVariance ?? 0);
        if (variance === 0) this.toast.success('pos.shift_closed');
        else this.toast.warning('pos.shift_closed_with_variance');
      }),
      catchError((err) => {
        this.toast.error(this.errorKey(err, 'pos.close_shift_error'));
        return throwError(() => err);
      }),
    );
  }

  report(shiftId: string): Observable<ShiftReport> {
    return this.api.shiftReport(shiftId);
  }

  // ── Ticket editing ───────────────────────────────────────────────────────────

  add(item: CatalogueItem, quantity = 1): boolean {
    if (isOutOfStock(item)) {
      this.toast.warning('pos.out_of_stock_named', { name: item.name });
      return false;
    }
    const change = addToCart(this.lines(), item, quantity);
    if (change.refused) {
      this.toast.warning('pos.not_enough_stock', {
        name: item.name,
        available: change.refused.available,
      });
      return false;
    }
    this.lines.set(change.lines);
    this.selectedId.set(item.id);
    this.cartChanged();
    return true;
  }

  /** A scan or a typed code: adds the exact match, if there is one. */
  addByCode(code: string): boolean {
    const item = findByCode(this.catalogue(), code);
    if (!item) return false;
    return this.add(item);
  }

  setQuantity(productId: string, quantity: number): void {
    const change = setQuantity(this.lines(), productId, quantity);
    if (change.refused) {
      const line = this.lines().find((l) => l.productId === productId);
      this.toast.warning('pos.not_enough_stock', {
        name: line?.name ?? '',
        available: change.refused.available,
      });
      return;
    }
    this.lines.set(change.lines);
    if (!change.lines.some((l) => l.productId === this.selectedId())) {
      this.selectedId.set(change.lines.at(-1)?.productId ?? null);
    }
    this.cartChanged();
  }

  increment(productId: string, delta: number): void {
    const line = this.lines().find((l) => l.productId === productId);
    if (line) this.setQuantity(productId, line.quantity + delta);
  }

  remove(productId: string): void {
    this.setQuantity(productId, 0);
  }

  clearTicket(): void {
    this.lines.set([]);
    this.customer.set('');
    this.customerTaxId.set('');
    this.selectedId.set(null);
    this.cartChanged();
  }

  // ── Parked tickets ───────────────────────────────────────────────────────────

  park(): boolean {
    if (this.lines().length === 0) return false;
    if (this.parked().length >= MAX_PARKED) {
      this.toast.warning('pos.park.limit', { max: MAX_PARKED });
      return false;
    }
    const ticket: ParkedTicket = {
      id: newIdempotencyKey(),
      lines: this.lines(),
      customer: this.customer(),
      customerTaxId: this.customerTaxId(),
      parkedAt: new Date().toISOString(),
    };
    this.parked.update((list) => [...list, ticket]);
    this.writeParked();
    this.clearTicket();
    this.toast.info('pos.park.parked');
    return true;
  }

  /** Bring a parked ticket back. The open one, if any, is parked in its place. */
  recall(id: string): void {
    const ticket = this.parked().find((t) => t.id === id);
    if (!ticket) return;
    const current = this.lines().length
      ? {
          id: newIdempotencyKey(),
          lines: this.lines(),
          customer: this.customer(),
          customerTaxId: this.customerTaxId(),
          parkedAt: new Date().toISOString(),
        }
      : null;
    this.parked.update((list) => [
      ...list.filter((t) => t.id !== id),
      ...(current ? [current] : []),
    ]);
    this.writeParked();
    // Re-priced against today's catalogue: a parked ticket may be hours old.
    this.lines.set(repriceCart(ticket.lines, this.catalogue()));
    this.customer.set(ticket.customer);
    this.customerTaxId.set(ticket.customerTaxId ?? '');
    this.selectedId.set(ticket.lines.at(-1)?.productId ?? null);
    this.cartChanged();
  }

  discardParked(id: string): void {
    this.parked.update((list) => list.filter((t) => t.id !== id));
    this.writeParked();
  }

  // ── Charging ─────────────────────────────────────────────────────────────────

  /**
   * Ring the ticket with these tenders. On success the ticket clears and the sale is kept for the
   * receipt; when the server says the catalogue moved under the till, the ticket is re-priced and
   * the error says so, so the cashier shows the customer the real amount and charges again.
   */
  charge(draft: TenderDraft): Observable<PosSale | null> {
    if (this.charging() || this.lines().length === 0) return of(null);
    const totals = this.totals();
    this.charging.set(true);
    const customer = this.customer().trim();
    const customerTaxId = this.buyerTaxIdAccepted() ? this.customerTaxId().trim() : '';
    // Known to be offline: straight to the reserved comprobantes, without waiting out a timeout.
    if (!this.connectivity.online()) {
      return from(this.chargeOffline(draft, customer, customerTaxId)).pipe(finalize(() => this.charging.set(false)));
    }
    return this.api
      .processSale(
        {
          terminalId: this.terminalId(),
          items: this.lines().map((line) => ({
            productId: line.productId,
            productName: line.name,
            price: line.price,
            quantity: line.quantity,
          })),
          subtotal: totals.subtotal,
          tax: totals.tax,
          total: totals.total,
          ...(customer ? { customerName: customer } : {}),
          ...(customerTaxId ? { customerTaxId } : {}),
          payments: tenders(draft, totals.total),
        },
        this.saleKey,
      )
      .pipe(
        this.watchServer(),
        tap((sale) => {
          this.lastSale.set(sale);
          this.shift.update((shift) =>
            shift
              ? {
                  ...shift,
                  salesCount: shift.salesCount + 1,
                  salesTotal:
                    Math.round(
                      (Number(shift.salesTotal) + Number(sale.total)) * 100,
                    ) / 100,
                }
              : shift,
          );
          this.lines.set([]);
          this.customer.set('');
          this.customerTaxId.set('');
          this.selectedId.set(null);
          this.saleKey = newIdempotencyKey();
          this.toast.success('pos.sale_completed');
          // Reflect the stock the sale consumed.
          this.loadCatalogue();
          if (this.offlinePending()) void this.syncOffline();
        }),
        catchError((err) => {
          // The server could not be reached — not that it refused: the sale is rung offline, on a
          // comprobante reserved for this till, with the same key, so if the attempt did reach the
          // server after all the delivery is recognised as the same sale and refused (see sync).
          if (isUnreachable(err)) return from(this.chargeOffline(draft, customer, customerTaxId));
          const key = this.errorKey(err, 'pos.sale_error');
          if (
            key === 'pos.prices_changed' ||
            key === 'pos.totals_changed' ||
            key === 'pos.product_not_available'
          ) {
            this.loadCatalogue();
            this.cartChanged();
          }
          if (key === 'pos.no_open_shift') this.loadShift();
          this.toast.error(key, this.errorParams(err));
          return throwError(() => err);
        }),
        finalize(() => this.charging.set(false)),
        map((sale) => sale as PosSale | null),
      );
  }

  // ── Offline ──────────────────────────────────────────────────────────────────

  /**
   * Ring the ticket without the server, on the next comprobante reserved for this terminal. The
   * sale is kept on the device before its ticket is shown, and handed to the server when it is
   * back (`syncOffline`). Refused — the cashier sees why — when nothing valid is left to print.
   */
  private async chargeOffline(draft: TenderDraft, customer: string, customerTaxId: string): Promise<PosSale | null> {
    const shift = this.shift();
    if (!shift || shift.status !== 'OPEN') {
      this.toast.error('pos.no_open_shift');
      throw new Error('pos.no_open_shift');
    }
    // A taxpayer's comprobante needs the buyer's RNC checked and a range of its own: online only.
    if (customerTaxId) {
      this.toast.error('pos.offline_buyer_tax_id');
      throw new Error('pos.offline_buyer_tax_id');
    }
    const terminalId = this.terminalId();
    const lines = this.lines();
    const totals = this.totals();
    const payments = tenders(draft, totals.total);
    const key = this.saleKey;
    const issuedAt = new Date();

    const attestation =
      (await this.offlineStore.read<ContingencyAttestation>(this.contingencyKey())) ?? this.contingencyAttestation();
    const current = (await this.offlineStore.read<OfflineHolding>(this.holdingKey())) ?? this.offlineHolding();
    // An e-CF issuer prints a pre-printed comprobante only under a declared contingency (Decreto
    // 587-24, art. 40.2). Refused BEFORE a number is taken or a ticket shown (H-05).
    if (current && !paperAllowed(current, issuedAt, attestation)) {
      this.toast.error('pos.offline_sale.contingency_not_declared');
      throw new Error('pos.offline_sale.contingency_not_declared');
    }
    const sale = await this.offlineStore.exclusive(`numbers.${terminalId}`, async () => {
      const holding = (await this.offlineStore.read<OfflineHolding>(this.holdingKey())) ?? this.offlineHolding();
      const { number, rest } = takeNumber(holding?.numbers ?? [], localDate(issuedAt));
      if (!holding || !number) return null;
      const ticket = offlineTicket({
        id: `offline-${key}`,
        terminalId,
        shiftId: shift.id,
        cashierId: this.auth.user()?.id ?? null,
        lines,
        totals,
        payments,
        customerName: customer || null,
        number,
        issuedAt: issuedAt.toISOString(),
      });
      const queued: QueuedSale = {
        key,
        payload: {
          terminalId,
          items: lines.map((line) => ({ productId: line.productId, productName: line.name, price: line.price, quantity: line.quantity })),
          subtotal: totals.subtotal,
          tax: totals.tax,
          total: totals.total,
          ...(customer ? { customerName: customer } : {}),
          payments,
          offline: { fiscalNumber: number.fiscalNumber, issuedAt: issuedAt.toISOString() },
        },
        sale: ticket,
        ...(holding.contingencyRequired &&
        !(holding.contingencyCoveredUntil && issuedAt.getTime() <= Date.parse(holding.contingencyCoveredUntil)) &&
        attestation
          ? { contingency: attestation }
          : {}),
      };
      // Kept before anything is shown: a ticket printed for a sale the device then forgot would be
      // money in the drawer with no record anywhere.
      const queue = [...((await this.offlineStore.read<QueuedSale[]>(this.queueKey())) ?? []), queued];
      await this.offlineStore.write(this.queueKey(), queue);
      const remaining: OfflineHolding = { ...holding, numbers: rest };
      await this.offlineStore.write(this.holdingKey(), remaining);
      this.offlineQueue.set(queue);
      this.offlineHolding.set(remaining);
      return ticket;
    });
    if (!sale) {
      this.toast.error('pos.offline_sale.no_numbers');
      throw new Error('pos.offline_sale.no_numbers');
    }

    this.lastSale.set(sale);
    this.shift.update((current) =>
      current
        ? {
            ...current,
            salesCount: current.salesCount + 1,
            salesTotal: sumAmounts([Number(current.salesTotal), Number(sale.total)]),
          }
        : current,
    );
    // The stock the sale took, on this till's copy of the catalogue until it can read the server's.
    const sold = new Map(lines.filter((line) => line.kind === 'GOOD').map((line) => [line.productId, line.quantity]));
    this.catalogue.update((items) =>
      items.map((item) => (sold.has(item.id) ? { ...item, stock: Number(item.stock ?? 0) - (sold.get(item.id) ?? 0) } : item)),
    );
    this.lines.set([]);
    this.customer.set('');
    this.customerTaxId.set('');
    this.selectedId.set(null);
    this.saleKey = newIdempotencyKey();
    this.toast.warning(this.offlineHolding()?.contingencyRequired ? 'pos.offline_sale.sold_contingency' : 'pos.offline_sale.sold');
    this.scheduleSync();
    return sale;
  }

  /**
   * Record that the contingency was declared in the DGII's Oficina Virtual, with the reference the
   * declaration gave (H-05). The server cannot be told while the till cannot reach it: the record
   * is kept with every sale it allows, so that whoever registers the contingency once the server is
   * back has its reference and its hour, and the server takes those sales only inside it.
   */
  async attestContingency(reference: string): Promise<void> {
    const value = reference.trim();
    if (!value) return;
    const attestation: ContingencyAttestation = {
      reference: value.slice(0, CONTINGENCY_REFERENCE_MAX),
      attestedAt: new Date().toISOString(),
      attestedBy: this.auth.user()?.id ?? null,
    };
    await this.offlineStore.write(this.contingencyKey(), attestation);
    this.contingencyAttestation.set(attestation);
  }

  /**
   * Register the contingency with the server, and hand over the sales that waited for it. For whoever
   * may do it in the back office (`AuthService.canDeclareContingency`); the server checks it again.
   */
  declareContingency(declaration: ContingencyDeclaration): Observable<unknown> {
    return this.api.declareContingency(declaration).pipe(
      this.watchServer(),
      tap(() => {
        this.toast.success('pos.contingency.declared');
        this.refreshOfflineHolding();
        void this.syncOffline();
      }),
    );
  }

  private contingencyKey(): string {
    return `contingency.${this.terminalId()}`;
  }

  /**
   * Hand the sales rung offline to the server, oldest first, each with the key it was rung with.
   * Received ones leave the queue; one the server refuses stays, with the reason, and is tried again
   * — a contingency declared afterwards, a stock count corrected, and it goes through.
   */
  async syncOffline(): Promise<void> {
    if (this.syncing() || !this.connectivity.online()) return;
    const queue = (await this.offlineStore.read<QueuedSale[]>(this.queueKey())) ?? [];
    if (queue.length === 0) {
      this.offlineQueue.set([]);
      return;
    }
    this.syncing.set(true);
    const terminalId = this.terminalId();
    let unreachable = false;
    let received = 0;
    let newlyRefused = 0;
    try {
      for (const queued of queue) {
        try {
          await lastValueFromSale(this.api.processSale(queued.payload, queued.key).pipe(this.watchServer()));
          received++;
          await this.updateQueue(terminalId, (list) => list.filter((item) => item.key !== queued.key));
        } catch (err) {
          if (isUnreachable(err)) {
            unreachable = true;
            break;
          }
          // The key already carried another body: the online attempt this offline sale stood in for
          // did reach the server and was recorded there. A person must reconcile the two tickets.
          const serverKey = (err as HttpErrorResponse)?.error?.messageKey;
          const errorKey = serverKey === 'common.idempotency_key_reused'
            ? 'pos.offline_sale.duplicate_of_online'
            : this.errorKey(err, 'pos.offline_sale.sync_refused');
          const errorParams = errorParamsOf(err as HttpErrorResponse);
          if (queued.errorKey !== errorKey) newlyRefused++;
          await this.updateQueue(terminalId, (list) =>
            list.map((item) => (item.key === queued.key ? { ...item, errorKey, errorParams } : item)),
          );
        }
      }
    } finally {
      this.syncing.set(false);
    }
    if (received > 0) {
      this.toast.success('pos.offline_sale.synced', { count: received });
      this.loadCatalogue();
      this.loadShift();
    }
    // Said once per reason: the same refusal, retried every half minute, stays on the screen's notice.
    if (newlyRefused > 0 && !unreachable) this.toast.error('pos.offline_sale.sync_refused_count', { count: this.offlineRefused() });
    if (this.offlinePending() > 0) this.scheduleSync();
  }

  /** Keep the terminal's reserve of offline comprobantes full while the server is reachable. */
  topUpOfflineNumbers(): void {
    const terminalId = this.terminalId();
    // The server decides who may reserve; a refusal only means this till sells online only.
    if (!this.connectivity.online()) return;
    this.api
      .reserveOfflineNumbers(terminalId, OFFLINE_RESERVE, newIdempotencyKey())
      .pipe(this.watchServer())
      .subscribe({
        next: (holding) => void this.keepHolding(terminalId, holding),
        // No pre-printed range (or a market without one): the till sells online only, as before.
        error: () => undefined,
      });
  }

  /** What the server holds for this terminal, and says of the contingency, now. */
  refreshOfflineHolding(): void {
    const terminalId = this.terminalId();
    if (!this.connectivity.online()) return;
    this.api
      .offlineNumbers(terminalId)
      .pipe(this.watchServer())
      .subscribe({
        next: (holding) => void this.keepHolding(terminalId, holding),
        error: () => undefined,
      });
  }

  /**
   * Notice whether the server answers. A network with no server behind it (its host is down, the
   * shop's line is up) is an outage like any other: the till says so, offers what an outage needs,
   * and keeps trying until something answers — a refusal included, which is an answer.
   */
  private watchServer<T>(): MonoTypeOperatorFunction<T> {
    return tap({
      next: () => this.unanswered.set(false),
      error: (error: unknown) => {
        this.unanswered.set(isUnreachable(error));
        if (this.unanswered()) this.scheduleSync();
      },
    });
  }

  private async keepHolding(terminalId: string, holding: OfflineHolding): Promise<void> {
    await this.offlineStore.exclusive(`numbers.${terminalId}`, async () => {
      // A number a queued sale printed is still free on the server until that sale arrives.
      const queue = (await this.offlineStore.read<QueuedSale[]>(`queue.${terminalId}`)) ?? [];
      const printed = new Set(queue.map((item) => item.payload.offline.fiscalNumber));
      const kept: OfflineHolding = { ...holding, numbers: holding.numbers.filter((number) => !printed.has(number.fiscalNumber)) };
      await this.offlineStore.write(`holding.${terminalId}`, kept);
      // The server answered: what it says about the contingency replaces the cashier's record,
      // which was for the outage now over and must not open the next one (H-05).
      await this.offlineStore.write<ContingencyAttestation | null>(`contingency.${terminalId}`, null);
      if (terminalId === this.terminalId()) {
        this.offlineHolding.set(kept);
        this.contingencyAttestation.set(null);
      }
    });
  }

  private async restoreOffline(): Promise<void> {
    this.offlineHolding.set(await this.offlineStore.read<OfflineHolding>(this.holdingKey()));
    this.contingencyAttestation.set(await this.offlineStore.read<ContingencyAttestation>(this.contingencyKey()));
    this.offlineQueue.set((await this.offlineStore.read<QueuedSale[]>(this.queueKey())) ?? []);
    await this.syncOffline();
  }

  private async updateQueue(terminalId: string, change: (queue: QueuedSale[]) => QueuedSale[]): Promise<void> {
    await this.offlineStore.exclusive(`numbers.${terminalId}`, async () => {
      const next = change((await this.offlineStore.read<QueuedSale[]>(`queue.${terminalId}`)) ?? []);
      await this.offlineStore.write(`queue.${terminalId}`, next);
      if (terminalId === this.terminalId()) this.offlineQueue.set(next);
    });
  }

  private scheduleSync(): void {
    if (this.retryTimer || typeof setTimeout === 'undefined') return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      // With nothing to hand over, asking what the till holds tells whether the server is back.
      if (this.offlinePending() > 0) void this.syncOffline();
      else this.refreshOfflineHolding();
    }, SYNC_RETRY_MS);
  }

  private holdingKey(): string {
    return `holding.${this.terminalId()}`;
  }

  private queueKey(): string {
    return `queue.${this.terminalId()}`;
  }

  // ── Journal ──────────────────────────────────────────────────────────────────

  sales(): Observable<PosSale[]> {
    const shift = this.shift();
    return shift ? this.api.listSales(shift.id) : of([]);
  }

  /** Send a ticket the authority rejected again, corrected (audit 2026-12-12, N-02). */
  reissueRejectedSale(sale: PosSale, reason: string): Observable<PosSale> {
    return this.api.reissueRejectedSale(sale.id, { reason }, newIdempotencyKey());
  }

  voidSale(sale: PosSale, reason: string): Observable<PosSale> {
    return this.api.voidSale(sale.id, reason, newIdempotencyKey()).pipe(
      tap((voided) => {
        this.shift.update((shift) =>
          shift
            ? {
                ...shift,
                salesCount: Math.max(0, shift.salesCount - 1),
                salesTotal:
                  Math.round(
                    (Number(shift.salesTotal) - Number(voided.total)) * 100,
                  ) / 100,
                voidedCount: (shift.voidedCount ?? 0) + 1,
              }
            : shift,
        );
        this.toast.success('pos.void.done');
        this.loadCatalogue();
      }),
      catchError((err) => {
        this.toast.error(this.errorKey(err, 'pos.void.error'), this.errorParams(err));
        return throwError(() => err);
      }),
    );
  }

  /** A sale of any shift, by the comprobante on its ticket; null when none carries it. */
  findSaleByFiscalNumber(fiscalNumber: string): Observable<PosSale | null> {
    return this.api.findSaleByFiscalNumber(fiscalNumber).pipe(map((sales) => sales[0] ?? null));
  }

  saleReturns(saleId: string): Observable<PosSaleReturn[]> {
    return this.api.saleReturns(saleId);
  }

  /**
   * Return goods of a sale. One idempotency key per return the supervisor confirms: a retry after
   * a lost response gets the return already recorded, not a second refund. The drawer's expected
   * cash drops by what was refunded in cash.
   */
  returnSale(
    sale: PosSale,
    lines: Array<{ lineIndex: number; quantity: number }>,
    refundMethod: TenderMethod,
    reason: string,
    idempotencyKey: string,
  ): Observable<PosSaleReturn> {
    return this.api
      .returnSale(sale.id, { terminalId: this.terminalId(), lines, refundMethod, reason }, idempotencyKey)
      .pipe(
        tap((saleReturn) => {
          const total = Number(saleReturn.total);
          this.shift.update((shift) =>
            shift
              ? {
                  ...shift,
                  refundsCount: (shift.refundsCount ?? 0) + 1,
                  refundsTotal: sumAmounts([Number(shift.refundsTotal ?? 0), total]),
                  cashRefundsTotal:
                    saleReturn.refundMethod === 'cash'
                      ? sumAmounts([Number(shift.cashRefundsTotal ?? 0), total])
                      : shift.cashRefundsTotal,
                }
              : shift,
          );
          this.toast.success('pos.return.done');
          this.loadCatalogue();
        }),
        catchError((err) => {
          const key = this.errorKey(err, 'pos.return.error');
          if (key === 'pos.return_needs_open_shift') this.loadShift();
          this.toast.error(key, this.errorParams(err));
          return throwError(() => err);
        }),
      );
  }

  /** Load both the report and the sales of the open shift (the X report screen). */
  shiftOverview(): Observable<{
    report: ShiftReport;
    sales: PosSale[];
  } | null> {
    const shift = this.shift();
    if (!shift) return of(null);
    return forkJoin({
      report: this.api.shiftReport(shift.id),
      sales: this.api.listSales(shift.id),
    });
  }

  /**
   * The key a failure is shown with, or the caller's own when the server said nothing specific.
   * Never the server's own sentence: it is written for whoever reads the logs, and forwarding it
   * is how an English string reached a Spanish till.
   */
  errorKey(err: unknown, fallback: string): string {
    const key = resolveErrorKey(
      err as HttpErrorResponse,
      // Asked of the catalogue, not of `instant`: that words a missing key too («[[key]]», or its last
      // segment in English), so every key seemed to exist and the caller's own sentence never showed.
      (candidate) => this.catalogueStore.canWord(this.translate, candidate),
    );
    return key === 'errors.unexpected' ||
      /^errors\.http_(400|409|422)$/.test(key)
      ? fallback
      : key;
  }

  /**
   * The parameters a failure's key is worded with. What the server cites by key (the rules a
   * document breaks, say) arrives untranslated and is worded here in the till's language, so a
   * refusal names its reasons instead of showing a raw list (QA-05).
   */
  errorParams(err: unknown): Record<string, unknown> {
    return wordCitedParams(this.translate, errorParamsOf(err as HttpErrorResponse));
  }

  /** Why the server refused a queued sale, worded now, so it follows the till's language. */
  refusalParams(sale: QueuedSale): Record<string, unknown> {
    return wordCitedParams(this.translate, sale.errorParams ?? {});
  }

  private cartChanged(): void {
    this.saleKey = newIdempotencyKey();
  }

  private readParked(): ParkedTicket[] {
    try {
      const raw = localStorage.getItem(
        `${PARKED_KEY}.${this.config.terminalId()}`,
      );
      const list = raw ? (JSON.parse(raw) as ParkedTicket[]) : [];
      return Array.isArray(list)
        ? list.filter((t) => t && Array.isArray(t.lines)).slice(0, MAX_PARKED)
        : [];
    } catch {
      return [];
    }
  }

  private writeParked(): void {
    try {
      localStorage.setItem(
        `${PARKED_KEY}.${this.config.terminalId()}`,
        JSON.stringify(this.parked()),
      );
    } catch {
      // Blocked storage: parked tickets last for this page load only.
    }
  }
}

/** The device's calendar date, `YYYY-MM-DD`: the day a comprobante's expiry is checked against. */
function localDate(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

function lastValueFromSale(source: Observable<PosSale>): Promise<PosSale> {
  return new Promise<PosSale>((resolve, reject) => {
    source.subscribe({ next: resolve, error: reject });
  });
}
