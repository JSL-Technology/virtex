import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CashCountLine, Consent, type TenderMethod } from '@virtex/shared/types';
import { FormatService } from '@virtex/shared/ui-i18n';
import {
  Observable,
  catchError,
  finalize,
  forkJoin,
  from,
  map,
  of,
  switchMap,
  tap,
  throwError,
} from 'rxjs';
import { AuthService } from '../core/auth.service';
import {
  CatalogueItem,
  MyBranches,
  PosApiService,
  PosContext,
  PosSale,
  PosSaleReturn,
  PosShift,
  ShiftReport,
} from '../core/pos-api.service';
import { TerminalConfigService } from '../core/terminal-config.service';
import { ConnectivityService } from '../core/connectivity.service';
import { ErrorWordsService } from '../core/error-words.service';
import { TillScopeService } from '../core/till-scope.service';
import { ToastService } from '../core/toast.service';
import {
  CartLine,
  CartChange,
  PricedLine,
  addToCart,
  cartTotals,
  firstPastDiscountLimit,
  isOutOfStock,
  needsSerial,
  priceLines,
  repriceCart,
  setQuantity,
} from '../domain/cart';
import { newIdempotencyKey } from '../domain/idempotency';
import { TenderDraft, changeDue, tenders } from '../domain/payment';
import { DocumentRefused } from '../domain/document-refused';
import { isUnreachable } from '../domain/offline-sale';
import { saleItems } from '../domain/sale-items';
import { resolveScan } from '../domain/scan';
import { DevicesService } from '../devices/devices.service';
import { grantedDiscount, roundQuantity, sumAmounts, sumInCurrency, type Discount } from '@virtex/shared/money';
import { OfflineTillStore } from './offline-till.store';

/** A ticket set aside while the customer fetches something, to be recalled later. */
export interface ParkedTicket {
  id: string;
  lines: CartLine[];
  customer: string;
  /** The buyer's tax ID, kept with the ticket (absent on a ticket parked by an older till). */
  customerTaxId?: string;
  /** The discount on the whole ticket; absent or null: none (the lines carry their own). */
  ticketDiscount?: Discount | null;
  parkedAt: string;
}

const PARKED_KEY = 'virtex.pos.parked';
/** More than this many tickets on hold is a forgotten queue, not a busy counter. */
const MAX_PARKED = 20;

