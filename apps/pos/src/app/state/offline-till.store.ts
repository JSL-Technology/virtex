import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { Observable, Subject, firstValueFrom, tap } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { ConnectivityService } from '../core/connectivity.service';
import { ErrorWordsService } from '../core/error-words.service';
import { OfflineSignerService } from '../core/offline-signer.service';
import { OfflineStore } from '../core/offline-store.service';
import { OfflineTaxpayersService } from '../core/offline-taxpayers.service';
import { ContingencyDeclaration, DuplicatedSale, PosApiService, PosPayment, PosSale, PosShift } from '../core/pos-api.service';
import { TerminalConfigService } from '../core/terminal-config.service';
import { TillScopeService } from '../core/till-scope.service';
import { ToastService } from '../core/toast.service';
import { BuyerState, keptState } from '../domain/buyer-state';
import type { CartLine, CartTotals } from '../domain/cart';
import { DocumentRefused } from '../domain/document-refused';
import { newIdempotencyKey, newSaleId } from '../domain/idempotency';
import {
  ContingencyAttestation,
  OfflineHolding,
  OfflineMeans,
  OfflineNumber,
  OfflineRoute,
  QueuedSale,
  isUnreachable,
  offlineOutlook,
  offlineTicket,
  settleHolding,
  takeNumber,
  undeclaredContingency,
} from '../domain/offline-sale';
import type { TillDocument } from '../domain/till-document';

/** The longest reference the server keeps of a declared contingency. */
export const CONTINGENCY_REFERENCE_MAX = 64;
/** How often a till cut off from the server, or with sales waiting, tries it again. */
const SYNC_RETRY_MS = 30_000;
/** How often a till that is connected makes sure it could go on without being so. */
const PREPARE_EVERY_MS = 10 * 60_000;
/** How long a number this till printed is remembered after its sale was handed over. */
const SPENT_KEPT_MS = 7 * 24 * 60 * 60_000;

/** A ticket to be rung without the server. */
export interface OfflineOrder {
  shift: PosShift;
  lines: readonly CartLine[];
  totals: Pick<CartTotals, 'subtotal' | 'tax' | 'total'>;
  payments: PosPayment[];
  changeDue: number;
  customerName: string;
  customerTaxId: string;
  /** The key of the online request it stands in for, when one was made and never answered. */
  attemptKey: string | null;
}

type Kept = 'holding' | 'queue' | 'contingency' | 'spent';

/**
 * The till without the server: what it needs beforehand to go on selling, what it rings meanwhile,
 * and how that reaches the server afterwards.
 *
 * While connected it keeps ready (`prepare`): the comprobantes the company wants it to hold and,
 * where the company authorised the device, the key it signs with and what it says of a buyer's number. Cut off, it rings each sale on
 * what the authority allows (`offlineOutlook`), writing it on the device before anything is shown.
 * Back, it hands the sales over in order (`sync`), and says of any that was recorded twice.
 *
 * Everything kept belongs to one company and one till (`TillScopeService`), and is changed by one
 * browser tab at a time.
 */
