import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PosSale } from './entities/pos-sale.entity';
import type { PosShift } from './entities/pos-shift.entity';
import type { PosSaleReturn } from './entities/pos-sale-return.entity';
import { LedgerPostingLine, LedgerPostingRegistry } from '../contracts/ledger-posting/ledger-posting.contract';
import { organizationPostingAccounts } from '../organizations/contracts/posting-accounts.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { roundAmount, sumAmounts } from '../common/money';
import { described, LedgerText } from '../contracts/ledger-posting/ledger-text';

/** What a till return gives back, split the way its entry needs it. */
export interface PosReturnPosting {
  /** Refunded from the drawer. */
  cash: number;
  /** Refunded by card or transfer. */
  nonCash: number;
  /** The goods' and the services' price refunded, before tax and net of their part of the discount. */
  goodsRevenue: number;
  servicesRevenue: number;
  /** The part of the sale's discounts that goes back with them (INV-04). */
  goodsDiscount: number;
  servicesDiscount: number;
  /** The tax refunded; none on a late return. */
  tax: number;
  /** What the goods are worth back on the shelf. */
  cost: number;
}

/** What one till sale contributes to the books, split the way the entry needs it. */
export interface PosSalePosting {
  /** Cash that stayed in the drawer (tendered minus change). */
  cash: number;
  /** Card and transfer tenders: money that reaches the bank, not the drawer. */
  nonCash: number;
  /** Revenue from goods and from services, before tax and net of their discounts. */
  goodsRevenue: number;
  servicesRevenue: number;
  /** The discounts granted on the goods and on the services (INV-04); zero on a sale without. */
  goodsDiscount: number;
  servicesDiscount: number;
  tax: number;
  /** What the stocked goods cost when they left the warehouse. */
  costOfSale: number;
}

/**
 * Turns a point-of-sale ticket into ledger entries (QA R3-C02).
 *
 * A till sale used to move stock and post nothing: the tills' revenue, the output tax charged on
 * it, the money taken and the cost of the goods were invisible to the trial balance, the income
 * statement, the budget and the 607 — and the inventory account drifted from the warehouse by the
 * cost of every ticket. Each sale now posts, in the transaction that moves its stock:
 *
 * **Revenue** (`VENTAS` journal)
 * ```
 *   Dr  Cash                 cash kept in the drawer
 *   Dr  Bank                 card and transfer tenders
 *   Dr  Sales discounts      discounts granted on the lines
 *       Cr  Sales revenue            goods, before their discounts
 *       Cr  Service revenue          services, before their discounts
 *       Cr  Output tax               tax charged
 * ```
 * Revenue is credited gross and the discount debited to its contra account, as an invoice posts its
 * document discount, so the income statement shows what the tills sold at list and what they gave
 * away apart (audit 2026-11-07, INV-04). Without a discounts account the discount is debited to
 * revenue itself, and revenue nets to the same.
 * **Cost** (`GENERAL` journal), when stocked goods left
 * ```
 *   Dr  Cost of goods sold   /   Cr  Inventory
 * ```
 *
 * A void reverses exactly those two entries, dated the day of the void, alongside the stock it puts
 * back — so a voided ticket nets to nothing in every report, as it does on the shelf.
 *
 * It speaks to accounting only through the ledger-posting contract and reads the default accounts
 * through the organizations contract: sales does not reach into either module's insides.
 */
@Injectable()
export class PosPostingService {
  constructor(private readonly ledger: LedgerPostingRegistry) {}

