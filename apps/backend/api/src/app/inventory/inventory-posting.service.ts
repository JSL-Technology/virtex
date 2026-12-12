import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Product, ProductKind } from './entities/product.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { OrgSettingsService } from '../organizations/services/org-settings.service';
import { LedgerPostingRegistry, LedgerPostingRequest } from '../contracts/ledger-posting/ledger-posting.contract';
import { AccountDeterminationRegistry } from '../contracts/accounting/account-determination.contract';
import { AccountRole } from '../contracts/accounting/account-role.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { roundAmount, toCents } from '../common/money';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { SYSTEM_JOURNALS, type SystemJournalCode } from '../contracts/ledger-posting/system-journals';
import { described, LedgerText, NarrativeInput, withNote } from '../contracts/ledger-posting/ledger-text';

/** Every account a stock movement can post to, resolved together (ARQ-02). */
const INVENTORY_ROLES = [
  AccountRole.INVENTORY,
  AccountRole.OPENING_BALANCE_EQUITY,
  AccountRole.INVENTORY_ADJUSTMENT,
  AccountRole.GOODS_RECEIVED_NOT_INVOICED,
] as const;

type InventoryAccounts = Record<(typeof INVENTORY_ROLES)[number], string | null>;

/** What an item was worth on the books at a point in time. */
interface Valuation {
  readonly quantity: number;
  readonly unitCost: number;
}

const valueOf = (v: Valuation): number => roundAmount(v.quantity * v.unitCost);

/**
 * The ledger side of the product catalogue.
 *
 * ## What was missing
 *
 * Stock could be created and changed from the product form with **no entry in the books at all**.
 * A product saved with 50 units at 400 each put 20,000 of real asset into the warehouse and nothing
 * onto the balance sheet; the first invoice that sold one of them then credited the inventory
 * account for its cost, so `Inventarios` went *negative* — an asset reported below zero — and the
 * balance sheet a tenant showed their bank was wrong by the whole value of what they held.
 *
 * ## The two movements
 *
 * **Opening stock** — what the company already had when the books were opened. It debits inventory
 * and credits *opening balance equity*, never retained earnings and never an income account: goods
 * carried in from a previous system are not a result this company earned in this period.
 *
 * **An adjustment** — every later change made by hand: a stock count that disagrees with the
 * record, breakage, theft, a corrected unit cost. It moves inventory against
 * `AccountRole.INVENTORY_ADJUSTMENT`, so the difference between the warehouse and the balance sheet
 * is always explained by a line somebody can read. Cost of goods sold is deliberately not used for
 * it: a shrinkage is not a cost of what was sold.
 *
 * Purchases and sales are *not* handled here. A vendor bill already debits inventory and an invoice
 * already relieves it; posting again from the catalogue would double-count both.
 */

/** What an adjustment line's value is: goods found or lost, or a change in what goods are worth. */
export type AdjustmentValueKind = 'quantity' | 'revaluation';

@Injectable()
export class InventoryPostingService {
  private readonly logger = new Logger(InventoryPostingService.name);

  constructor(
    /** The ledger through its contract: posting and words in the books' language (ARQ-02). */
    private readonly ledgerPosting: LedgerPostingRegistry,
    /** Which account each concept posts to: the one rule every subledger shares (ARQ-02). */
    private readonly accountDetermination: AccountDeterminationRegistry,
    private readonly orgSettings: OrgSettingsService,
  ) {}

  /**
   * Recognise the stock a product is created holding.
   *
   * Returns the entry id, or null when there is nothing to recognise — a service, no quantity, or
   * no unit cost, in which case the value really is zero and an entry would say nothing.
   */
  async postOpeningStock(
    manager: EntityManager,
    product: Product,
    actorUserId: string | null,
  ): Promise<string | null> {
    const value = valueOf({ quantity: product.stock, unitCost: product.cost });
    if (product.kind === ProductKind.SERVICE || toCents(value) <= 0) return null;

    const { settings, accounts, journal } = await this.context(manager, product.organizationId);
    const inventoryId = accounts[AccountRole.INVENTORY];
    const openingId = accounts[AccountRole.OPENING_BALANCE_EQUITY];
    if (!inventoryId || !openingId) {
      throw new BadRequestError('inventory.organization_has_no_inventory_opening_balance');
    }

    //  El relato en el idioma en que se llevan los libros del inquilino, no en castellano fijo.
    const words = await this.words(manager, product.organizationId, {
      entry: { key: 'ledger.inventory.opening_entry', params: { product: product.name } },
      stock: { key: 'ledger.inventory.opening_stock', params: { product: product.name } },
      counterpart: { key: 'ledger.inventory.opening_counterpart' },
    });

    return this.post(
      manager,
      product.organizationId,
      {
        date: await organizationToday(manager, product.organizationId),
        ...described(words.entry),
        journalCode: journal,
        currencyCode: settings.baseCurrency ?? 'USD',
        exchangeRate: 1,
        // An opening balance, not a transaction of the period — the closing process and every
        // comparative report depend on being able to tell the two apart.
        kind: 'OPENING_BALANCE',
        lines: [
          {
            accountId: inventoryId,
            debit: value,
            credit: 0,
            ...described(words.stock),
          },
          {
            accountId: openingId,
            debit: 0,
            credit: value,
            ...described(words.counterpart),
          },
        ],
      },
      {
        actorUserId,
        systemReason: 'inventory-opening-stock',
        idempotencyKey: `product:${product.id}:opening-stock`,
      },
    );
  }