/** Refusals for want of the receipt the market requires: the till re-reads what it knows. */
const RECEIPT_REFUSALS: ReadonlySet<string> = new Set([
  'pos.consumer_receipt_unavailable',
  'pos.issuer_tax_id_required',
  'pos.fiscal_attributes_missing',
]);
/** Refusals of a discount: the till re-reads the policy, which may have changed since it was read. */
const DISCOUNT_REFUSALS: ReadonlySet<string> = new Set([
  'pos.discount_exceeds_line',
  'pos.discount_needs_supervisor',
  'pos.discount_supervisor_only',
]);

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
  private readonly words = inject(ErrorWordsService);
  private readonly format = inject(FormatService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly scopes = inject(TillScopeService);
  private readonly offline = inject(OfflineTillStore);
  private readonly devices = inject(DevicesService);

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
  /** The asker sees the shift whole: theirs, or theirs to supervise. Another's comes without its money (V5). */
  readonly shiftIsMine = computed(() => !this.shiftIsForeign() || this.auth.canSupervise());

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
  /**
   * Why no sale can carry the receipt the market requires, as the message to show above the ticket
   * (audit 2026-11-07, INV-02); null when it can, or where the market requires none. The server
   * checks every sale anyway: a range can run out after this was read.
   */
  readonly receiptBlocked = computed<{ key: string; params: Record<string, unknown> } | null>(() => {
    const receipt = this.context()?.fiscalReceipt;
    if (!receipt?.required || !receipt.blocker) return null;
    switch (receipt.blocker) {
      case 'issuer_tax_id':
        return { key: 'pos.issuer_tax_id_required', params: {} };
      case 'fiscal_attributes':
        // What every receipt declares and the company has not set (audit 2026-12-13, F-06).
        return { key: 'pos.fiscal_attributes_missing', params: { fields: (receipt.missingFields ?? []).join(', ') } };
      default:
        return { key: 'pos.consumer_receipt_unavailable', params: { types: receipt.types.join(', ') } };
    }
  });
  /** The line the keyboard acts on (+, −, Delete). */
  readonly selectedId = signal<string | null>(null);
  /** The discount on the whole ticket, spread over its lines (audit 2026-11-07, INV-04); null: none. */
  readonly ticketDiscount = signal<Discount | null>(null);
  /** Every line as the sale charges it: its own discount, its share of the ticket's, its tax. */
  readonly pricedLines = computed<PricedLine[]>(() => priceLines(this.lines(), this.ticketDiscount(), this.currency()));
  readonly totals = computed(() =>
    cartTotals(this.pricedLines(), this.standardRate(), this.currency()),
  );
  /**
   * The most a cashier grants on a line on their own, in basis points of the line's amount; null
   * while the server has not said, and a till that does not know the policy offers no discount.
   */
  readonly discountLimitBps = computed<number | null>(() => {
    const limit = this.context()?.cashierDiscountLimitBps;
    return typeof limit === 'number' && Number.isFinite(limit) ? limit : null;
  });
  readonly discountsOffered = computed(() => this.discountLimitBps() !== null);
  /**
   * Why the open ticket cannot be charged by whoever is signed in, for a discount more than a
   * cashier grants: the server would refuse it. A limit lowered since the discount was granted, a
   * quantity cut under an amount off, a supervisor's ticket recalled by a cashier — the ticket says
   * so and the charge waits for a supervisor or a smaller discount. Null when nothing is past it.
   */
  readonly discountPastLimit = computed<{ key: string; params: Record<string, unknown> } | null>(() =>
    this.discountRefusal(this.lines(), this.ticketDiscount()),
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

  /**
   * The key of an online request that was never answered. It may have been carried out all the same,
   * so the sale that ends up ringing it offline says which one it stood in for.
   */
  private lostAttempt: string | null = null;
  /** Whose till this page last was. */
  private servedScope: string | null = null;

  constructor() {
    // The server has what was rung offline: the shift's takings and the stock are its own again.
    this.offline.delivered.pipe(takeUntilDestroyed()).subscribe(() => {
      this.loadCatalogue();
      this.loadShift();
    });
  }

  /** Everything the till needs before the first sale, in parallel. */
  init(): void {
    this.startAs(this.scopes.scope());
    this.loadContext();
    this.loadCatalogue();
    this.loadBranches();
    this.loadShift();
    void this.offline.restore();
  }

  /**
   * The ticket being rung and the shift survive a cashier signing in again on the same page; never
   * a sign-in to another company, whose products and drawer they are not.
   */
  private startAs(scope: string): void {
    if (this.servedScope !== null && this.servedScope !== scope) {
      this.clearTicket();
      this.lostAttempt = null;
      this.shift.set(null);
      this.lastSale.set(null);
      this.catalogue.set([]);
      this.branches.set([]);
      this.branchId.set(null);
    }
    this.servedScope = scope;
    this.parked.set(this.readParked());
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
      .catalogue(this.terminalId())
      .pipe(finalize(() => this.catalogueLoading.set(false)))
      .subscribe({
        next: (items) => {
          this.catalogue.set(items);
          // Keep the open ticket's prices and stock limits current with what was just read.
          this.lines.update((lines) => repriceCart(lines, items, this.currency()));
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
    this.servedScope = this.scopes.scope();
    this.parked.set(this.readParked());
    this.loadShift();
    // Another till may sell from another branch's warehouse: its stock is read again (INV-07).
    this.loadCatalogue();
    void this.offline.restore();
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
      .pipe(this.connectivity.watch(), finalize(() => this.shiftLoading.set(false)))
      .subscribe({
        next: (shift) => {
          this.shift.set(shift);
          if (shift?.status === 'OPEN') void this.offline.prepare(true);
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
  openShift(openingBalance: number, openingCount?: CashCountLine[]): Observable<PosShift> {
    this.shiftError.set(null);
    return this.api
      .openShift(this.terminalId(), openingBalance, this.branchId(), openingCount)
      .pipe(
        tap((shift) => {
          this.shift.set(shift);
          this.toast.success('pos.shift_opened');
          // The float goes in the drawer (V6).
          void this.devices.openDrawer();
          void this.offline.prepare(true);
          // A new shift re-reads what the till may issue: a range registered since is now in force.
          this.loadContext();
          // And what it can sell: the shift's branch decides the warehouse its sales leave from (INV-07).
          this.loadCatalogue();
        }),
        catchError((err) => {
          const key = this.errorKey(err, 'pos.open_shift_error');
          // Someone opened one meanwhile (another tab, another device on this terminal id): adopt it.
          if (key === 'pos.there_already_active_shift_for_this_terminal')
            this.loadShift();
          this.shiftError.set(key);
          // A count that does not add up names both amounts (V5).
          this.toast.error(key, this.inCurrency(this.errorParams(err), ['value', 'counted', 'stated']));
          return throwError(() => err);
        }),
      );
  }

  /**
   * A supervisor opens the drawer with no sale (V6): the opening and its reason are recorded on the
   * shift first, and the drawer opens only once the server has them. True when it opened.
   */
  openDrawerWithoutSale(reason: string, consent: Consent<'open_till_drawer'>): Observable<boolean> {
    const shift = this.shift();
    if (!shift) return throwError(() => new Error('no shift'));
    return this.api.recordDrawerOpening(shift.id, reason, consent).pipe(
      switchMap(() => from(this.devices.openDrawer())),
      tap((opened) => {
        if (opened) this.toast.success('pos.drawer.opened');
        else this.toast.warning('pos.drawer.recorded_not_opened');
      }),
      catchError((err) => {
        this.toast.error(this.errorKey(err, 'pos.drawer.open_error'));
        return throwError(() => err);
      }),
    );
  }

  /**
   * Close with the cash the cashier COUNTED. The till once sent the shift's sales total as the
   * closing balance, so the cash-up compared the takings with themselves and always balanced.
   */
  closeShift(countedCash: number, consent: Consent<'close_till_shift'>, notes?: string, count?: CashCountLine[]): Observable<PosShift> {
    const shift = this.shift();
    if (!shift) return throwError(() => new Error('no shift'));
    return this.api.closeShift(shift.id, countedCash, consent, notes, count).pipe(
      tap((closed) => {
        this.shift.set(null);
        // The counted cash comes out of the drawer (V6).
        void this.devices.openDrawer();
        this.offline.shiftClosed();
        const variance = Number(closed?.closingVariance ?? 0);
        if (variance === 0) this.toast.success('pos.shift_closed');
        else this.toast.warning('pos.shift_closed_with_variance');
      }),
      catchError((err) => {
        // A difference above what a cashier may close with names both amounts.
        this.toast.error(
          this.errorKey(err, 'pos.close_shift_error'),
          this.inCurrency(this.errorParams(err), ['variance', 'threshold', 'value', 'counted', 'stated']),
        );
        return throwError(() => err);
      }),
    );
  }

  report(shiftId: string): Observable<ShiftReport> {
    return this.api.shiftReport(shiftId);
  }

  // ── Ticket editing ───────────────────────────────────────────────────────────

  add(item: CatalogueItem, quantity?: number, serial?: string): boolean {
    // A weighed product waits for its weight: the scale, or the cashier where there is none (V6).
    if (item.weighed && quantity === undefined) {
      if (isOutOfStock(item)) {
        this.toast.warning('pos.out_of_stock_named', { name: item.name });
        return false;
      }
      this.weighPending.set(item);
      return true;
    }
    quantity ??= 1;
    if (isOutOfStock(item)) {
      this.toast.warning('pos.out_of_stock_named', { name: item.name });
      return false;
    }
    // A serial product waits for its serial: the till asks for it, and `addSerial` adds the unit.
    if (needsSerial(item) && !serial) {
      this.serialPending.set(item);
      return true;
    }
    const change = addToCart(this.lines(), item, this.currency(), quantity, serial);
    if (change.refused) {
      this.refusedChange(change.refused, item.name);
      return false;
    }
    this.lines.set(change.lines);
    this.selectedId.set(item.id);
    this.cartChanged();
    return true;
  }

  /** The serial product the till is asking a serial for (V4); null when it is asking for none. */
  readonly serialPending = signal<CatalogueItem | null>(null);

  /** The serial scanned for the pending product: adds that unit, and stops asking. */
  addSerial(serial: string): boolean {
    const item = this.serialPending();
    if (!item) return false;
    const added = this.add(item, 1, serial);
    if (added) this.serialPending.set(null);
    return added;
  }

  cancelSerial(): void {
    this.serialPending.set(null);
  }

  /** The weighed product the till is asking a weight for (V6); null when it is asking for none. */
  readonly weighPending = signal<CatalogueItem | null>(null);

  /** The weight for the pending product, from the scale or typed: adds the line, and stops asking. */
  addWeighed(quantity: number): boolean {
    const item = this.weighPending();
    if (!item || !(quantity > 0)) return false;
    const added = this.add(item, roundQuantity(quantity));
    if (added) this.weighPending.set(null);
    return added;
  }

  cancelWeigh(): void {
    this.weighPending.set(null);
  }

  /**
   * A scan or a typed code (V6): an exact barcode or SKU; a scale label, whose weight or price is
   * the line's quantity; a GS1 2D code, whose serial fills a serial product's line. True when the
   * code was handled — added, or refused with a reason the cashier is told — so the box is cleared
   * for the next scan; false when nothing answers to it.
   */
  addByCode(code: string): boolean {
    const scan = resolveScan(code, this.catalogue(), this.context()?.scaleLabelFormats ?? []);
    if (scan.kind === 'unknown') return false;
    if (scan.kind === 'refused') {
      this.toast.warning(`pos.scan.${scan.reason}`, scan.params);
      return true;
    }
    if (scan.serial && needsSerial(scan.item)) return this.add(scan.item, 1, scan.serial);
    return this.add(scan.item, scan.quantity);
  }

  setQuantity(productId: string, quantity: number): void {
    const change = setQuantity(this.lines(), productId, quantity, this.currency());
    if (change.refused) {
      const line = this.lines().find((l) => l.productId === productId);
      this.refusedChange(change.refused, line?.name ?? '');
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
    if (!line) return;
    // One more unit of a serial product is one more scanned serial: ask for it (V4).
    // A weighed line grows by weighing more, never by a whole kilo; it shrinks by removing it (V6).
    if (line.weighed) {
      const item = this.catalogue().find((i) => i.id === productId);
      if (delta > 0 && item) this.weighPending.set(item);
      else if (delta < 0) this.toast.info('pos.weigh.remove_to_reweigh', { name: line.name });
      return;
    }
    if (line.serials && delta > 0) {
      const item = this.catalogue().find((i) => i.id === productId);
      if (item) {
        this.serialPending.set(item);
        return;
      }
    }
    this.setQuantity(productId, line.quantity + delta);
  }

  remove(productId: string): void {
    this.setQuantity(productId, 0);
  }

  clearTicket(): void {
    this.emptyTicket();
    this.cartChanged();
  }

  // ── Discounts ────────────────────────────────────────────────────────────────

  /**
   * Grant a discount on a line, or take it off (null). Refused, and said, when it is more than a
   * cashier grants on their own and whoever is signed in is not a supervisor: the server would
   * refuse the sale (audit 2026-11-07, INV-04). Taking a discount off is never refused.
   */
  setLineDiscount(productId: string, discount: Discount | null): boolean {
    if (!this.lines().some((line) => line.productId === productId)) return false;
    const granted = grantedDiscount(discount, this.currency());
    const lines = this.lines().map((line) => (line.productId === productId ? { ...line, discount: granted } : line));
    if (granted && !this.discountAllowed(lines, this.ticketDiscount())) return false;
    this.lines.set(lines);
    this.cartChanged();
    return true;
  }

  /** Grant a discount on the whole ticket, or take it off (null); refused as a line's is. */
  setTicketDiscount(discount: Discount | null): boolean {
    const granted = grantedDiscount(discount, this.currency());
    if (granted && !this.discountAllowed(this.lines(), granted)) return false;
    this.ticketDiscount.set(granted);
    this.cartChanged();
    return true;
  }

  /**
   * Why whoever is signed in cannot grant these discounts on their own, naming the first line past
   * the cashier's limit, as the message the server would refuse the sale with; null when they can.
   */
  discountRefusal(
    lines: readonly CartLine[],
    ticket: Discount | null,
  ): { key: string; params: Record<string, unknown> } | null {
    const limit = this.discountLimitBps();
    if (limit === null || this.auth.canSupervise()) return null;
    const past = firstPastDiscountLimit(priceLines(lines, ticket, this.currency()), limit, this.currency());
    if (!past) return null;
    return limit > 0
      ? { key: 'pos.discount_needs_supervisor', params: this.format.localizeParams({ product: past.line.name, limit: limit / 100 }) }
      : { key: 'pos.discount_supervisor_only', params: { product: past.line.name } };
  }

  private discountAllowed(lines: readonly CartLine[], ticket: Discount | null): boolean {
    if (!this.discountsOffered()) return false;
    const refusal = this.discountRefusal(lines, ticket);
    if (!refusal) return true;
    this.toast.warning(refusal.key, refusal.params);
    return false;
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
      ticketDiscount: this.ticketDiscount(),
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
          ticketDiscount: this.ticketDiscount(),
          parkedAt: new Date().toISOString(),
        }
      : null;
    this.parked.update((list) => [
      ...list.filter((t) => t.id !== id),
      ...(current ? [current] : []),
    ]);
    this.writeParked();
    // Re-priced against today's catalogue: a parked ticket may be hours old.
    this.lines.set(repriceCart(ticket.lines, this.catalogue(), this.currency()));
    this.customer.set(ticket.customer);
    this.customerTaxId.set(ticket.customerTaxId ?? '');
    this.ticketDiscount.set(grantedDiscount(ticket.ticketDiscount, this.currency()));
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
    // A discount past what the signed-in user grants: the server would refuse it, so it never leaves.
    const refusal = this.discountPastLimit();
    if (refusal) {
      this.toast.error(refusal.key, refusal.params);
      return throwError(() => new Error(refusal.key));
    }
    const totals = this.totals();
    const items = saleItems(this.pricedLines());
    this.charging.set(true);
    const customer = this.customer().trim();
    const customerTaxId = this.buyerTaxIdAccepted() ? this.customerTaxId().trim() : '';
    // Known to be offline: straight to the reserved comprobantes, without waiting out a timeout.
    if (!this.connectivity.online()) {
      return from(this.ringOffline(draft, customer, customerTaxId)).pipe(finalize(() => this.charging.set(false)));
    }
    const key = this.saleKey;
    return this.api
      .processSale(
        {
          terminalId: this.terminalId(),
          items,
          subtotal: totals.subtotal,
          tax: totals.tax,
          total: totals.total,
          ...(customer ? { customerName: customer } : {}),
          ...(customerTaxId ? { customerTaxId } : {}),
          payments: tenders(draft, totals.total, this.currency()),
        },
        key,
      )
      .pipe(
        this.connectivity.watch(),
        tap((sale) => {
          this.answeredFor(key);
          this.lastSale.set(sale);
          this.shift.update((shift) =>
            shift
              ? {
                  ...shift,
                  salesCount: shift.salesCount + 1,
                  salesTotal: sumInCurrency([Number(shift.salesTotal), Number(sale.total)], this.currency()),
                }
              : shift,
          );
          this.emptyTicket();
          this.saleKey = newIdempotencyKey();
          this.toast.success('pos.sale_completed');
          // Reflect the stock the sale consumed.
          this.loadCatalogue();
          if (this.offline.pending()) void this.offline.sync();
        }),
        catchError((err) => {
          // The server could not be reached — not that it refused: the sale is rung offline, and
          // says which request it stands in for, because that one may have arrived after all.
          if (isUnreachable(err)) {
            this.lostAttempt = key;
            return from(this.ringOffline(draft, customer, customerTaxId));
          }
          this.answeredFor(key);
          const reason = this.errorKey(err, 'pos.sale_error');
          if (
            reason === 'pos.prices_changed' ||
            reason === 'pos.totals_changed' ||
            reason === 'pos.product_not_available'
          ) {
            this.loadCatalogue();
            this.cartChanged();
          }
          if (reason === 'pos.no_open_shift') this.loadShift();
          if (RECEIPT_REFUSALS.has(reason) || DISCOUNT_REFUSALS.has(reason)) this.loadContext();
          const params = this.errorParams(err);
          this.toast.error(reason, DISCOUNT_REFUSALS.has(reason) ? this.format.localizeParams(params) : params);
          return throwError(() => err);
        }),
        finalize(() => this.charging.set(false)),
        map((sale) => sale as PosSale | null),
      );
  }

  /**
   * Ring the ticket without the server (`OfflineTillStore.ring`), and take it off this till's own
   * copy of the shift and the stock until it can read the server's. Refused — the cashier sees why —
   * when nothing valid can be issued.
   */
  private async ringOffline(draft: TenderDraft, customerName: string, customerTaxId: string): Promise<PosSale> {
    const shift = this.shift();
    const lines = this.lines();
    const totals = this.totals();
    try {
      if (shift?.status !== 'OPEN') throw new DocumentRefused('pos.no_open_shift');
      if (customerTaxId && !customerName) throw new DocumentRefused('pos.buyer_name_required');
      const { sale, route } = await this.offline.ring({
        shift,
        lines: this.pricedLines(),
        totals,
        payments: tenders(draft, totals.total, this.currency()),
        currency: this.currency(),
        changeDue: changeDue(draft, totals.total, this.currency()),
        customerName,
        customerTaxId,
        attemptKey: this.lostAttempt,
      });
      this.lostAttempt = null;
      this.lastSale.set(sale);
      this.shift.update((current) =>
        current
          ? { ...current, salesCount: current.salesCount + 1, salesTotal: sumInCurrency([Number(current.salesTotal), Number(sale.total)], this.currency()) }
          : current,
      );
      const sold = new Map(lines.filter((line) => line.kind === 'GOOD').map((line) => [line.productId, line.quantity]));
      this.catalogue.update((items) =>
        items.map((item) => (sold.has(item.id) ? { ...item, stock: Number(item.stock ?? 0) - (sold.get(item.id) ?? 0) } : item)),
      );
      this.clearTicket();
      if (route === 'ELECTRONIC') this.toast.success('pos.offline_sale.sold_electronic');
      else this.toast.warning(this.offline.holding()?.contingencyRequired ? 'pos.offline_sale.sold_contingency' : 'pos.offline_sale.sold');
      return sale;
    } catch (error) {
      if (error instanceof DocumentRefused) this.toast.error(error.messageKey, this.words.cited(error.params));
      else this.toast.error('pos.offline_sale.not_kept');
      throw error;
    }
  }

  /** The server said what became of a request: it is no longer one that may have gone through unseen. */
  private answeredFor(key: string): void {
    if (this.lostAttempt === key) this.lostAttempt = null;
  }

  // ── Journal ──────────────────────────────────────────────────────────────────

  sales(): Observable<PosSale[]> {
    const shift = this.shift();
    return shift ? this.api.listSales(shift.id) : of([]);
  }

  /** Send a ticket the authority rejected again, corrected (audit 2026-12-12, N-02). */
  reissueRejectedSale(sale: PosSale, reason: string, consent: Consent<'reissue_till_sale'>): Observable<PosSale> {
    return this.api.reissueRejectedSale(sale.id, { reason }, newIdempotencyKey(), consent);
  }

  voidSale(sale: PosSale, reason: string, consent: Consent<'void_till_sale'>): Observable<PosSale> {
    return this.api.voidSale(sale.id, reason, newIdempotencyKey(), consent).pipe(
      tap((voided) => {
        this.shift.update((shift) =>
          shift
            ? {
                ...shift,
                salesCount: Math.max(0, shift.salesCount - 1),
                salesTotal: sumInCurrency([Number(shift.salesTotal), -Number(voided.total)], this.currency()),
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
    consent: Consent<'return_till_sale'>,
  ): Observable<PosSaleReturn> {
    return this.api
      .returnSale(sale.id, { terminalId: this.terminalId(), lines, refundMethod, reason }, idempotencyKey, consent)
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
   * The server names amounts as plain numbers, so that each reader formats them; the till shows
   * them in its own currency and the tenant's number format.
   */
  private inCurrency(params: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
    const shown = { ...params };
    for (const key of keys) {
      const value = shown[key];
      const amount = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
      if (Number.isFinite(amount)) shown[key] = this.format.money(amount, this.currency());
    }
    return shown;
  }

  /**
   * The key a failure is shown with, or the caller's own when the server said nothing specific.
   * Never the server's own sentence: it is written for whoever reads the logs, and forwarding it
   * is how an English string reached a Spanish till.
   */
  errorKey(err: unknown, fallback: string): string {
    return this.words.key(err, fallback);
  }

  /** What that key is worded with, in the till's language. */
  errorParams(err: unknown): Record<string, unknown> {
    return this.words.params(err);
  }

  /** Why the ticket did not change, said at the counter. */
  private refusedChange(refused: NonNullable<CartChange['refused']>, name: string): void {
    switch (refused.reason) {
      case 'not_enough_stock':
        this.toast.warning('pos.not_enough_stock', { name, available: refused.available });
        return;
      case 'serial_required':
        this.toast.warning('pos.serial_scan_each', { name });
        return;
      case 'serial_repeated':
        this.toast.warning('pos.serial_repeated', { name, serial: refused.serial });
        return;
    }
  }

  private cartChanged(): void {
    this.saleKey = newIdempotencyKey();
  }

  /** A fresh ticket for the walk-in customer: no lines, no buyer, no discount. */
  private emptyTicket(): void {
    this.lines.set([]);
    this.customer.set('');
    this.customerTaxId.set('');
    this.ticketDiscount.set(null);
    this.selectedId.set(null);
  }

  private readParked(): ParkedTicket[] {
    try {
      const own = this.parkedKey(this.scopes.scope());
      // Parked by a version that kept them under the till's name alone: the company's that signs in.
      const earlier = this.parkedKey(this.config.terminalId());
      const raw = localStorage.getItem(own) ?? localStorage.getItem(earlier);
      if (own !== earlier && localStorage.getItem(earlier) !== null) {
        if (raw !== null) localStorage.setItem(own, raw);
        localStorage.removeItem(earlier);
      }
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
      localStorage.setItem(this.parkedKey(this.scopes.scope()), JSON.stringify(this.parked()));
    } catch {
      // Blocked storage: parked tickets last for this page load only.
    }
  }

  private parkedKey(scope: string): string {
    return `${PARKED_KEY}.${scope}`;
  }
}