  /** Post a sale's entries and stamp their ids on it. The caller saves the sale. */
  async post(
    manager: EntityManager,
    sale: PosSale,
    amounts: PosSalePosting,
    date: string,
    actorUserId: string,
  ): Promise<void> {
    const settings = await organizationPostingAccounts(manager, sale.organizationId);
    const cashAccountId = settings?.cashId ?? null;
    const bankAccountId = settings?.bankId ?? cashAccountId;
    if (
      !settings?.salesRevenueId ||
      !settings.salesTaxId ||
      (amounts.cash > 0 && !cashAccountId) ||
      (amounts.nonCash > 0 && !bankAccountId)
    ) {
      // Refused rather than sold off the books: a ticket that cannot post is exactly the defect
      // this service exists to close. The message names what to configure.
      throw new BadRequestError('pos.accounting_setup_incomplete');
    }

    const ticket = sale.id.substring(0, 8).toUpperCase();
    const words = await this.ledger.describeAll(manager, sale.organizationId, {
      header: {
        key: 'ledger.pos.sale',
        params: { ticket, fiscal: sale.fiscalNumber ? ` (${sale.fiscalNumber})` : '', terminal: sale.terminalId },
      },
      cash: { key: 'ledger.pos.cash_in' },
      nonCash: { key: 'ledger.pos.non_cash_in' },
      discount: { key: 'ledger.pos.discount', params: { ticket } },
      cost: { key: 'ledger.sales.cost_of_sales' },
      stock: { key: 'ledger.sales.stock_released' },
      costHeader: { key: 'ledger.pos.cost_of', params: { ticket } },
    });

    const lines: LedgerPostingLine[] = [];
    const add = (accountId: string | null | undefined, debit: number, credit: number, description: LedgerText | string) => {
      if (!accountId || roundAmount(debit) + roundAmount(credit) === 0) return;
      lines.push({ accountId, debit: roundAmount(debit), credit: roundAmount(credit), ...described(description) });
    };
    add(cashAccountId, amounts.cash, 0, words.cash);
    add(bankAccountId, amounts.nonCash, 0, words.nonCash);
    add(settings.salesDiscountsId ?? settings.salesRevenueId, sumAmounts([amounts.goodsDiscount, amounts.servicesDiscount]), 0, words.discount);
    add(settings.salesRevenueId, 0, sumAmounts([amounts.goodsRevenue, amounts.goodsDiscount]), words.header);
    add(
      settings.serviceRevenueId ?? settings.salesRevenueId,
      0,
      sumAmounts([amounts.servicesRevenue, amounts.servicesDiscount]),
      words.header,
    );
    add(settings.salesTaxId, 0, amounts.tax, words.header);

    const debit = sumAmounts(lines.map((l) => l.debit));
    const credit = sumAmounts(lines.map((l) => l.credit));
    if (Math.abs(debit - credit) > 0.004) {
      throw new BadRequestError('pos.sale_entry_does_not_balance', { debit, credit });
    }

    if (lines.length) {
      const entry = await this.ledger.post(
        manager,
        sale.organizationId,
        {
          journalCode: 'VENTAS',
          date,
          ...described(words.header),
          currencyCode: settings.baseCurrency ?? undefined,
          exchangeRate: 1,
          lines,
        },
        { actorUserId, module: 'accounts-receivable', systemReason: 'pos-sale', source: { type: 'POS_SALE', id: sale.id }, idempotencyKey: `pos-sale:${sale.id}:revenue` },
      );
      sale.journalEntryId = entry.id;
    }

    const cost = roundAmount(amounts.costOfSale);
    if (cost > 0 && settings.costOfGoodsSoldId && settings.inventoryId) {
      const entry = await this.ledger.post(
        manager,
        sale.organizationId,
        {
          journalCode: 'GENERAL',
          date,
          ...described(words.costHeader),
          currencyCode: settings.baseCurrency ?? undefined,
          exchangeRate: 1,
          lines: [
            { accountId: settings.costOfGoodsSoldId, debit: cost, credit: 0, ...described(words.cost) },
            { accountId: settings.inventoryId, debit: 0, credit: cost, ...described(words.stock) },
          ],
        },
        { actorUserId, module: 'inventory', systemReason: 'pos-sale-cost', source: { type: 'POS_SALE', id: sale.id }, idempotencyKey: `pos-sale:${sale.id}:cost` },
      );
      sale.costJournalEntryId = entry.id;
    }
  }