  /**
   * Recognise a hand-made change to what is held: a different quantity, a different unit cost, or
   * both. The movement is the difference in *value*, which is the only figure the ledger carries.
   */
  async postValuationChange(
    manager: EntityManager,
    product: Product,
    before: Valuation,
    actorUserId: string | null,
    /** Why, when a person made the change. Appended to the entry's narrative. */
    reason?: string,
  ): Promise<string | null> {
    if (product.kind === ProductKind.SERVICE) return null;

    const delta = roundAmount(
      valueOf({ quantity: product.stock, unitCost: product.cost }) - valueOf(before),
    );
    if (toCents(delta) === 0) return null;

    const { settings, accounts, journal } = await this.context(manager, product.organizationId);
    const inventoryId = accounts[AccountRole.INVENTORY];
    const adjustmentId = accounts[AccountRole.INVENTORY_ADJUSTMENT];
    if (!inventoryId || !adjustmentId) {
      throw new BadRequestError('inventory.organization_has_no_inventory_inventory_adjustment');
    }

    const amount = Math.abs(delta);
    const increase = delta > 0;
    const words = await this.words(manager, product.organizationId, {
      entry: { key: 'ledger.inventory.adjustment_entry', params: { product: product.name } },
      movement: {
        key: increase ? 'ledger.inventory.adjustment_in' : 'ledger.inventory.adjustment_out',
        params: { product: product.name },
      },
      counterpart: {
        key: increase ? 'ledger.inventory.adjustment_surplus' : 'ledger.inventory.adjustment_shortfall',
      },
    });
    return this.post(
      manager,
      product.organizationId,
      {
        date: await organizationToday(manager, product.organizationId),
        ...described(withNote(words.entry, reason)),
        journalCode: journal,
        currencyCode: settings.baseCurrency ?? 'USD',
        exchangeRate: 1,
        lines: [
          {
            accountId: inventoryId,
            debit: increase ? amount : 0,
            credit: increase ? 0 : amount,
            ...described(words.movement),
          },
          {
            accountId: adjustmentId,
            debit: increase ? 0 : amount,
            credit: increase ? amount : 0,
            ...described(words.counterpart),
          },
        ],
      },
      {
        actorUserId,
        systemReason: 'inventory-adjustment',
        // Deliberately no idempotency key: two identical corrections on the same product are two
        // real movements, unlike an opening balance, which exists exactly once per product.
      },
    );
  }

  /**
   * Goods received against a purchase order: Dr Inventory / Cr Goods received not invoiced.
   *
   * The supplier's invoice later debits GRNI and credits payables for the same goods, so the
   * purchase is booked once and the bridge account holds, at any moment, what arrived and has not
   * been billed yet (QA C-07). Posted in the purchases journal; idempotent per receipt.
   */
  async postGoodsReceipt(
    manager: EntityManager,
    organizationId: string,
    receipt: {
      reference: string;
      sourceId: string;
      date: string;
      lines: ReadonlyArray<{ description: string; amount: number }>;
    },
    actorUserId: string | null,
  ): Promise<string | null> {
    const lines = receipt.lines.filter((line) => toCents(line.amount) > 0);
    if (lines.length === 0) return null;

    // The purchases journal: a receipt is the first half of a purchase.
    const { settings, accounts, journal } = await this.context(manager, organizationId, 'COMPRAS');
    const inventoryId = accounts[AccountRole.INVENTORY];
    const grniId = accounts[AccountRole.GOODS_RECEIVED_NOT_INVOICED];
    if (!inventoryId || !grniId) {
      throw new BadRequestError('inventory.goods_receipt_accounts_not_configured');
    }

    const total = roundAmount(lines.reduce((sum, line) => sum + line.amount, 0));
    const words = await this.words(manager, organizationId, {
      entry: { key: 'ledger.inventory.goods_receipt_entry', params: { reference: receipt.reference } },
      counterpart: { key: 'ledger.inventory.goods_receipt_counterpart', params: { reference: receipt.reference } },
    });

    return this.post(
      manager,
      organizationId,
      {
        date: receipt.date,
        ...described(words.entry),
        journalCode: journal,
        currencyCode: settings.baseCurrency ?? undefined,
        exchangeRate: 1,
        lines: [
          ...lines.map((line) => ({
            accountId: inventoryId,
            debit: roundAmount(line.amount),
            credit: 0,
            description: line.description,
          })),
          { accountId: grniId, debit: 0, credit: total, ...described(words.counterpart) },
        ],
      },
      {
        actorUserId,
        systemReason: 'goods-receipt',
        idempotencyKey: `po-receipt:${receipt.sourceId}`,
      },
    );
  }