@Injectable({ providedIn: 'root' })
export class OfflineTillStore {
  private readonly api = inject(PosApiService);
  private readonly auth = inject(AuthService);
  private readonly config = inject(TerminalConfigService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly locale = inject(LocaleStore);
  private readonly scopes = inject(TillScopeService);
  private readonly signer = inject(OfflineSignerService);
  private readonly store = inject(OfflineStore);
  private readonly taxpayers = inject(OfflineTaxpayersService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly words = inject(ErrorWordsService);

  /** Whether the till is on its own. */
  readonly offline = this.connectivity.offline;
  /** The comprobantes this terminal holds for sales it rings without the server. */
  readonly holding = signal<OfflineHolding | null>(null);
  /** Sales rung offline that the server has not received yet, oldest first. */
  readonly queue = signal<QueuedSale[]>([]);
  readonly pending = computed(() => this.queue().length);
  /** Of those, the ones the server refused for a reason a person must fix. */
  readonly refused = computed(() => this.queue().filter((sale) => sale.errorKey).length);
  /** Purchases that ended up recorded twice, and whose second sale somebody has to return. */
  readonly duplicates = signal<DuplicatedSale[]>([]);
  readonly syncing = signal(false);
  /** Sales reached the server: what it holds of the shift and the stock has changed. */
  readonly delivered = new Subject<void>();

  /** The contingency the cashier recorded as declared, for sales the server could not cover. */
  readonly attestation = signal<ContingencyAttestation | null>(null);
  /** How many calendar days a contingency lasts, where one may be needed. */
  readonly contingencyTermDays = computed(() => this.holding()?.contingencyTermDays ?? null);
  /** The last moment the registered contingency lets this till issue on paper; null when none does. */
  readonly contingencyUntil = computed(() => {
    const holding = this.holding();
    return holding?.contingencyRequired ? (holding.contingencyCoveredUntil ?? null) : null;
  });
  /** The queued sales that wait for their contingency to be registered. */
  readonly contingencyUndeclared = computed(() => undeclaredContingency(this.queue()));

  /** Moves twice a minute: authorisations, contingencies and numbers run out on their own. */
  private readonly clock = signal(0);
  private readonly means = computed<OfflineMeans>(() => {
    this.clock();
    const at = this.signer.now();
    return { holding: this.holding(), signs: this.signer.signs(at), attestation: this.attestation(), at, today: this.locale.today(at) };
  });
  /** What a consumer's sale would be rung on if the till were cut off now. */
  readonly outlook = computed(() => offlineOutlook(this.means(), false));
  /** The same for a buyer who gives their tax ID. */
  readonly buyerOutlook = computed(() => offlineOutlook(this.means(), true));
  /** It could print, and may not: no contingency is known to cover the next pre-printed receipt. */
  readonly contingencyMissing = computed(() => this.outlook().refusal === 'pos.offline_sale.contingency_not_declared');

  /** Until when this device can sign (ISO 8601); null when it cannot. */
  readonly signsUntil = computed(() => this.signer.authorization()?.expiresAt ?? null);

  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private preparedAt = 0;

  constructor() {
    // Back online: what was rung meanwhile goes to the server first.
    effect(() => {
      // Only the network is watched: what handing the queue over reads must not run this again.
      if (this.connectivity.online()) untracked(() => void this.sync());
    });
    // Cut off, keep trying until something answers.
    effect(() => {
      if (this.connectivity.unanswered()) untracked(() => this.scheduleRetry());
    });
  }

  // ── Before an outage ─────────────────────────────────────────────────────────

  /** Take up what this device keeps for the company signed in and the till it is. */
  async restore(): Promise<void> {
    const scope = this.scopes.scope();
    // Nothing of whoever used it before is shown, not even while this is read.
    this.holding.set(null);
    this.attestation.set(null);
    this.queue.set([]);
    this.duplicates.set([]);
    await this.adoptUnscoped(scope);
    await this.taxpayers.restore();
    await this.exclusive(scope, async () => {
      const [holding, attestation, queue] = await Promise.all([
        this.read<OfflineHolding>('holding', scope),
        this.read<ContingencyAttestation>('contingency', scope),
        this.read<QueuedSale[]>('queue', scope),
      ]);
      if (scope !== this.scopes.scope()) return;
      this.holding.set(holding);
      this.attestation.set(attestation);
      this.queue.set(queue ?? []);
    });
    if (scope !== this.scopes.scope()) return;
    await this.sync();
    await this.loadDuplicates();
  }

  /**
   * Make sure the till could go on by itself: the key first, if the company lets this device sign,
   * because the numbers it signs under are handed to the device and not to the till's name.
   */
  async prepare(shiftOpen: boolean): Promise<void> {
    if (!this.connectivity.online()) return;
    this.preparedAt = Date.now();
    await this.signer.refresh(shiftOpen);
    if (shiftOpen) await this.topUp();
    // A buyer who asks for their tax credit is served offline only by a till that signs.
    if (this.signer.authorization()) await this.taxpayers.refresh();
  }

  /** Called as time passes, with whether a shift is open. */
  tick(shiftOpen: boolean): void {
    this.clock.update((count) => count + 1);
    if (shiftOpen && !this.offline() && Date.now() - this.preparedAt >= PREPARE_EVERY_MS) void this.prepare(true);
  }

  /** With the shift closed there is nothing to sign: the key goes. */
  shiftClosed(): void {
    this.signer.drop();
  }

  /** What the server holds for this terminal, and says of the contingency, now. */
  async refreshHolding(): Promise<void> {
    if (!this.connectivity.online()) return;
    const [scope, terminalId] = [this.scopes.scope(), this.config.terminalId()];
    try {
      await this.keep(scope, terminalId, await this.answered(this.api.offlineNumbers(terminalId, this.signer.deviceId())));
    } catch {
      // Not reached, or not allowed: the till goes on with what it has.
    }
  }

  /** Keep the terminal's comprobantes at what the company's policy says. */
  private async topUp(): Promise<void> {
    const [scope, terminalId] = [this.scopes.scope(), this.config.terminalId()];
    try {
      await this.keep(scope, terminalId, await this.answered(this.api.reserveOfflineNumbers(terminalId, this.signer.deviceId(), newIdempotencyKey())));
    } catch {
      // The server decides who may reserve, and a company may have no range to draw from: the till
      // then sells only while connected.
    }
  }

  private async keep(scope: string, terminalId: string, held: OfflineHolding): Promise<void> {
    const surplus = await this.exclusive(scope, async () => {
      const [queue, local, spent] = await Promise.all([
        this.read<QueuedSale[]>('queue', scope),
        this.read<OfflineHolding>('holding', scope),
        this.read<Record<string, number>>('spent', scope),
      ]);
      // A number this till printed is free on the server until its sale arrives, and what is being
      // read may have been written before it did: it is never taken for a free one here.
      const printed = new Set([...(queue ?? []).map((item) => item.payload.offline.fiscalNumber), ...Object.keys(spent ?? {})]);
      const settled = settleHolding(held, printed, this.locale.today(this.signer.now()));
      const listed = new Set(held.numbers.map((number) => number.fiscalNumber));
      // Electronic numbers the server does not list for this device: it stopped being the one they
      // were handed to, and gives them back; or it could not tell the server which one it is, and
      // keeps them for when it can.
      const unlisted = (local?.numbers ?? []).filter((number) => number.electronic && !listed.has(number.fiscalNumber) && !printed.has(number.fiscalNumber));
      const known = this.signer.status() !== 'UNKNOWN';
      const orphaned = known ? unlisted : [];
      if (!known) settled.kept.numbers.push(...unlisted);
      const remembered = Object.fromEntries(
        Object.entries(spent ?? {}).filter(([number, at]) => listed.has(number) || Date.now() - at < SPENT_KEPT_MS),
      );
      await this.store.writeAll({
        [this.keyOf('holding', scope)]: settled.kept,
        // The server answered: what it says about the contingency replaces the cashier's record,
        // which was for the outage now over and must not open the next one (H-05).
        [this.keyOf('contingency', scope)]: null,
        [this.keyOf('spent', scope)]: remembered,
      });
      if (scope === this.scopes.scope()) {
        this.holding.set(settled.kept);
        this.attestation.set(null);
      }
      return [...settled.surplus, ...orphaned.map((number) => number.fiscalNumber)];
    });
    // Only once they are erased: a number given back and still here could be printed by two tills.
    if (surplus.length > 0) await this.answered(this.api.releaseOfflineNumbers(terminalId, surplus)).catch(() => undefined);
  }

  // ── During an outage ─────────────────────────────────────────────────────────

  /**
   * Ring a ticket without the server. The sale is kept on the device before its ticket is shown.
   * Rejects with {@link DocumentRefused} when there is nothing valid to issue it on, or its document
   * would not stand; no number is spent then.
   */
  async ring(order: OfflineOrder): Promise<{ sale: PosSale; route: OfflineRoute }> {
    const scope = this.scopes.scope();
    const terminalId = this.config.terminalId();
    const saleId = newSaleId();
    const issuedAt = this.momentOf(order.shift);
    const today = this.locale.today(issuedAt);
    const buyer = order.customerTaxId !== '';

    const rung = await this.exclusive(scope, async () => {
      const holding = (await this.read<OfflineHolding>('holding', scope)) ?? this.holding();
      const attestation = (await this.read<ContingencyAttestation>('contingency', scope)) ?? this.attestation();
      const means: OfflineMeans = { holding, signs: this.signer.signs(issuedAt), attestation, at: issuedAt, today };
      let { route, refusal } = offlineOutlook(means, buyer);
      let taken: { number: OfflineNumber | null; rest: OfflineNumber[] } = { number: null, rest: [] };
      let signed: { document: TillDocument; leaseId: string } | null = null;
      if (holding && route === 'ELECTRONIC') {
        taken = takeNumber(holding.numbers, today, means.signs?.[buyer ? 'taxpayer' : 'consumer']);
        signed = taken.number ? await this.sign(order, taken.number, saleId, issuedAt) : null;
        // The key did not work: what is left is what a till without one may do.
        if (!signed) ({ route, refusal } = offlineOutlook({ ...means, signs: null }, buyer));
      }
      if (holding && route === 'PAPER') taken = takeNumber(holding.numbers, today);
      // Refused BEFORE a number is spent or a ticket shown (H-05).
      if (!holding || !route || !taken.number) throw new DocumentRefused(refusal ?? 'pos.offline_sale.no_numbers');

      const sale = offlineTicket({
        id: saleId,
        terminalId,
        shiftId: order.shift.id,
        cashierId: this.auth.user()?.id ?? null,
        lines: order.lines,
        totals: order.totals,
        payments: order.payments,
        customerName: order.customerName || null,
        customerTaxId: order.customerTaxId || null,
        number: taken.number,
        issuedAt: issuedAt.toISOString(),
        stamp: signed && this.stampOf(signed.document),
      });
      const uncovered =
        route === 'PAPER' &&
        holding.contingencyRequired &&
        !(holding.contingencyCoveredUntil && issuedAt.getTime() <= Date.parse(holding.contingencyCoveredUntil));
      const queued: QueuedSale = {
        key: saleId,
        payload: {
          terminalId,
          items: order.lines.map((line) => ({
            productId: line.productId,
            productName: line.name,
            price: line.price,
            quantity: line.quantity,
            taxRate: line.taxRate,
            isService: line.kind === 'SERVICE',
          })),
          subtotal: order.totals.subtotal,
          tax: order.totals.tax,
          total: order.totals.total,
          ...(order.customerName ? { customerName: order.customerName } : {}),
          ...(order.customerTaxId ? { customerTaxId: order.customerTaxId } : {}),
          payments: order.payments,
          offline: {
            fiscalNumber: taken.number.fiscalNumber,
            issuedAt: issuedAt.toISOString(),
            saleId,
            ...(signed ? { document: { leaseId: signed.leaseId, payload: signed.document.payload } } : {}),
            ...(order.attemptKey ? { attemptKey: order.attemptKey } : {}),
          },
        },
        sale,
        ...(uncovered && attestation ? { contingency: attestation } : {}),
      };
      // Kept before anything is shown: a ticket printed for a sale the device then forgot would be
      // money in the drawer with no record anywhere. And kept together with what it spent.
      const queue = [...((await this.read<QueuedSale[]>('queue', scope)) ?? []), queued];
      const remaining: OfflineHolding = { ...holding, numbers: taken.rest };
      const spent = { ...((await this.read<Record<string, number>>('spent', scope)) ?? {}), [taken.number.fiscalNumber]: Date.now() };
      await this.store.writeAll({
        [this.keyOf('queue', scope)]: queue,
        [this.keyOf('holding', scope)]: remaining,
        [this.keyOf('spent', scope)]: spent,
      });
      this.queue.set(queue);
      this.holding.set(remaining);
      return { sale, route };
    });
    this.scheduleRetry();
    return rung;
  }

  /** What is said of a buyer's number with nobody to ask; null when nothing here can tell. */
  buyerState(taxId: string): BuyerState | null {
    return keptState(taxId, this.taxpayers.kept(), this.signer.accepts(taxId));
  }

  /** Null when the key turned out not to work; a document the authority would refuse is said. */
  private async sign(order: OfflineOrder, number: OfflineNumber, saleId: string, issuedAt: Date): Promise<{ document: TillDocument; leaseId: string } | null> {
    try {
      return await this.signer.issue({
        saleId,
        fiscalNumber: number.fiscalNumber,
        numberExpiresOn: number.expiresOn,
        issuedAt,
        buyerTaxId: order.customerTaxId || null,
        buyerName: order.customerName || null,
        lines: order.lines,
        payments: order.payments,
        changeDue: order.changeDue,
      });
    } catch (error) {
      if (error instanceof DocumentRefused) throw error;
      this.signer.failed();
      return null;
    }
  }

  private stampOf({ stamp: { contingencyLegendKey, ...stamp } }: TillDocument): PosSale['fiscalStamp'] {
    return { ...stamp, contingencyLegend: contingencyLegendKey ? this.translate.instant(contingencyLegendKey) : null };
  }

  /** Now, and never before the shift the sale belongs to: the two clocks may differ by seconds. */
  private momentOf(shift: PosShift): Date {
    const opened = Date.parse(shift.openedAt);
    return new Date(Math.max(this.signer.now().getTime(), Number.isNaN(opened) ? 0 : opened));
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
      attestedAt: this.signer.now().toISOString(),
      attestedBy: this.auth.user()?.id ?? null,
    };
    await this.store.write(this.keyOf('contingency', this.scopes.scope()), attestation);
    this.attestation.set(attestation);
  }

  // ── After it ─────────────────────────────────────────────────────────────────

  /**
   * Hand the sales rung offline to the server, oldest first, each with the key it was rung with.
   * Received ones leave the queue; one the server refuses stays, with the reason, and is tried again
   * — a contingency declared afterwards, an accounting period reopened, and it goes through.
   */
  async sync(): Promise<void> {
    if (this.syncing() || !this.connectivity.online()) return;
    const scope = this.scopes.scope();
    const queue = (await this.read<QueuedSale[]>('queue', scope)) ?? [];
    if (queue.length === 0) return;
    this.syncing.set(true);
    let unreachable = false;
    let received = 0;
    let newlyRefused = 0;
    try {
      for (const queued of queue) {
        // Whoever signs in meanwhile must not hand over another company's sales.
        if (scope !== this.scopes.scope()) return;
        try {
          await this.handOver(scope, queued);
          received++;
        } catch (error) {
          if (isUnreachable(error)) {
            unreachable = true;
            break;
          }
          const errorKey = this.words.key(error, 'pos.offline_sale.sync_refused');
          const errorParams = this.words.params(error);
          if (queued.errorKey !== errorKey) newlyRefused++;
          await this.changeQueue(scope, (list) => list.map((item) => (isSame(item, queued) ? { ...item, errorKey, errorParams } : item)));
        }
      }
    } finally {
      this.syncing.set(false);
    }
    if (received > 0) {
      this.toast.success('pos.offline_sale.synced', { count: received });
      this.delivered.next();
      await this.loadDuplicates();
    }
    // Said once per reason: the same refusal, retried every half minute, stays on the screen's notice.
    if (newlyRefused > 0 && !unreachable) this.toast.error('pos.offline_sale.sync_refused_count', { count: this.refused() });
    if (this.pending() > 0) this.scheduleRetry();
  }

  private async handOver(scope: string, queued: QueuedSale): Promise<void> {
    const deliver = async (sale: QueuedSale) => {
      await this.answered(this.api.processSale(sale.payload, sale.key));
      await this.changeQueue(scope, (list) => list.filter((item) => !isSame(item, sale)));
    };
    try {
      await deliver(queued);
    } catch (error) {
      // Rung by a till that sent an offline sale under the key of the online request it had given up
      // for lost, which had arrived: the key names another sale. It is sent as one of its own, that
      // says which request it stood in for, and the server lists the two.
      if ((error as HttpErrorResponse)?.error?.messageKey !== 'common.idempotency_key_reused' || queued.payload.offline.attemptKey) throw error;
      const renamed: QueuedSale = {
        ...queued,
        key: newIdempotencyKey(),
        payload: { ...queued.payload, offline: { ...queued.payload.offline, attemptKey: queued.key } },
      };
      await this.changeQueue(scope, (list) => list.map((item) => (isSame(item, queued) ? renamed : item)));
      await deliver(renamed);
    }
  }

  /** The purchases the server has twice: rung offline after their online request went through. */
  async loadDuplicates(): Promise<void> {
    if (!this.connectivity.online()) return;
    const scope = this.scopes.scope();
    try {
      const duplicates = await this.answered(this.api.offlineDuplicates(this.config.terminalId()));
      if (scope === this.scopes.scope()) this.duplicates.set(duplicates);
    } catch {
      // Asked again after the next delivery and the next time the till opens.
    }
  }

  /** One of them, as its return needs it. */
  sale(saleId: string): Promise<PosSale> {
    return this.answered(this.api.sale(saleId));
  }

  /**
   * Register the contingency with the server, and hand over the sales that waited for it. For whoever
   * may do it in the back office (`AuthService.canDeclareContingency`); the server checks it again.
   */
  declareContingency(declaration: ContingencyDeclaration): Observable<unknown> {
    return this.api.declareContingency(declaration).pipe(
      this.connectivity.watch(),
      tap(() => {
        this.toast.success('pos.contingency.declared');
        void this.refreshHolding();
        void this.sync();
      }),
    );
  }

  /** Why the server refused a queued sale, worded now, so it follows the till's language. */
  refusalParams(sale: QueuedSale): Record<string, unknown> {
    return this.words.cited(sale.errorParams ?? {});
  }

  // ── What is kept ─────────────────────────────────────────────────────────────

  private keyOf(what: Kept, scope: string): string {
    return `${what}.${scope}`;
  }

  private read<T>(what: Kept, scope: string): Promise<T | null> {
    return this.store.read<T>(this.keyOf(what, scope));
  }

  private exclusive<T>(scope: string, work: () => Promise<T>): Promise<T> {
    return this.store.exclusive(`numbers.${scope}`, work);
  }

  private async changeQueue(scope: string, change: (queue: QueuedSale[]) => QueuedSale[]): Promise<void> {
    await this.exclusive(scope, async () => {
      const next = change((await this.read<QueuedSale[]>('queue', scope)) ?? []);
      await this.store.write(this.keyOf('queue', scope), next);
      if (scope === this.scopes.scope()) this.queue.set(next);
    });
  }

  /**
   * What an earlier version kept under the till's name alone passes to the company that signs in
   * first, which is whose it was on all but a shared machine: an unsent sale must not be left behind.
   */
  private async adoptUnscoped(scope: string): Promise<void> {
    const terminalId = this.config.terminalId();
    if (scope === terminalId) return;
    const adopt = async () => {
      for (const what of ['queue', 'holding', 'contingency'] as const) {
        const earlier = await this.read<unknown>(what, terminalId);
        if (earlier === null) continue;
        const own = await this.read<unknown>(what, scope);
        if (own === null) await this.store.write(this.keyOf(what, scope), earlier);
        else if (what === 'queue') await this.store.write(this.keyOf(what, scope), [...(earlier as QueuedSale[]), ...(own as QueuedSale[])]);
        await this.store.remove(this.keyOf(what, terminalId));
      }
    };
    await this.exclusive(terminalId, () => this.exclusive(scope, adopt));
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      // With nothing to hand over, asking what the till holds tells whether the server is back.
      if (this.pending() > 0) void this.sync();
      else if (this.offline()) void this.refreshHolding();
    }, SYNC_RETRY_MS);
  }

  private answered<T>(source: Observable<T>): Promise<T> {
    return firstValueFrom(source.pipe(this.connectivity.watch()));
  }
}

/** One sale has one comprobante, whatever key it is sent with. */
function isSame(a: QueuedSale, b: QueuedSale): boolean {
  return a.payload.offline.fiscalNumber === b.payload.offline.fiscalNumber;
}