  /**
   * Post a return's entries and stamp their ids on it. The caller saves the return.
   *
   * **Revenue** (`VENTAS` journal), the sale's entry the other way round for what came back
   * ```
   *   Dr  Sales revenue / Service revenue     the price, before its part of the discount
   *   Dr  Output tax                           the ITBIS refunded (none on a late return)
   *       Cr  Sales discounts         the part of the discount that comes back with it
   *       Cr  Cash                    refunded from the drawer
   *       Cr  Bank                    refunded by card or transfer
   * ```
   * **Cost** (`GENERAL` journal), when stocked goods came back: `Dr Inventory / Cr Cost of goods sold`.
   *
   * A return more than thirty days after the sale refunds no ITBIS (Reglamento 293-11, art. 8), so
   * the output tax the sale declared stays owed: nothing is debited to it.
   */
  async postReturn(
    manager: EntityManager,
    saleReturn: PosSaleReturn,
    amounts: PosReturnPosting,
    sale: Pick<PosSale, 'id' | 'fiscalNumber'>,
    date: string,
    actorUserId: string,
  ): Promise<void> {
    const settings = await organizationPostingAccounts(manager, saleReturn.organizationId);
    const cashAccountId = settings?.cashId ?? null;
    const bankAccountId = settings?.bankId ?? cashAccountId;
    if (
      !settings?.salesRevenueId ||
      !settings.salesTaxId ||
      (amounts.cash > 0 && !cashAccountId) ||
      (amounts.nonCash > 0 && !bankAccountId)
    ) {
      throw new BadRequestError('pos.accounting_setup_incomplete');
    }

    const ticket = sale.id.substring(0, 8).toUpperCase();
    const words = await this.ledger.describeAll(manager, saleReturn.organizationId, {
      header: {
        key: 'ledger.pos.return',
        params: {
          ticket,
          note: saleReturn.fiscalNumber ? ` (${saleReturn.fiscalNumber})` : '',
          fiscal: sale.fiscalNumber ? ` ${sale.fiscalNumber}` : '',
          terminal: saleReturn.terminalId,
        },
      },
      cash: { key: 'ledger.pos.cash_out' },
      nonCash: { key: 'ledger.pos.non_cash_out' },
      discount: { key: 'ledger.pos.discount_returned', params: { ticket } },
      cost: { key: 'ledger.sales.cost_of_sales' },
      stock: { key: 'ledger.pos.stock_returned' },
      costHeader: { key: 'ledger.pos.return_cost_of', params: { ticket } },
    });

    const lines: LedgerPostingLine[] = [];
    const add = (accountId: string | null | undefined, debit: number, credit: number, description: LedgerText | string) => {
      if (!accountId || roundAmount(debit) + roundAmount(credit) === 0) return;
      lines.push({ accountId, debit: roundAmount(debit), credit: roundAmount(credit), ...described(description) });
    };
    add(settings.salesRevenueId, sumAmounts([amounts.goodsRevenue, amounts.goodsDiscount]), 0, words.header);
    add(
      settings.serviceRevenueId ?? settings.salesRevenueId,
      sumAmounts([amounts.servicesRevenue, amounts.servicesDiscount]),
      0,
      words.header,
    );
    add(settings.salesTaxId, amounts.tax, 0, words.header);
    add(settings.salesDiscountsId ?? settings.salesRevenueId, 0, sumAmounts([amounts.goodsDiscount, amounts.servicesDiscount]), words.discount);
    add(cashAccountId, 0, amounts.cash, words.cash);
    add(bankAccountId, 0, amounts.nonCash, words.nonCash);

    const debit = sumAmounts(lines.map((l) => l.debit));
    const credit = sumAmounts(lines.map((l) => l.credit));
    if (Math.abs(debit - credit) > 0.004) {
      throw new BadRequestError('pos.sale_entry_does_not_balance', { debit, credit });
    }
    if (lines.length) {
      const entry = await this.ledger.post(
        manager,
        saleReturn.organizationId,
        {
          journalCode: 'VENTAS',
          date,
          ...described(words.header),
          currencyCode: settings.baseCurrency ?? undefined,
          exchangeRate: 1,
          lines,
        },
        { actorUserId, module: 'accounts-receivable', systemReason: 'pos-sale-return', source: { type: 'POS_RETURN', id: saleReturn.id }, idempotencyKey: `pos-return:${saleReturn.id}:revenue` },
      );
      saleReturn.journalEntryId = entry.id;
    }

    const cost = roundAmount(amounts.cost);
    if (cost > 0 && settings.costOfGoodsSoldId && settings.inventoryId) {
      const entry = await this.ledger.post(
        manager,
        saleReturn.organizationId,
        {
          journalCode: 'GENERAL',
          date,
          ...described(words.costHeader),
          currencyCode: settings.baseCurrency ?? undefined,
          exchangeRate: 1,
          lines: [
            { accountId: settings.inventoryId, debit: cost, credit: 0, ...described(words.stock) },
            { accountId: settings.costOfGoodsSoldId, debit: 0, credit: cost, ...described(words.cost) },
          ],
        },
        { actorUserId, module: 'inventory', systemReason: 'pos-sale-return-cost', source: { type: 'POS_RETURN', id: saleReturn.id }, idempotencyKey: `pos-return:${saleReturn.id}:cost` },
      );
      saleReturn.costJournalEntryId = entry.id;
    }
  }