  /**
   * An inventory adjustment document: one entry for all its lines, inventory against
   * `AccountRole.INVENTORY_ADJUSTMENT`, a line per product so the entry reads like the document.
   *
   * Each line's amount is signed — positive a surplus or an upward revaluation, negative a loss.
   * The counterpart is booked **by nature**, never netted: shortfalls, surpluses and revaluations
   * each get their own line on the adjustment account. A single net line let a revaluation of
   * +150 swallow a shrinkage of −62.38 and show the whole document as an 87.62 «surplus», which is
   * exactly the loss an auditor looks for and could no longer see.
   *
   * Idempotent per adjustment: posting the same document twice cannot book it twice.
   */
  async postAdjustment(
    manager: EntityManager,
    organizationId: string,
    adjustment: {
      id: string;
      number: string;
      date: string;
      reason: string;
      lines: ReadonlyArray<{ description: string; amount: number; kind: AdjustmentValueKind }>;
    },
    actorUserId: string | null,
  ): Promise<string | null> {
    const lines = adjustment.lines.filter((line) => toCents(line.amount) !== 0);
    if (lines.length === 0) return null;

    const { settings, accounts, journal } = await this.context(manager, organizationId);
    const inventoryId = accounts[AccountRole.INVENTORY];
    const adjustmentId = accounts[AccountRole.INVENTORY_ADJUSTMENT];
    if (!inventoryId || !adjustmentId) {
      throw new BadRequestError('inventory.organization_has_no_inventory_inventory_adjustment');
    }

    const words = await this.words(manager, organizationId, {
      entry: { key: 'ledger.inventory.adjustment_document_entry', params: { number: adjustment.number } },
      surplus: { key: 'ledger.inventory.adjustment_surplus' },
      shortfall: { key: 'ledger.inventory.adjustment_shortfall' },
      revaluation_up: { key: 'ledger.inventory.adjustment_revaluation_up' },
      revaluation_down: { key: 'ledger.inventory.adjustment_revaluation_down' },
    });

    // One counterpart per nature and direction: what the inventory gained or lost by quantity, and
    // what it gained or lost in value. Each is the exact mirror of its inventory lines.
    const bucket = (kind: AdjustmentValueKind, sign: 1 | -1) =>
      roundAmount(lines.filter((line) => line.kind === kind && Math.sign(line.amount) === sign).reduce((sum, line) => sum + line.amount, 0));
    const counterparts = [
      { amount: bucket('quantity', -1), description: words.shortfall },
      { amount: bucket('quantity', 1), description: words.surplus },
      { amount: bucket('revaluation', 1), description: words.revaluation_up },
      { amount: bucket('revaluation', -1), description: words.revaluation_down },
    ].filter((counterpart) => toCents(counterpart.amount) !== 0);

    return this.post(
      manager,
      organizationId,
      {
        date: adjustment.date,
        ...described(withNote(words.entry, adjustment.reason)),
        journalCode: journal,
        currencyCode: settings.baseCurrency ?? 'USD',
        exchangeRate: 1,
        lines: [
          ...lines.map((line) => ({
            accountId: inventoryId,
            debit: line.amount > 0 ? roundAmount(line.amount) : 0,
            credit: line.amount < 0 ? roundAmount(-line.amount) : 0,
            description: line.description,
          })),
          ...counterparts.map((counterpart) => ({
            accountId: adjustmentId,
            debit: counterpart.amount < 0 ? roundAmount(-counterpart.amount) : 0,
            credit: counterpart.amount > 0 ? roundAmount(counterpart.amount) : 0,
            ...described(counterpart.description),
          })),
        ],
      },
      {
        actorUserId,
        systemReason: 'inventory-adjustment',
        idempotencyKey: `inventory-adjustment:${adjustment.id}`,
      },
    );
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Goods going back out because their receipt is voided: Dr Goods received not invoiced /
   * Cr Inventory, at the value they came in at — the mirror of `postGoodsReceipt`, posted on the
   * day of the void. A return is its own valuation entry, as Odoo values a return move and SAP a
   * MIGO 102: the receipt's entry stays as it was, and the two read together in the books.
   */
  async postGoodsReturn(
    manager: EntityManager,
    organizationId: string,
    receipt: {
      reference: string;
      sourceId: string;
      date: string;
      reason: string;
      lines: ReadonlyArray<{ description: string; amount: number }>;
    },
    actorUserId: string | null,
  ): Promise<string | null> {
    const lines = receipt.lines.filter((line) => toCents(line.amount) > 0);
    if (lines.length === 0) return null;

    const { settings, accounts, journal } = await this.context(manager, organizationId, 'COMPRAS');
    const inventoryId = accounts[AccountRole.INVENTORY];
    const grniId = accounts[AccountRole.GOODS_RECEIVED_NOT_INVOICED];
    if (!inventoryId || !grniId) {
      throw new BadRequestError('inventory.goods_receipt_accounts_not_configured');
    }

    const total = roundAmount(lines.reduce((sum, line) => sum + line.amount, 0));
    const words = await this.words(manager, organizationId, {
      entry: { key: 'ledger.inventory.goods_return_entry', params: { reference: receipt.reference, reason: receipt.reason } },
      counterpart: { key: 'ledger.inventory.goods_receipt_counterpart', params: { reference: receipt.reference } },
    });

    return this.post(
      manager,
      organizationId,
      {
        date: receipt.date,
        ...described(words.entry),
        journalCode: journal,
        currencyCode: settings.baseCurrency ?? undefined,
        exchangeRate: 1,
        lines: [
          { accountId: grniId, debit: total, credit: 0, ...described(words.counterpart) },
          ...lines.map((line) => ({
            accountId: inventoryId,
            debit: 0,
            credit: roundAmount(line.amount),
            description: line.description,
          })),
        ],
      },
      {
        actorUserId,
        systemReason: 'goods-receipt-void',
        idempotencyKey: `po-receipt-void:${receipt.sourceId}`,
      },
    );
  }

  /**
   * Whether a stock adjustment can post: both accounts it moves between resolve. The draft screen
   * asks this before posting, by the same rule the posting itself applies (ARQ-02).
   */
  async adjustmentAccountsConfigured(manager: EntityManager, organizationId: string): Promise<boolean> {
    const accounts = await this.accountDetermination.accountsFor(manager, organizationId, [
      AccountRole.INVENTORY,
      AccountRole.INVENTORY_ADJUSTMENT,
    ]);
    return Boolean(accounts[AccountRole.INVENTORY] && accounts[AccountRole.INVENTORY_ADJUSTMENT]);
  }

  private async post(
    manager: EntityManager,
    organizationId: string,
    request: LedgerPostingRequest,
    context: { actorUserId: string | null; systemReason: string; idempotencyKey?: string },
  ): Promise<string> {
    const entry = await this.ledgerPosting.post(manager, organizationId, request, {
      ...context,
      module: 'inventory',
    });
    this.logger.log(`${request.description} contabilizado en ${entry.entryNumber ?? entry.id}.`);
    return entry.id;
  }

  private async context(
    manager: EntityManager,
    organizationId: string,
    journalCode: SystemJournalCode = SYSTEM_JOURNALS.general.code,
  ): Promise<{ settings: OrganizationSettings; accounts: InventoryAccounts; journal: SystemJournalCode }> {
    const settings = await this.orgSettings.requireForOrg(organizationId, manager);
    if (!(await this.ledgerPosting.hasJournal(manager, organizationId, journalCode))) {
      throw new BadRequestError('journal_entries.journal_code_not_found', { code: journalCode });
    }
    const accounts = await this.accountDetermination.accountsFor(manager, organizationId, INVENTORY_ROLES);
    return { settings, accounts, journal: journalCode };
  }

  /** The entry's narrative, in the language the tenant's books are kept in. */
  private words<K extends string>(
    manager: EntityManager,
    organizationId: string,
    keys: Record<K, { key: string; params?: Record<string, NarrativeInput> }>,
  ): Promise<Record<K, LedgerText>> {
    return this.ledgerPosting.describeAll(manager, organizationId, keys);
  }
}