  /**
   * Bring the cash account to what the drawer held when the shift was cashed up, and stamp the
   * entry on the shift (audit 2026-11-07, INV-03). The caller saves the shift.
   *
   * **Short** (`GENERAL` journal): `Dr Cash over and short / Cr Cash`.
   * **Over**: `Dr Cash / Cr Cash over and short`.
   *
   * The float is not posted: it is the company's cash before the shift and after it, in the same
   * account; money that comes from the bank for it is a transfer between the company's own
   * accounts, recorded in treasury. What the close adds to the books is the difference alone.
   *
   * Refused, inside the close's transaction, where either account is missing: a close that cannot
   * post is the very defect this exists to end.
   */
  async postCashVariance(
    manager: EntityManager,
    shift: Pick<PosShift, 'id' | 'organizationId' | 'terminalId' | 'varianceJournalEntryId'>,
    variance: number,
    date: string,
    actorUserId: string,
    idempotencyKey = `pos-shift:${shift.id}:variance`,
  ): Promise<void> {
    const amount = roundAmount(Math.abs(variance));
    if (amount === 0) return;
    const settings = await organizationPostingAccounts(manager, shift.organizationId);
    if (!settings?.cashId || !settings.cashOverShortId) {
      throw new BadRequestError('pos.cash_variance_account_missing');
    }
    const short = variance < 0;
    const reference = shift.id.substring(0, 8).toUpperCase();
    const words = await this.ledger.describeAll(manager, shift.organizationId, {
      header: { key: 'ledger.pos.cash_variance', params: { shift: reference, terminal: shift.terminalId } },
      cash: { key: short ? 'ledger.pos.cash_short' : 'ledger.pos.cash_over' },
    });
    const lines: LedgerPostingLine[] = short
      ? [
          { accountId: settings.cashOverShortId, debit: amount, credit: 0, ...described(words.header) },
          { accountId: settings.cashId, debit: 0, credit: amount, ...described(words.cash) },
        ]
      : [
          { accountId: settings.cashId, debit: amount, credit: 0, ...described(words.cash) },
          { accountId: settings.cashOverShortId, debit: 0, credit: amount, ...described(words.header) },
        ];
    const entry = await this.ledger.post(
      manager,
      shift.organizationId,
      {
        journalCode: 'GENERAL',
        date,
        ...described(words.header),
        currencyCode: settings.baseCurrency ?? undefined,
        exchangeRate: 1,
        lines,
      },
      { actorUserId, module: 'accounts-receivable', systemReason: 'pos-cash-variance', source: { type: 'POS_SHIFT', id: shift.id }, idempotencyKey },
    );
    shift.varianceJournalEntryId = entry.id;
  }

  /**
   * The difference again, once a sale rung offline reached a shift already cashed up. Its cash was in
   * the drawer that was counted, so the close booked it as money over; the sale books it as cash, and
   * with both the account holds it twice. The entry the close posted is reversed on its own date and
   * the difference that is left, if any, is posted there: the shift keeps naming the entry that says
   * its difference, and the cash account holds what was counted on every date.
   */
  async restateCashVariance(
    manager: EntityManager,
    shift: Pick<PosShift, 'id' | 'organizationId' | 'terminalId' | 'varianceJournalEntryId'>,
    variance: number,
    late: { saleId: string; closedOn: string },
    actorUserId: string,
  ): Promise<void> {
    const booked = shift.varianceJournalEntryId;
    const idempotencyKey = `pos-shift:${shift.id}:variance:${late.saleId}`;
    if (booked) {
      await this.ledger.reverse(
        manager,
        shift.organizationId,
        booked,
        { date: late.closedOn, reason: { key: 'ledger.pos.cash_variance_restated', params: { sale: late.saleId.substring(0, 8).toUpperCase() } } },
        { actorUserId, module: 'accounts-receivable', systemReason: 'pos-cash-variance-restated', idempotencyKey: `${idempotencyKey}:undone` },
      );
      shift.varianceJournalEntryId = null;
    }
    await this.postCashVariance(manager, shift, variance, late.closedOn, actorUserId, idempotencyKey);
  }

  /** Reverse the sale's entries on the void's date, in the void's transaction. */
  async reverse(manager: EntityManager, sale: PosSale, date: string, reason: string, actorUserId: string): Promise<void> {
    for (const entryId of [sale.journalEntryId, sale.costJournalEntryId]) {
      if (!entryId) continue;
      await this.ledger.reverse(
        manager,
        sale.organizationId,
        entryId,
        { date, reason },
        { actorUserId, module: 'accounts-receivable', systemReason: 'pos-sale-void', idempotencyKey: `pos-void:${sale.id}:${entryId}` },
      );
    }
  }
}
