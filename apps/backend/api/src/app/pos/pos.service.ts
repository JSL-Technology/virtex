import type { MovedLot } from '../inventory/contracts/stock-lots.contract';
import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError, Repository } from 'typeorm';
import { hasPermission } from '@virtex/shared/util-auth';
import { PosShift } from './entities/pos-shift.entity';
import { PosDrawerOpening } from './entities/pos-drawer-opening.entity';
import { PosCashCountStage } from './entities/pos-shift-cash-count.entity';
import { cashCountsOf, checkCashCount, keepCashCount, PosShiftCashCounts } from './pos-cash-counts';
import { PosPayment, PosSale, PosSaleItem } from './entities/pos-sale.entity';
import { GoodsOfSaleService } from '../sales/services/goods-of-sale.service';
import { PosPostingService } from './pos-posting.service';
import { FiscalAdapterFactory } from '../invoices/adapters/fiscal-adapter.factory';
import type { FiscalNumberAssignment } from '../invoices/interfaces/fiscal-adapter.interface';
import { PriceResolver } from '../price-lists/price-resolver.service';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import {
  SellableCatalogueItem,
  findSellableProduct,
  isStockedProduct,
  listSellableCatalogue,
} from '../inventory/contracts/sellable-product.contract';
import { ProductPicturesPort } from '../inventory/contracts/product-pictures.contract';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import {
  OrganizationFiscalIdentity,
  issuedDocumentFiscalAttributes,
  organizationFiscalIdentity,
  unansweredDocumentFiscalFields,
} from '../organizations/contracts/fiscal-identity.contract';
import { organizationTillPolicy } from '../organizations/contracts/posting-accounts.contract';
import { standardSalesTaxRate } from '../taxes/contracts/document-tax-rates.contract';
import { companyStatesItsTaxRates, fiscalAuthorityOf, marketFor, tillReceiptPolicyOf } from '../markets';
import { OpenShiftDto } from './dto/open-shift.dto';
import { CloseShiftDto } from './dto/close-shift.dto';
import { ProcessSaleDto, TillSignedDocumentDto } from './dto/process-sale.dto';
import { VoidSaleDto } from './dto/void-sale.dto';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import {
  documentAmounts,
  exceedsDiscountLimit,
  lineAmounts,
  priceBreakAt,
  roundAmount,
  roundQuantity,
  roundToCurrency,
  sameAmount,
  sumAmounts,
  type LineAmounts,
} from '../common/money';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../i18n/localized.exception';
import { FiscalSubmissionService, PrintedFiscalStamp } from '../einvoicing/services/fiscal-submission.service';
import { FiscalSubmission } from '../einvoicing/entities/fiscal-submission.entity';
import { FiscalRejectionService, LockedUnreceived, unreceivedCauseSql } from '../einvoicing/services/fiscal-rejection.service';
import { FiscalContingencyService } from '../einvoicing/services/fiscal-contingency.service';
import { SigningReadinessService } from '../einvoicing/services/signing-readiness.service';
import { sealThenTransmit, transmitInBackground } from './seal-wait';
import { OFFLINE_CLOCK_SKEW_MS, PosOfflineDocumentsService } from './pos-offline-documents.service';
import { PosOfflineNumbersService } from './pos-offline-numbers.service';
import type { PosSigningLease } from './entities/pos-signing-lease.entity';
import type { PosOfflineNumber } from './entities/pos-offline-number.entity';
import { fiscalDate } from '../shared/fiscal-clock';
import { applyBranchScope, loadBranchScope, resolveDocumentBranch } from '../organizations/contracts/branch.contract';
// Payment methods that put money in the drawer, and the tender methods a report breaks takings down by.
import type { TenderMethod } from '@virtex/shared/types';
import { FiscalSubmissionStatus, PosReceiptBlocker, PosSaleStatus, PosShiftStatus, UnreceivedCause } from '@virtex/shared/types';
import { CASH_METHODS, tenderBreakdown } from './pos-sale-fiscal-document';
import { bpsAsPercent } from './till-discounts';
import { replaceScaleLabelFormats, scaleLabelFormatsOf, type ScaleLabelFormat } from './pos-scale-labels';
import type { ScaleLabelFormatDto } from './dto/scale-label-format.dto';
import { isFiscalNumber } from '@virtex/shared/types';


/**
 * A till's catalogue item, with the default price list folded in: the unit price of a line is
 * the price of the largest `priceBreaks` minimum its quantity reaches, else `cataloguePrice` —
 * exactly what `processSale` charges.
 */
export interface PosCatalogueItem extends SellableCatalogueItem {
  cataloguePrice: number;
  priceBreaks: Array<{ minQuantity: number; price: number }>;
  priceListId: string | null;
}

/**
 * Whether the till can hand out the receipt its market requires, read before the first sale so the
 * till says so when it opens rather than at the first charge (audit 2026-11-07, INV-02).
 *
 * - `issuer_tax_id` — the company has no tax identifier: no comprobante can name its issuer.
 * - `fiscal_attributes` — the company has not answered what its authority asks every document to
 *   declare (DO: the income type, audit 2026-12-13 F-06); `missingFields` names them.
 * - `no_range` — no range is in force for any of `types`.
 *
 * Every sale is still checked when it is rung: a range can run out after the till read this.
 */
export interface PosFiscalReceipt {
  required: boolean;
  /** The types the till draws, the electronic one first (DO: E32, B02). */
  types: readonly string[];
  blocker: PosReceiptBlocker | null;
  /** For `fiscal_attributes`, the fields as the authority names them; empty otherwise. */
  missingFields: readonly string[];
}

/** What a till needs to know about the company it sells for, before the first sale. */
export interface PosContext {
  /** Printed on the ticket's header. */
  organization: {
    legalName: string | null;
    /** The name the public knows it by, above its legal name (*Informe Técnico e-CF* §18.2.1). */
    commercialName: string | null;
    taxId: string | null;
    /** The issuer's address, which the Dominican representación impresa prints. */
    address: string | null;
    country: string | null;
  };
  /** ISO 4217 — every amount the till shows is in it. */
  currency: string;
  /** The rate a taxed product with no rate of its own is charged at, as a fraction. */
  standardTaxRate: number;
  /** True where the market has no national rate and the tenant must configure one (US, Brazil). */
  taxRequiresConfiguration: boolean;
  /**
   * The days after a sale within which a return still refunds the tax; null where the market
   * always refunds it. The till previews a return with it; the server decides.
   */
  creditNoteTaxRefundWindowDays: number | null;
  /**
   * Whether the till may take the buyer's tax identifier and issue the market's taxpayer document
   * (`MarketNumbering.taxpayerTillReceiptType`). The till offers the field only where it is.
   */
  buyerTaxIdAccepted: boolean;
  /** Whether a sale can carry the receipt the market requires, and if not, why. */
  fiscalReceipt: PosFiscalReceipt;
  /**
   * The largest discount a cashier grants on a line without a supervisor, in basis points of the
   * line's amount before it (audit 2026-11-07, INV-04). The till offers what is within it and asks
   * for a supervisor past it; the server decides.
   */
  cashierDiscountLimitBps: number;
  /** Whether the drawer is counted note by note at opening and closing; the server refuses a total alone (V5). */
  requireCashCountByDenomination: boolean;
  /** How the company's scales lay out their labels, by prefix (V6); empty: none are read. */
  scaleLabelFormats: ScaleLabelFormat[];
}

/**
 * A shift's report: the X report while it is open, the Z report once closed. Everything a cashier
 * and a supervisor reconcile the drawer and the card terminal with.
 */
export interface PosShiftReport {
  shift: PosShift;
  /** Sales that stand (voids excluded). */
  salesCount: number;
  subtotal: number;
  tax: number;
  total: number;
  /** Takings per tender, net of change: what each channel (drawer, card terminal, bank) should hold. */
  byMethod: Record<TenderMethod, number>;
  /** Units sold, all lines. */
  itemsSold: number;
  /** Average ticket. Zero with no sales. */
  averageTicket: number;
  voidedCount: number;
  voidedTotal: number;
  /** Sales that carried a discount, and the discounts on them, already off the takings (INV-04). */
  discountsCount: number;
  discountsTotal: number;
  /** Returns refunded on this shift (credit notes of till sales), and the part paid in cash. */
  refundsCount: number;
  refundsTotal: number;
  cashRefunds: number;
  /** Opening float plus cash kept, less cash refunded. What the drawer should hold now (open) or held at close. */
  expectedCash: number;
  /** The best sellers on the shift, by amount. */
  topProducts: Array<{ productId: string; productName: string; quantity: number; total: number }>;
  /** The drawer counted note by note and coin by coin, at opening and at closing (V5); empty when counted by total. */
  cashCounts: PosShiftCashCounts;
  /** Each time a supervisor opened the drawer with no sale, and why (V6); oldest first. */
  drawerOpenings: Array<{ openedAt: Date; openedBy: string; reason: string }>;
}


/** A sale handed over by a till that rang it without connection, as the server takes it. */
interface OfflineRinging {
  fiscalNumber: string;
  issuedAt: Date;
  /** The company's date at that moment. */
  issuedOn: string;
  /** The id the till gave the sale; null from one that does not choose it. */
  saleId: string | null;
  /** The electronic document the till signed for it, and the authorisation it did so under (R-05). */
  document: TillSignedDocumentDto | null;
  lease: PosSigningLease | null;
}

/**
 * The point of sale, with the server as the authority on every amount.
 *
 * ## What changed, and why
 *
 * The till used to send the price of each line, the subtotal, the tax and the total, and the
 * server stored them as sent. Nothing compared them with the catalogue or with each other: a sale
 * of a 1,000.00 item could be rung at 0.01, a total could disagree with its own lines, and a line
 * whose product id was not a uuid skipped the stock movement entirely. For the secondary app that
 * handles cash, "the browser decides what things cost" was the whole control.
 *
 * Now the till says WHICH products and HOW MANY, and what amounts it SHOWED the customer. The
 * server prices every line from the catalogue (price, tax treatment and rate), moves stock for
 * goods, computes the totals, and refuses the sale if what the customer was shown differs from
 * what the catalogue says — so nobody is charged an amount they did not see, and nobody can
 * choose the amount they are charged.
 *
 * Shifts belong to the cashier who opened them. Ringing on, or closing, someone else's shift takes
 * `pos:manage_shifts`. Closing computes the expected drawer, records the variance with the
 * cashier's explanation, and posts it to the cash over and short account in the same transaction;
 * above the company's threshold the difference is a supervisor's to accept (audit 2026-11-07,
 * INV-03).
 */
@Injectable()
export class PosService {
  private readonly logger = new Logger(PosService.name);

  constructor(
    @InjectRepository(PosShift) private readonly shifts: Repository<PosShift>,
    @InjectRepository(PosSale) private readonly sales: Repository<PosSale>,
    private readonly inventory: GoodsOfSaleService,
    private readonly dataSource: DataSource,
    private readonly postingService: PosPostingService,
    /** The market's numbering: the receipt a till hands consumers, where the market has one. */
    private readonly numbering: FiscalAdapterFactory,
    /** The organization's default price list for its currency (FAC-PL-01). */
    private readonly prices: PriceResolver,
    /** What each product shows as its picture on the till. */
    private readonly pictures: ProductPicturesPort,
    /** The e-CF outbox: an electronic till receipt is owed to the authority (audit 2026-12-10, C-06). */
    private readonly fiscalSubmissions: FiscalSubmissionService,
    private readonly signing: SigningReadinessService,
    /** A pre-printed receipt of an electronic issuer only under a declared contingency (Decreto 587-24, art. 40.2). */
    private readonly contingencies: FiscalContingencyService,
    /** The comprobantes each terminal keeps for the sales it rings offline. */
    private readonly offlineNumbers: PosOfflineNumbersService,
    /** The electronic documents tills sign by themselves while they have no connection (R-05). */
    private readonly offlineDocuments: PosOfflineDocumentsService,
    /** What becomes of a ticket the authority rejected (audit 2026-12-12, N-02). */
    private readonly rejections?: FiscalRejectionService,
  ) {}

  getActiveShift(organizationId: string, terminalId: string): Promise<PosShift | null> {
    return this.shifts.findOne({
      where: { organizationId, terminalId, status: PosShiftStatus.OPEN },
    });
  }

  /**
   * The terminal's open shift as the asker may see it (V5): whole to the cashier who opened it and
   * to a supervisor; to another cashier, only that it is open and whose it is, so the till can say
   * so, and none of its money.
   */
  async activeShiftFor(organizationId: string, terminalId: string, actor: AuthenticatedUser): Promise<PosShift | Partial<PosShift> | null> {
    const shift = await this.getActiveShift(organizationId, terminalId);
    if (!shift || PosService.maySeeShift(shift, actor)) return shift;
    const { id, terminalId: terminal, userId, branchId, status, openedAt } = shift;
    return { id, organizationId, terminalId: terminal, userId, branchId, status, openedAt };
  }

  /**
   * Open a shift. At most one per terminal: the database enforces it with a partial unique index,
   * so two concurrent opens cannot both succeed the way two passes of a read-then-insert could.
   */
  async openShift(
    organizationId: string,
    userId: string,
    dto: OpenShiftDto,
  ): Promise<PosShift> {
    const existing = await this.getActiveShift(organizationId, dto.terminalId);
    if (existing) {
      throw new ConflictError('pos.there_already_active_shift_for_this_terminal');
    }
    const branchId = await resolveDocumentBranch(this.dataSource.manager, organizationId, userId, dto.branchId);
    try {
      // The float and its count are kept together, or neither is (V5).
      return await this.dataSource.transaction(async (manager) => {
        const { requireCashCountByDenomination } = await organizationTillPolicy(manager, organizationId);
        const count = checkCashCount(
          await organizationBaseCurrency(manager, organizationId),
          dto.openingBalance,
          dto.openingCount,
          requireCashCountByDenomination,
        );
        const shift = await manager.save(
          PosShift,
          manager.create(PosShift, {
            organizationId,
            branchId,
            userId,
            terminalId: dto.terminalId,
            openingBalance: roundAmount(dto.openingBalance),
            status: PosShiftStatus.OPEN,
          }),
        );
        await keepCashCount(manager, organizationId, shift.id, PosCashCountStage.OPENING, count, userId);
        return shift;
      });
    } catch (error) {
      if (PosService.isUniqueViolation(error)) {
        throw new ConflictError('pos.there_already_active_shift_for_this_terminal');
      }
      throw error;
    }
  }

  /**
   * Close a shift and cash it up: what the drawer should hold, what was counted, and the difference.
   */
  async closeShift(
    organizationId: string,
    shiftId: string,
    dto: CloseShiftDto,
    actor: AuthenticatedUser,
  ): Promise<PosShift> {
    return this.dataSource.transaction(async (manager) => {
      const shift = await this.lockShift(manager, organizationId, { id: shiftId });
      if (!shift) throw new NotFoundError('pos.shift_not_found');
      if (shift.status === PosShiftStatus.CLOSED) {
        throw new BadRequestError('pos.shift_already_closed');
      }
      PosService.assertMayActOnShift(shift, actor);

      const counted = roundAmount(dto.closingBalance);
      // The count note by note, when given or required, must add up to the total (V5).
      const till = await organizationTillPolicy(manager, organizationId);
      const count = checkCashCount(
        await organizationBaseCurrency(manager, organizationId),
        counted,
        dto.closingCount,
        till.requireCashCountByDenomination,
      );
      const expected = PosService.expectedDrawer(shift);

      const variance = roundAmount(counted - expected);
      const notes = dto.closingNotes?.trim() || null;
      // A drawer over or short is explained by whoever counted it, while they still remember why
      // (QA R3-B09: 475 over was recorded without a question).
      if (variance !== 0 && (!notes || notes.length < 3)) {
        throw new BadRequestError('pos.variance_needs_explanation', { variance });
      }
      // Above the company's threshold, the difference is a supervisor's to accept (INV-03).
      const threshold = till.cashVarianceApprovalThreshold;
      if (threshold !== null && Math.abs(variance) > threshold && !hasPermission(actor.permissions ?? [], [PERMISSIONS.POS_MANAGE_SHIFTS])) {
        throw new ForbiddenError('pos.variance_needs_supervisor', { variance, threshold });
      }

      shift.status = PosShiftStatus.CLOSED;
      shift.closingBalance = counted;
      shift.expectedBalance = expected;
      shift.closingVariance = variance;
      shift.closingNotes = notes;
      shift.closedAt = new Date();
      shift.closedById = actor.id;
      // The books follow the drawer: the difference is posted in the close's transaction, so a
      // shift is closed exactly when its cash is in the ledger as counted.
      await this.postingService.postCashVariance(manager, shift, variance, await organizationToday(manager, organizationId), actor.id);
      const saved = await manager.save(PosShift, shift);
      await keepCashCount(manager, organizationId, shift.id, PosCashCountStage.CLOSING, count, actor.id);

      if (shift.closingVariance !== 0) {
        this.logger.warn(
          {
            event: 'pos_shift_variance',
            organizationId,
            shiftId: shift.id,
            terminalId: shift.terminalId,
            expected,
            counted,
            variance: shift.closingVariance,
          },
          'POS shift closed with a cash variance',
        );
      }
      return saved;
    });
  }

  /**
   * Ring a sale, priced by the server.
   *
   * Everything happens in one transaction, with the shift row locked: the stock movements, the
   * sale, and the shift's running totals either all happen or none do, and two sales on the same
   * shift cannot overwrite each other's contribution to its totals.
   */
  async processSale(
    organizationId: string,
    cashier: AuthenticatedUser,
    dto: ProcessSaleDto,
    idempotencyKey?: string | null,
  ): Promise<PosSale> {
    // The request already produced a sale (P-01): its record of completion may have been lost, the
    // sale was not. Returning it is what the till's retry asked for.
    const key = idempotencyKey?.trim() || null;
    if (key) {
      const rung = await this.sales.findOne({ where: { organizationId, idempotencyKey: key } });
      if (rung) return rung;
    }
    // A sale rung offline is handed over until the till hears back: a second delivery of the same
    // comprobante is the sale already received, not another one.
    if (dto.offline) {
      const received = await this.sales.findOne({
        where: { organizationId, terminalId: dto.terminalId, fiscalNumber: dto.offline.fiscalNumber },
      });
      // A till that rang two sales on one number did not send one sale twice: the second is refused
      // below, where it can be seen, instead of being taken for the first.
      const chosenId = dto.offline.saleId?.toLowerCase();
      if (received && (!chosenId || chosenId === received.id)) return received;
    }
    let owed: string | null = null;
    let sealedByTill = false;
    let owedCountry: string | null = null;
    const saved = await this.dataSource.transaction(async (manager) => {
      const offline = dto.offline ? await this.offlineRinging(manager, organizationId, dto.terminalId, dto.offline) : null;
      const shift = offline
        ? await this.lockShiftAt(manager, organizationId, dto.terminalId, offline.issuedAt)
        : await this.lockShift(manager, organizationId, { terminalId: dto.terminalId, status: PosShiftStatus.OPEN });
      // Offline, there was one or the till could not have sold: a moment none covers is a wrong one.
      if (!shift) throw new BadRequestError(offline ? 'pos.offline_moment_invalid' : 'pos.no_open_shift');
      // A document signed on the device proves the sale was rung there, whoever hands it over.
      if (!offline?.document) PosService.assertMayActOnShift(shift, cashier);
      // The till gave this request up for lost, rang the sale offline and has handed that one over.
      if (!offline && key) await PosService.assertNotRungOffline(manager, organizationId, key);

      // The sale's id is chosen before its stock moves, so the kardex can point at the sale. A till
      // that rang it alone chose it: the ticket it printed, and any document it signed, state it.
      const saleId = offline?.saleId ? await PosService.unusedSaleId(manager, organizationId, offline.saleId) : randomUUID();
      const lines: PosSaleItem[] = [];
      const amounts: LineAmounts[] = [];
      const movedLots = new Map<number, MovedLot[]>();
      // What the books need beyond the ticket: revenue split by goods and services, net of the
      // discounts, the discounts on each, and the cost of the goods at the unit cost the kardex
      // used (QA R3-C02, INV-04).
      let goodsRevenue = 0;
      let servicesRevenue = 0;
      let goodsDiscount = 0;
      let servicesDiscount = 0;
      let costOfSale = 0;
      // A discount beyond the company's limit is a supervisor's to grant (INV-04). Offline, the
      // till enforced the limit it last read; a sale it rang past a limit changed since is already
      // paid and printed, so it is taken and reported rather than refused.
      const supervisor = hasPermission(cashier.permissions ?? [], [PERMISSIONS.POS_MANAGE_SHIFTS]);
      const { cashierDiscountLimitBps } = await organizationTillPolicy(manager, organizationId);
      const discountsPastLimit: number[] = [];
      // A till sale is in the books' currency and has no customer account, so it is priced at the
      // default list for it, on the organization's date — the same lookup the catalogue made
      // (FAC-PL-01).
      const currency = await organizationBaseCurrency(manager, organizationId);
      const listPrices = await this.prices.resolve(
        organizationId,
        {
          currencyCode: currency,
          date: await organizationToday(manager, organizationId),
        },
        dto.items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
        manager,
      );
      await this.inventory.hold(manager, organizationId, dto.items.map((item) => item.productId));
      for (const [itemIndex, item] of dto.items.entries()) {
        // Offline, the sale already happened and the customer has its comprobante: a product since
        // withdrawn, one since put under an excise, or a shelf the books thought empty are things to
        // look into, never reasons to leave the sale off the books.
        const product = await findSellableProduct(manager, organizationId, item.productId, { alreadySold: offline !== null });
        if (!product) {
          throw new BadRequestError('pos.product_not_available', { productId: item.productId });
        }
        if (product.bearsExcise && !offline) {
          // The till charges the consumption tax only; an excise left out would be under-declared.
          throw new BadRequestError('pos.product_bears_excise', { product: product.name });
        }

        const listed = listPrices[itemIndex];
        // Offline, the customer already paid the price the till showed: that is the sale, whatever
        // the catalogue says now. Online, the server's price, and a till that showed another is stale.
        const price = roundToCurrency(offline ? item.price : (listed?.unitPrice ?? product.price), currency);
        if (!offline && !sameAmount(price, item.price, currency)) {
          throw new ConflictError('pos.prices_changed', { productId: product.id });
        }

        // The same goes for the rate: the tax charged is the tax due.
        const taxRate = offline ? (item.taxRate ?? product.taxRate) : product.taxRate;
        if (offline && taxRate !== product.taxRate) {
          this.logger.warn(
            { event: 'pos_offline_rate_differs', organizationId, terminalId: dto.terminalId, productId: product.id, charged: taxRate, current: product.taxRate },
            'A sale rung offline was taxed at a rate the catalogue no longer has',
          );
        }
        // The discount comes off the line's amount, and the tax is charged on what is left: the
        // tax base is what the customer pays before tax (INV-04).
        const charged = lineAmounts({ quantity: item.quantity, unitPrice: price, taxRate, discount: item.discountAmount }, currency);
        const { discount: discountAmount, subtotal: lineSubtotal, tax: lineTax } = charged;
        if (discountAmount > charged.gross) {
          throw new BadRequestError('pos.discount_exceeds_line', { product: product.name });
        }
        if (!supervisor && exceedsDiscountLimit(charged, cashierDiscountLimitBps, currency)) {
          if (!offline) {
            // A company that gives its cashiers no discount of their own says so, rather than «0 %».
            throw cashierDiscountLimitBps > 0
              ? new ForbiddenError('pos.discount_needs_supervisor', { product: product.name, limit: bpsAsPercent(cashierDiscountLimitBps) })
              : new ForbiddenError('pos.discount_supervisor_only', { product: product.name });
          }
          discountsPastLimit.push(itemIndex + 1);
        }
        // A signed document states what its lines are, and how they are called.
        const isService = offline?.document ? (item.isService ?? !product.stocked) : !product.stocked;
        if (isService) {
          servicesRevenue += lineSubtotal;
          servicesDiscount += discountAmount;
        } else {
          goodsRevenue += lineSubtotal;
          goodsDiscount += discountAmount;
        }

        if (product.stocked) {
          const { unitCost, lots: moved } = await this.inventory.decreaseStock(product.id, item.quantity, manager, organizationId, {
            // The till's shift belongs to a branch; its warehouse is where the goods leave from.
            place: { branchId: shift.branchId },
            type: 'SALE_DISPATCH',
            reference: `POS ${dto.terminalId}`,
            sourceType: 'pos_sale',
            sourceId: saleId,
            // The lots or serials scanned at the till; none, the ones that expire first (V4).
            lots: item.lots,
            ...(offline ? { alreadyLeft: true } : {}),
          });
          costOfSale += unitCost * item.quantity;
          if (moved.length) movedLots.set(itemIndex, moved);
        }

        amounts.push(charged);
        lines.push({
          productId: product.id,
          productName: offline?.document ? (item.productName ?? product.name) : product.name,
          price,
          priceListId: offline ? null : (listed?.priceListId ?? null),
          quantity: item.quantity,
          taxRate,
          // Only on a line that has one: a line without stays as every line was before INV-04.
          ...(discountAmount > 0 ? { discountAmount } : {}),
          lineSubtotal,
          lineTax,
          isService,
          ...(movedLots.has(itemIndex) ? { lots: movedLots.get(itemIndex) } : {}),
        });
      }

      const { subtotal, discount: discountTotal, tax, total } = documentAmounts(amounts, currency);

      // The customer must be charged what they were shown. A difference means the till's copy of
      // the catalogue is stale — refused, so the cashier reloads and shows the real amount.
      if (
        !sameAmount(subtotal, dto.subtotal, currency) ||
        !sameAmount(tax, dto.tax, currency) ||
        !sameAmount(total, dto.total, currency)
      ) {
        throw new ConflictError('pos.totals_changed', { subtotal, tax, total });
      }

      // The buyer's tax identifier, without the separators it may have been keyed with. The document
      // that credits them the tax names them too.
      const buyerTaxId = dto.customerTaxId?.replace(/[\s-]/g, '').toUpperCase() || null;
      if (buyerTaxId && !dto.customerName?.trim()) throw new BadRequestError('pos.buyer_name_required');
      const tender = PosService.settleTenders(dto, total, currency);
      const paymentMethod = tender.method ?? (dto.paymentMethod?.trim().toLowerCase() || null);
      const sale = manager.create(PosSale, {
        id: saleId,
        organizationId,
        terminalId: dto.terminalId,
        shiftId: shift.id,
        // A till sale belongs to the branch the till stands in.
        branchId: shift.branchId,
        // Whoever the signing key was delivered to is who had the till.
        cashierId: offline?.lease?.issuedTo ?? cashier.id,
        items: lines,
        subtotal,
        discountTotal,
        tax,
        total,
        paymentMethod,
        customerName: dto.customerName?.trim() || null,
        customerTaxId: buyerTaxId,
        payments: tender.payments,
        amountTendered: tender.amountTendered,
        changeDue: tender.changeDue,
        status: PosSaleStatus.PAID,
        costOfSale: roundAmount(costOfSale),
        idempotencyKey: key,
        offlineLeaseId: offline?.lease?.id ?? null,
        offlineAttemptKey: dto.offline?.attemptKey?.trim() || null,
      });

      // The authority's receipt for a consumer sale, in a market whose consumers receive one from
      // the till, drawn from the company's authorised range. Where the market requires it, no
      // receipt means no sale (INV-02); elsewhere the ticket says it is no fiscal document.
      // Offline, the till printed a number the server reserved for it. The pre-printed ones are for
      // consumers only: a taxpayer's document is electronic, or it waits for the connection.
      if (offline && !offline.document && buyerTaxId) throw new BadRequestError('pos.offline_buyer_tax_id');
      const reserved: PosOfflineNumber | null = offline
        ? await this.offlineNumbers.claim(manager, organizationId, dto.terminalId, offline.fiscalNumber, offline.issuedOn, offline.lease?.deviceId ?? null)
        : null;
      const fiscal: FiscalNumberAssignment | null = reserved
        ? {
            fiscalNumber: reserved.fiscalNumber,
            documentType: reserved.fiscalDocumentType,
            sequence: reserved.fiscalSequence ?? null,
            series: reserved.fiscalSeries ?? null,
            expiresAt: reserved.expiresOn ?? null,
          }
        : await this.drawTillReceipt(manager, organizationId, sale.branchId ?? null, buyerTaxId, dto.terminalId);
      // The pre-printed receipt of an electronic issuer, only under a contingency it declared —
      // covering the moment it was printed, for one rung offline; inside this transaction, so a
      // refused number is given back. A document the till signed is electronic: there is none.
      if (fiscal && !offline?.document) {
        if (offline) await this.contingencies.assertPaperAllowed(organizationId, fiscal.documentType, sale.branchId ?? null, offline.issuedAt, manager);
        else await this.contingencies.assertPaperAllowed(organizationId, fiscal.documentType, sale.branchId ?? null, undefined, manager);
      }
      if (offline) {
        sale.createdAt = offline.issuedAt;
        sale.offlineSyncedAt = new Date();
      }
      sale.fiscalNumber = fiscal?.fiscalNumber ?? null;
      sale.fiscalDocumentType = fiscal?.documentType ?? null;
      sale.fiscalSequence = fiscal?.sequence ?? null;
      sale.fiscalSeries = fiscal?.series ?? null;
      sale.fiscalNumberExpiresAt = fiscal?.expiresAt ?? null;
      // What the receipt declares to the authority, frozen as it is rung (audit 2026-12-13, F-06).
      sale.fiscalAttributes = fiscal ? await issuedDocumentFiscalAttributes(manager, organizationId, {}) : {};
      // An electronic receipt that cannot be signed and sent must not be handed out: its number
      // would be spent on a document the authority never receives. The same rule as an invoice's.
      const country = fiscal ? await this.electronicCountry(manager, organizationId, fiscal.documentType) : null;
      // An electronic number comes with its signed document and a pre-printed one with none: if the
      // catalogue changed under it, the sale is refused rather than declared as what it is not.
      if (offline && (country !== null) !== (offline.document !== null)) {
        throw new BadRequestError('pos.offline_number_not_reserved', { fiscalNumber: offline.fiscalNumber });
      }
      const signed =
        offline?.document && offline.lease && country
          ? await this.offlineDocuments.accept(manager, offline.lease, sale, offline.document.payload, country, cashier.id)
          : null;
      // What the document declared, which is what the company had when the till was authorised.
      if (signed) sale.fiscalAttributes = signed.fiscalAttributes;
      if (country && !signed) {
        await this.signing.assertReadyToSign(organizationId, manager);
        if (!(await this.fiscalSubmissions.canTransmit(organizationId, country, manager))) {
          throw new BadRequestError('invoices.transmission_not_configured', { country });
        }
      }

      // Posted in this transaction, so a sale exists in the books exactly when it exists on the
      // shelf and in the drawer.
      const cashKeptForBooks = tender.payments.length
        ? tender.cashKept
        : paymentMethod === null || CASH_METHODS.has(paymentMethod)
          ? total
          : 0;
      await this.postingService.post(
        manager,
        sale,
        {
          cash: cashKeptForBooks,
          nonCash: roundAmount(total - cashKeptForBooks),
          goodsRevenue: roundAmount(goodsRevenue),
          servicesRevenue: roundAmount(servicesRevenue),
          goodsDiscount: roundAmount(goodsDiscount),
          servicesDiscount: roundAmount(servicesDiscount),
          tax,
          costOfSale,
        },
        offline ? offline.issuedOn : await organizationToday(manager, organizationId),
        cashier.id,
      );
      const saved = await PosService.insertSale(manager, sale, Boolean(offline?.saleId));
      if (reserved) await this.offlineNumbers.markSpent(manager, reserved, saved.id);
      // The obligation to transmit commits with the sale (outbox); it is sent after the commit, so
      // a slow or unreachable DGII never undoes a sale already in the drawer.
      if (country && signed) {
        await this.fiscalSubmissions.registerSealedPosSale(saved, country, signed.sealed, manager);
        owed = saved.id;
        sealedByTill = true;
      } else if (country) {
        await this.fiscalSubmissions.registerPendingPosSale(saved, country, manager);
        // The e-CF the outbox will build, checked now (QA-05): a ticket its regime would refuse is
        // not rung up, and its number is not spent on a comprobante the authority never receives.
        await this.fiscalSubmissions.assertPosSaleIssuable(saved, manager);
        owed = saved.id;
        owedCountry = country;
      }

      shift.salesTotal = sumAmounts([Number(shift.salesTotal), total]);
      shift.salesCount += 1;
      // Only what stays in the drawer counts as cash: the cash tendered minus the change. A mixed
      // sale paid partly by card used to be counted whole as cash, and the drawer never squared.
      const cashKept = tender.payments.length
        ? tender.cashKept
        : paymentMethod === null || CASH_METHODS.has(paymentMethod)
          ? total
          : 0;
      if (cashKept > 0) {
        shift.cashSalesTotal = sumAmounts([Number(shift.cashSalesTotal), cashKept]);
      }
      if (shift.status === PosShiftStatus.CLOSED) {
        const change = this.reconcileClosedShift(shift, saved);
        await this.postingService.postCashVariance(manager, shift, change, await organizationToday(manager, organizationId), cashier.id, saved.id);
      }
      await manager.save(PosShift, shift);

      this.logger.log(`POS sale ${saved.id} on terminal ${dto.terminalId} (${total})`);
      // A discount is money the company gives away at the counter: who granted it, and whether a
      // supervisor did, is on record (INV-04). One an offline till granted past the limit is
      // reported for the supervisor to review, since it could not be refused.
      if (discountTotal > 0) {
        const event = {
          event: discountsPastLimit.length ? 'pos_sale_discount_past_limit' : 'pos_sale_discounted',
          organizationId,
          saleId: saved.id,
          shiftId: shift.id,
          terminalId: dto.terminalId,
          cashierId: cashier.id,
          bySupervisor: supervisor,
          discountTotal,
          limitBps: cashierDiscountLimitBps,
          ...(discountsPastLimit.length ? { lines: discountsPastLimit } : {}),
        };
        if (discountsPastLimit.length) this.logger.warn(event, 'POS sale rung offline with a discount past the cashier limit');
        else this.logger.log(event, 'POS sale discounted');
      }
      return saved;
    });
    if (owed && sealedByTill) {
      const saleId = owed;
      transmitInBackground(this.dataSource, organizationId, () => this.fiscalSubmissions.processPosSale(saleId, organizationId), this.logger, `POS sale ${saleId}`);
    } else if (owed) {
      const saleId = owed;
      await sealThenTransmit(
        this.dataSource,
        organizationId,
        (sealOnly, onSealed) => this.fiscalSubmissions.processPosSale(saleId, organizationId, onSealed, { sealOnly }),
        this.logger,
        `POS sale ${saleId}`,
        this.fiscalSubmissions.sealsAhead(owedCountry),
      );
    }
    return saved;
  }

  /**
   * A sale as its ticket prints it: with what the authority's verification needs, when the sale
   * carries an electronic document (the código de seguridad, the signing time, the QR and, while
   * the DGII has not received it, the contingency legend). `fiscalStamp` is null otherwise.
   */
  async withFiscalStamp(organizationId: string, sale: PosSale): Promise<PosSale & { fiscalStamp: PrintedFiscalStamp | null }> {
    const fiscalStamp = sale.fiscalNumber ? await this.fiscalSubmissions.printedStamp(organizationId, { posSaleId: sale.id }) : null;
    return Object.assign(sale, { fiscalStamp });
  }

  /** The market's code when this receipt type is an electronic document of its catalogue; else null. */
  private async electronicCountry(manager: EntityManager, organizationId: string, documentType: string | null): Promise<string | null> {
    const organization = await organizationFiscalIdentity(manager, organizationId);
    const country = organization?.country ?? null;
    if (!country || !documentType) return null;
    const type = marketFor(country).documents.types.find((t) => t.code === documentType);
    return type?.isElectronic && this.fiscalSubmissions.handles(country) ? country : null;
  }

  /**
   * The receipt the till hands for this sale, drawn from the company's range for the market's type
   * (`MarketNumbering.tillReceiptType`, its electronic counterpart first); null where the market
   * hands out none, or where it requires none and none can be drawn.
   *
   * Refused, inside the sale's transaction so nothing of it is kept:
   * - a buyer's identifier where the market's till issues no taxpayer document, or where the company
   *   cannot issue one — the buyer asked for a document that credits them the tax, and is never
   *   handed a plain ticket instead;
   * - where the market requires the receipt (DO: every sale, `tillReceiptRequired`), a sale that
   *   cannot carry one: no issuer identifier, an answer every document must declare and the company
   *   has not given (F-06), or no range in force (audit 2026-11-07, INV-02). A sale used to complete
   *   without a comprobante and without a word to the cashier.
   *
   * The declared answers are checked before a number is drawn, in the till's own words; the sale
   * then freezes them on itself (`issuedDocumentFiscalAttributes`) by the same rule.
   */
  private async drawTillReceipt(
    manager: EntityManager,
    organizationId: string,
    branchId: string | null,
    buyerTaxId: string | null,
    terminalId: string,
  ): Promise<FiscalNumberAssignment | null> {
    const organization = await organizationFiscalIdentity(manager, organizationId);
    const country = organization?.country ?? null;
    const adapter = this.numbering.forCountry(country);
    if (!adapter.assignTillReceiptNumber) {
      if (buyerTaxId) throw new BadRequestError('pos.buyer_tax_id_not_supported', { authority: fiscalAuthorityOf(country) });
      return null;
    }
    const policy = tillReceiptPolicyOf(country);
    if (!organization?.taxId?.trim()) {
      if (!policy.required && !buyerTaxId) return null;
      this.refusedWithoutReceipt(organizationId, terminalId, 'issuer_tax_id');
      throw new BadRequestError('pos.issuer_tax_id_required');
    }
    const unanswered = unansweredDocumentFiscalFields(organization);
    if (unanswered.length > 0) {
      if (!policy.required && !buyerTaxId) return null;
      this.refusedWithoutReceipt(organizationId, terminalId, 'fiscal_attributes');
      throw new BadRequestError('pos.fiscal_attributes_missing', { fields: unanswered.join(', ') });
    }
    // Under a declared contingency the till cannot issue the electronic receipt: that is what was
    // declared. It hands the pre-printed one instead.
    const paper = await this.contingencies.paperIssuing(organizationId, branchId, undefined, manager);
    const drawn = await adapter.assignTillReceiptNumber({
      organizationId,
      today: await organizationToday(manager, organizationId),
      manager,
      preferTraditional: paper.declarationRequired && paper.covered,
      buyerTaxId,
    });
    if (drawn) return drawn;
    // The market refuses a buyer's identifier it has no range for; a null with one is that answer.
    if (buyerTaxId) throw new BadRequestError('pos.taxpayer_receipt_unavailable', { types: policy.taxpayerTypes.join(', ') });
    if (!policy.required) return null;
    this.refusedWithoutReceipt(organizationId, terminalId, 'no_range');
    throw new BadRequestError('pos.consumer_receipt_unavailable', { types: policy.types.join(', ') });
  }

  /**
   * Whether this company's till can hand out the receipt its market requires: the conditions
   * `drawTillReceipt` refuses a sale for, in the same order, read for the till before its first sale.
   */
  private async fiscalReceiptReadiness(
    manager: EntityManager,
    organizationId: string,
    identity: Pick<OrganizationFiscalIdentity, 'country' | 'taxId' | 'fiscalProfile'> | null,
  ): Promise<PosFiscalReceipt> {
    const country = identity?.country ?? null;
    const policy = tillReceiptPolicyOf(country);
    const answer = (blocker: PosReceiptBlocker | null, missingFields: readonly string[] = []): PosFiscalReceipt => ({
      required: policy.required,
      types: policy.types,
      blocker,
      missingFields,
    });
    if (!policy.required) return answer(null);
    if (!identity?.taxId?.trim()) return answer('issuer_tax_id');
    const unanswered = unansweredDocumentFiscalFields(identity);
    if (unanswered.length > 0) return answer('fiscal_attributes', unanswered);
    const live = await this.numbering.forCountry(country).liveTypes({
      organizationId,
      codes: policy.types,
      today: await organizationToday(manager, organizationId),
      manager,
    });
    return answer(live.size > 0 ? null : 'no_range');
  }

  /** A till that cannot sell is an operational fact as much as the cashier's error. */
  private refusedWithoutReceipt(organizationId: string, terminalId: string, blocker: PosReceiptBlocker): void {
    this.logger.warn(
      { event: 'pos_sale_refused_without_receipt', organizationId, terminalId, blocker },
      'POS sale refused: the market requires a fiscal receipt and none can be drawn',
    );
  }

  /**
   * The till's catalogue, priced and taxed as the server will charge it, with the stock this till
   * can sell (audit 2026-11-07, INV-07): what the warehouse its sales leave from holds, less what
   * is set aside there for customers' orders — not the company's total, which let a till in Santo
   * Domingo offer five units of which two and a half were in Santiago.
   *
   * The warehouse is the one a sale of this terminal moves stock in: its open shift's branch's;
   * without an open shift, the branch a shift opened now by this person would get.
   */
  async catalogue(
    organizationId: string,
    where: { terminalId?: string | null; userId?: string | null } = {},
  ): Promise<PosCatalogueItem[]> {
    const manager = this.dataSource.manager;
    const shift = where.terminalId ? await this.getActiveShift(organizationId, where.terminalId) : null;
    const branchId = shift ? shift.branchId : await resolveDocumentBranch(manager, organizationId, where.userId ?? null, undefined);
    const [items, currencyCode, date, stock] = await Promise.all([
      listSellableCatalogue(manager, organizationId, this.pictures),
      organizationBaseCurrency(manager, organizationId),
      organizationToday(manager, organizationId),
      this.inventory.availableAt(organizationId, branchId),
    ]);
    const list = await this.prices.applicableList(organizationId, { currencyCode, date }, manager);
    const breaks: Awaited<ReturnType<PriceResolver['breaks']>> = list ? await this.prices.breaks(list.id, items.map((item) => item.id), manager) : new Map();
    return items.map((item) => {
      const own = breaks.get(item.id) ?? [];
      return {
        ...item,
        // What this till can sell: its warehouse's, less what customers' orders hold (INV-07).
        // A service holds no stock anywhere, so it is absent from the warehouse and reads 0.
        stock: stock.available.get(item.id) ?? 0,
        // What one unit costs, as the grid shows it; the ticket recomputes per quantity.
        price: roundToCurrency(priceBreakAt(own, 1)?.price ?? item.price, currencyCode),
        cataloguePrice: item.price,
        priceBreaks: own,
        priceListId: own.length ? list!.id : null,
      };
    });
  }

  /**
   * Currency, standard rate and the company's fiscal identity, for the till and its tickets; and
   * whether a sale can carry the receipt the market requires.
   */
  async context(organizationId: string): Promise<PosContext> {
    const manager = this.dataSource.manager;
    const [identity, currency, standardTaxRate, printed] = await Promise.all([
      organizationFiscalIdentity(manager, organizationId),
      organizationBaseCurrency(manager, organizationId),
      standardSalesTaxRate(manager, organizationId),
      manager.query(`SELECT commercial_name AS "commercialName", address FROM organizations WHERE id = $1`, [organizationId]) as Promise<
        Array<{ commercialName: string | null; address: string | null }>
      >,
    ]);
    const country = identity?.country ?? null;
    return {
      organization: {
        legalName: identity?.legalName ?? null,
        commercialName: printed[0]?.commercialName ?? null,
        taxId: identity?.taxId ?? null,
        address: printed[0]?.address ?? null,
        country,
      },
      currency,
      standardTaxRate,
      taxRequiresConfiguration: companyStatesItsTaxRates(country),
      creditNoteTaxRefundWindowDays: marketFor(country).taxes.creditNoteTaxRefundWindowDays?.days ?? null,
      buyerTaxIdAccepted: tillReceiptPolicyOf(country).taxpayerTypes.length > 0,
      fiscalReceipt: await this.fiscalReceiptReadiness(manager, organizationId, identity),
      ...(await PosService.tillRules(manager, organizationId)),
      scaleLabelFormats: await scaleLabelFormatsOf(manager, organizationId),
    };
  }

  /** How the company's scales lay out their labels (V6). */
  scaleLabelFormats(organizationId: string): Promise<ScaleLabelFormat[]> {
    return scaleLabelFormatsOf(this.dataSource.manager, organizationId);
  }

  /** Replaces the company's scale label layouts (V6). */
  replaceScaleLabelFormats(organizationId: string, formats: ScaleLabelFormatDto[], actorId: string | null): Promise<ScaleLabelFormat[]> {
    return replaceScaleLabelFormats(this.dataSource.manager, organizationId, formats, actorId);
  }

  /** One sale, for a reprint. */
  async getSale(organizationId: string, saleId: string): Promise<PosSale> {
    const sale = await this.sales.findOne({ where: { id: saleId, organizationId } });
    if (!sale) throw new NotFoundError('pos.sale_not_found');
    return sale;
  }

  /**
   * The X report of an open shift, or the Z report of a closed one.
   *
   * Computed from the sales themselves rather than from the shift's running totals, so the report
   * breaks the takings down (by tender, by product) and is its own cross-check of those totals.
   */
  async shiftReport(organizationId: string, shiftId: string, actor?: AuthenticatedUser): Promise<PosShiftReport> {
    const shift = await this.shifts.findOne({ where: { id: shiftId, organizationId } });
    if (!shift) throw new NotFoundError('pos.shift_not_found');
    // A cashier reads the report of their own shift; another's is a supervisor's (V5).
    if (actor) PosService.assertMaySeeShift(shift, actor);
    const [currency, sales, cashCounts, drawerOpenings] = await Promise.all([
      organizationBaseCurrency(this.dataSource.manager, organizationId),
      this.sales.find({ where: { organizationId, shiftId } }),
      cashCountsOf(this.dataSource.manager, organizationId, shiftId),
      this.dataSource.manager.find(PosDrawerOpening, {
        where: { organizationId, shiftId },
        order: { openedAt: 'ASC' },
        select: ['openedAt', 'openedBy', 'reason'],
      }),
    ]);
    return {
      ...PosService.buildReport(shift, sales, currency),
      cashCounts,
      drawerOpenings: drawerOpenings.map(({ openedAt, openedBy, reason }) => ({ openedAt, openedBy, reason })),
    };
  }

  /**
   * A supervisor opens the drawer of an open shift with no sale (V6): change for the next
   * cashier, a note taken out to the bank. The controller requires `pos:manage_shifts`; the
   * opening, its reason and who made it are kept and printed on the shift's report. The till
   * pulses the drawer only once this has been recorded.
   */
  async recordDrawerOpening(
    organizationId: string,
    shiftId: string,
    reason: string,
    actor: AuthenticatedUser,
  ): Promise<{ id: string; openedAt: Date }> {
    const shift = await this.shifts.findOne({ where: { id: shiftId, organizationId } });
    if (!shift) throw new NotFoundError('pos.shift_not_found');
    if (shift.status !== PosShiftStatus.OPEN) throw new BadRequestError('pos.shift_already_closed');
    const trimmed = reason.trim();
    if (trimmed.length < 3) throw new BadRequestError('pos.drawer.reason_required');
    const saved = await this.dataSource.manager.save(
      this.dataSource.manager.create(PosDrawerOpening, {
        organizationId,
        shiftId,
        terminalId: shift.terminalId,
        openedBy: actor.id,
        reason: trimmed,
      }),
    );
    return { id: saved.id, openedAt: saved.openedAt };
  }

  /** The report's arithmetic, apart from the database so it can be checked on its own. */
  static buildReport(shift: PosShift, sales: PosSale[], currency: string): Omit<PosShiftReport, 'cashCounts' | 'drawerOpenings'> {
    const standing = sales.filter((sale) => sale.status === PosSaleStatus.PAID);
    const voided = sales.filter((sale) => sale.status === PosSaleStatus.CANCELLED);
    const byMethod: Record<TenderMethod, number> = { cash: 0, card: 0, transfer: 0, other: 0 };
    const products = new Map<string, { productId: string; productName: string; quantity: number; total: number }>();
    let itemsSold = 0;

    for (const sale of standing) {
      for (const [method, amount] of Object.entries(tenderBreakdown(sale))) {
        byMethod[method as TenderMethod] = sumAmounts([byMethod[method as TenderMethod], amount]);
      }
      for (const line of sale.items ?? []) {
        itemsSold = roundQuantity(itemsSold + (Number(line.quantity) || 0));
        const entry = products.get(line.productId) ?? {
          productId: line.productId,
          productName: line.productName,
          quantity: 0,
          total: 0,
        };
        entry.quantity = roundQuantity(entry.quantity + (Number(line.quantity) || 0));
        entry.total = sumAmounts([entry.total, Number(line.lineSubtotal ?? 0) + Number(line.lineTax ?? 0)]);
        products.set(line.productId, entry);
      }
    }

    const total = sumAmounts(standing.map((sale) => Number(sale.total)));
    const discounted = standing.filter((sale) => Number(sale.discountTotal ?? 0) > 0);
    return {
      shift,
      salesCount: standing.length,
      subtotal: sumAmounts(standing.map((sale) => Number(sale.subtotal))),
      tax: sumAmounts(standing.map((sale) => Number(sale.tax))),
      total,
      byMethod,
      itemsSold,
      averageTicket: standing.length ? roundToCurrency(total / standing.length, currency) : 0,
      voidedCount: voided.length,
      voidedTotal: sumAmounts(voided.map((sale) => Number(sale.total))),
      discountsCount: discounted.length,
      discountsTotal: sumAmounts(discounted.map((sale) => Number(sale.discountTotal))),
      refundsCount: shift.refundsCount ?? 0,
      refundsTotal: Number(shift.refundsTotal ?? 0),
      cashRefunds: Number(shift.cashRefundsTotal ?? 0),
      expectedCash: roundAmount(sumAmounts([Number(shift.openingBalance), byMethod.cash]) - Number(shift.cashRefundsTotal ?? 0)),
      topProducts: [...products.values()].sort((a, b) => b.total - a.total).slice(0, 10),
    };
  }

  /**
   * Void a sale: it stops counting in the takings and its goods go back on the shelf.
   *
   * A supervisor's act (`pos:manage_shifts`, enforced by the route), with a reason, and only while
   * the shift is still open — a closed shift has been cashed up, and changing it afterwards would
   * make its Z report a fiction. Correcting a closed shift's sale is a return (`PosReturnsService`), not a void.
   *
   * One transaction with the sale and the shift locked: the stock, the sale's status and the
   * shift's totals move together, and a sale cannot be voided twice by two supervisors at once.
   */
  async voidSale(
    organizationId: string,
    saleId: string,
    dto: VoidSaleDto,
    actor: AuthenticatedUser,
  ): Promise<PosSale> {
    return this.dataSource.transaction(async (manager) => {
      const sale = await manager
        .createQueryBuilder(PosSale, 'sale')
        .where('sale.organizationId = :organizationId', { organizationId })
        .andWhere('sale.id = :saleId', { saleId })
        .setLock('pessimistic_write')
        .getOne();
      if (!sale) throw new NotFoundError('pos.sale_not_found');
      if (sale.status !== PosSaleStatus.PAID) throw new BadRequestError('pos.sale_already_voided');
      // An e-CF cannot be voided: once its number is drawn it is owed to the authority, and the DGII
      // undoes a sale only with an electronic credit note (E34) that references it. Reversing the
      // books here would leave an E32 the 607 reports and the ledger no longer has.
      //
      // Except an e-CF the authority holds no valid document for — one it REJECTED (it is not
      // valid, *Informe Técnico e-CF*, §4), or one it never received (QA-05): there is nothing for
      // a credit note to cite, and voiding it is how a sale whose amounts were wrong is undone
      // (audit 2026-12-12, N-02). Its number, where the DGII did not spend it, is given back; one
      // never received is withdrawn, never sent.
      //
      // The same holds of a ticket issued on paper during a contingency once an e-CF replaces it
      // (Decreto 587-24, art. 41): the authority has the sale under the replacement's number, and
      // voiding the ticket would leave it there.
      const country = sale.fiscalNumber ? await this.electronicCountry(manager, organizationId, sale.fiscalDocumentType) : null;
      const submission = sale.fiscalNumber
        ? await manager.findOne(FiscalSubmission, { where: { posSaleId: sale.id, organizationId } })
        : null;
      let unreceived: LockedUnreceived | null = null;
      if (country || submission) {
        const cause = submission && this.rejections ? await this.rejections.causeOf(manager, submission) : null;
        if (!cause || !this.rejections) {
          const fiscalNumber = submission?.replacesFiscalNumber ? submission.fiscalNumber : sale.fiscalNumber;
          throw new BadRequestError('pos.electronic_sale_needs_credit_note', { fiscalNumber });
        }
        unreceived = await this.rejections.lockUnreceived(manager, organizationId, { posSaleId: sale.id });
      }
      // What was returned is back in stock and its money out of the drawer already: a void would
      // take the whole sale back a second time, whatever its document.
      const [returned] = await manager.query(
        `SELECT 1 FROM "pos_sale_returns" WHERE "pos_sale_id" = $1 AND "organization_id" = $2 LIMIT 1`,
        [sale.id, organizationId],
      );
      if (returned) {
        throw new BadRequestError(unreceived && country ? 'pos.rejected_sale_has_returns' : 'pos.sale_has_returns', {
          fiscalNumber: sale.fiscalNumber ?? sale.id.slice(0, 8).toUpperCase(),
        });
      }

      const shift = sale.shiftId ? await this.lockShift(manager, organizationId, { id: sale.shiftId }) : null;
      if (!shift || shift.status !== PosShiftStatus.OPEN) {
        throw new BadRequestError('pos.sale_shift_closed');
      }

      await this.inventory.hold(manager, organizationId, (sale.items ?? []).map((line) => line.productId));
      for (const line of sale.items ?? []) {
        if (!(await isStockedProduct(manager, organizationId, line.productId))) continue;
        await this.inventory.increaseStock(line.productId, Number(line.quantity), manager, organizationId, {
          place: { branchId: sale.branchId },
          type: 'SALE_RETURN',
          reference: `POS void ${sale.terminalId}`,
          sourceType: 'pos_sale_void',
          sourceId: sale.id,
          // The very lots the sale took come back (V4).
          reverseOf: { sourceType: 'pos_sale', sourceId: sale.id },
        });
      }

      // The ticket's entries are reversed with its stock, so a void nets to nothing in the books.
      await this.postingService.reverse(
        manager,
        sale,
        await organizationToday(manager, organizationId),
        dto.reason.trim(),
        actor.id,
      );

      sale.status = PosSaleStatus.CANCELLED;
      sale.voidedAt = new Date();
      sale.voidedById = actor.id;
      sale.voidReason = dto.reason.trim();
      if (unreceived?.submission.replacesFiscalNumber && this.rejections) {
        // The paper ticket is voided as any other; only its replacement, never received, goes with it.
        await this.rejections.annulReplacement(manager, organizationId, unreceived, {
          today: await organizationToday(manager, organizationId),
          actorUserId: actor.id,
          reason: dto.reason,
        });
      } else if (unreceived && this.rejections && country) {
        const today = await organizationToday(manager, organizationId);
        const rejection = await this.rejections.archive(manager, unreceived.submission, unreceived.cause);
        const number = { countryCode: country, documentType: sale.fiscalDocumentType, series: sale.fiscalSeries, sequence: sale.fiscalSequence };
        const expiry = sale.fiscalNumberExpiresAt ?? (await this.rejections.expiryOfNumber(manager, organizationId, number));
        const reusable = this.rejections.mayReuseNumber(unreceived.submission, unreceived.cause, expiry, today);
        sale.fiscallyVoidAt = new Date();
        await this.rejections.annul(manager, unreceived, rejection, {
          actorUserId: actor.id,
          organizationId,
          reason: dto.reason,
          release:
            reusable && sale.fiscalNumber && sale.fiscalDocumentType
              ? { ...number, documentType: sale.fiscalDocumentType, fiscalNumber: sale.fiscalNumber, validUntil: expiry }
              : null,
        });
      }
      const saved = await manager.save(PosSale, sale);

      const cashKept = tenderBreakdown(sale).cash ?? 0;
      shift.salesTotal = roundAmount(Number(shift.salesTotal) - Number(sale.total));
      shift.salesCount = Math.max(0, shift.salesCount - 1);
      shift.cashSalesTotal = roundAmount(Number(shift.cashSalesTotal) - cashKept);
      shift.voidedTotal = sumAmounts([Number(shift.voidedTotal ?? 0), Number(sale.total)]);
      shift.voidedCount = (shift.voidedCount ?? 0) + 1;
      await manager.save(PosShift, shift);

      this.logger.warn(
        {
          event: 'pos_sale_voided',
          organizationId,
          saleId: sale.id,
          shiftId: shift.id,
          total: sale.total,
          voidedBy: actor.id,
        },
        'POS sale voided',
      );
      return saved;
    });
  }

  async listSales(
    organizationId: string,
    shiftId?: string,
    options: { branchId?: string; actorUserId?: string; fiscalNumber?: string; actor?: AuthenticatedUser } = {},
  ): Promise<Array<PosSale & { fiscalStatus: FiscalSubmissionStatus | null; fiscalCause: UnreceivedCause | null }>> {
    const query = this.sales
      .createQueryBuilder('sale')
      .where('sale.organizationId = :organizationId', { organizationId });
    // A cashier lists the sales they rang and those of their own shifts; the rest are a
    // supervisor's (V5).
    if (options.actor && !PosService.supervises(options.actor)) {
      query.andWhere(
        `(sale.cashierId = :viewer OR sale.shiftId IN (SELECT s."id" FROM "pos_shifts" s WHERE s."organization_id" = :organizationId AND s."userId" = :viewer))`,
        { viewer: options.actor.id },
      );
    }
    if (options.fiscalNumber !== undefined) {
      // Exact match on the printed comprobante (B02…, E32…): any shift, at most one sale.
      const fiscalNumber = options.fiscalNumber.trim().toUpperCase();
      if (!isFiscalNumber(fiscalNumber)) throw new BadRequestError('pos.fiscal_number_invalid');
      query.andWhere('sale.fiscalNumber = :fiscalNumber', { fiscalNumber });
    } else if (shiftId) query.andWhere('sale.shiftId = :shiftId', { shiftId });
    if (options.actorUserId || options.branchId) {
      const scope = await loadBranchScope(this.dataSource.manager, organizationId, options.actorUserId ?? null);
      applyBranchScope(query, 'sale', scope, options.branchId);
    }
    const sales = await query.orderBy('sale.createdAt', 'DESC').take(200).getMany();
    // Where each ticket stands with its authority, so the journal shows the one it rejected — or
    // never received (QA-05) — and offers what can be done with it (audit 2026-12-12, N-02). A
    // ticket issued on paper during a contingency has no standing of its own: the e-CF that replaces
    // it is followed on the contingency's screen. One query for the page.
    const statuses = new Map<string, { status: FiscalSubmissionStatus; cause: UnreceivedCause | null }>();
    const electronic = sales.filter((sale) => sale.fiscalNumber).map((sale) => sale.id);
    if (electronic.length) {
      const rows: Array<{ pos_sale_id: string; status: FiscalSubmissionStatus; cause: UnreceivedCause | null }> = await this.dataSource.query(
        `SELECT fs."pos_sale_id", fs."status", ${unreceivedCauseSql('fs')} AS cause
           FROM "fiscal_submissions" fs
          WHERE fs."organization_id" = $1 AND fs."pos_sale_id" = ANY($2::uuid[]) AND fs."replaces_fiscal_number" IS NULL`,
        [organizationId, electronic],
      );
      for (const row of rows) statuses.set(row.pos_sale_id, { status: row.status, cause: row.cause });
    }
    return sales.map((sale) =>
      Object.assign(sale, { fiscalStatus: statuses.get(sale.id)?.status ?? null, fiscalCause: statuses.get(sale.id)?.cause ?? null }),
    );
  }

  /** The shift, locked for the rest of the transaction, scoped to the tenant. */
  private lockShift(
    manager: EntityManager,
    organizationId: string,
    where: { id?: string; terminalId?: string; status?: PosShiftStatus },
  ): Promise<PosShift | null> {
    const query = manager
      .createQueryBuilder(PosShift, 'shift')
      .where('shift.organizationId = :organizationId', { organizationId })
      .setLock('pessimistic_write');
    if (where.id) query.andWhere('shift.id = :id', { id: where.id });
    if (where.terminalId) query.andWhere('shift.terminalId = :terminalId', { terminalId: where.terminalId });
    if (where.status) query.andWhere('shift.status = :status', { status: where.status });
    return query.getOne();
  }

  /**
   * The shift the terminal was on at a moment, locked: the last one opened by then, even if it has
   * been closed since. A till without connection cannot open or close one, so what it rings goes on
   * the one it knew — also when a supervisor closed that one from elsewhere in the meantime. One
   * opened a little later counts only when there is no other: the till's clock ran slow.
   */
  private lockShiftAt(manager: EntityManager, organizationId: string, terminalId: string, at: Date): Promise<PosShift | null> {
    return manager
      .createQueryBuilder(PosShift, 'shift')
      .where('shift.organizationId = :organizationId', { organizationId })
      .andWhere('shift.terminalId = :terminalId', { terminalId })
      .andWhere('shift.openedAt <= :latest', { latest: new Date(at.getTime() + OFFLINE_CLOCK_SKEW_MS) })
      .orderBy('CASE WHEN shift.openedAt <= :at THEN 0 ELSE 1 END', 'ASC')
      .addOrderBy('shift.openedAt', 'DESC')
      .setParameter('at', at)
      .setLock('pessimistic_write')
      .limit(1)
      .getOne();
  }

  /**
   * What a till hands over with a sale it rang offline: when, never ahead of the server's clock and
   * dated on the company's calendar as every posting is; and the document it signed, if it did,
   * under an authorisation that stood at that moment.
   */
  private async offlineRinging(
    manager: EntityManager,
    organizationId: string,
    terminalId: string,
    { fiscalNumber, issuedAt, saleId, document }: NonNullable<ProcessSaleDto['offline']>,
  ): Promise<OfflineRinging> {
    const at = new Date(issuedAt);
    if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + OFFLINE_CLOCK_SKEW_MS) {
      throw new BadRequestError('pos.offline_moment_invalid');
    }
    return {
      fiscalNumber,
      issuedAt: at,
      issuedOn: fiscalDate(await organizationTimeZoneOf(manager, organizationId), at),
      saleId: saleId?.toLowerCase() ?? null,
      document: document ?? null,
      lease: document ? await this.offlineDocuments.leaseOf(manager, organizationId, terminalId, document, at) : null,
    };
  }

  /**
   * An online request that arrives after the till gave it up for lost and rang the sale offline: the
   * customer has that sale's comprobante, so this one is refused instead of being recorded twice.
   */
  private static async assertNotRungOffline(manager: EntityManager, organizationId: string, key: string): Promise<void> {
    const rung = await manager.findOne(PosSale, { select: { id: true, fiscalNumber: true }, where: { organizationId, offlineAttemptKey: key } });
    if (rung) throw new ConflictError('pos.sale_rung_offline', { fiscalNumber: rung.fiscalNumber ?? '' });
  }

  /** The id a till chose for a sale, if no sale has it: two sales under one would be one overwritten. */
  private static async unusedSaleId(manager: EntityManager, organizationId: string, id: string): Promise<string> {
    if (await manager.exists(PosSale, { where: { id, organizationId } })) throw new ConflictError('pos.offline_document.sale_already_recorded');
    return id;
  }

  /** Records a sale that must be new: another request may have taken the id since it was looked up. */
  private static async insertSale(manager: EntityManager, sale: PosSale, chosenByTill: boolean): Promise<PosSale> {
    try {
      return await manager.save(PosSale, sale);
    } catch (error) {
      if (chosenByTill && PosService.isUniqueViolation(error)) throw new ConflictError('pos.offline_document.sale_already_recorded');
      throw error;
    }
  }

  /** What the drawer should hold: the float and the cash kept, less the cash refunded for returns. */
  private static expectedDrawer(shift: PosShift): number {
    return roundAmount(sumAmounts([Number(shift.openingBalance), Number(shift.cashSalesTotal)]) - Number(shift.cashRefundsTotal ?? 0));
  }

  /**
   * A sale rung offline reached a shift that had been cashed up without it: the money was, or should
   * have been, in the drawer that was counted, so what was expected of it and the difference are
   * worked out again. The count is what somebody counted, and stays. Returns what the difference
   * changed by, which the books have to follow.
   */
  private reconcileClosedShift(shift: PosShift, sale: PosSale): number {
    shift.expectedBalance = PosService.expectedDrawer(shift);
    const before = Number(shift.closingVariance ?? 0);
    shift.closingVariance = roundAmount(Number(shift.closingBalance ?? 0) - shift.expectedBalance);
    this.logger.warn(
      {
        event: 'pos_offline_sale_after_close',
        organizationId: shift.organizationId,
        shiftId: shift.id,
        terminalId: shift.terminalId,
        saleId: sale.id,
        varianceBefore: before,
        variance: shift.closingVariance,
      },
      'A sale rung offline was recorded on a shift already closed',
    );
    return roundAmount(shift.closingVariance - before);
  }

  /**
   * A shift is its cashier's. Somebody else may ring on it or close it only as a supervisor.
   */
  /** What the till enforces itself, as the company set it: the discount limit and the drawer count (V5). */
  private static async tillRules(manager: EntityManager, organizationId: string) {
    const { cashierDiscountLimitBps, requireCashCountByDenomination } = await organizationTillPolicy(manager, organizationId);
    return { cashierDiscountLimitBps, requireCashCountByDenomination };
  }

  private static assertMayActOnShift(shift: PosShift, actor: AuthenticatedUser): void {
    if (shift.userId === actor.id) return;
    if (hasPermission(actor.permissions ?? [], [PERMISSIONS.POS_MANAGE_SHIFTS])) return;
    throw new ForbiddenError('pos.shift_belongs_to_another_cashier');
  }

  /** Whether the actor sees all of a shift: its cashier, or a supervisor (V5). */
  static maySeeShift(shift: Pick<PosShift, 'userId'>, actor: AuthenticatedUser): boolean {
    return shift.userId === actor.id || PosService.supervises(actor);
  }

  private static supervises(actor: AuthenticatedUser): boolean {
    return hasPermission(actor.permissions ?? [], [PERMISSIONS.POS_MANAGE_SHIFTS]);
  }

  /** A cashier reads their own shift; another cashier's takings and count are a supervisor's (V5). */
  private static assertMaySeeShift(shift: PosShift, actor: AuthenticatedUser): void {
    if (!PosService.maySeeShift(shift, actor)) throw new ForbiddenError('pos.shift_belongs_to_another_cashier');
  }

  /**
   * A sale, or a return of one, is seen by the cashier of the shift it was rung on, by whoever rang
   * it, and by a supervisor (V5). A sale on no shift (an offline hand-over before one was known) is
   * its cashier's.
   */
  async assertMaySeeSale(
    organizationId: string,
    target: { saleId: string } | { returnId: string },
    actor: AuthenticatedUser,
  ): Promise<void> {
    if (PosService.supervises(actor)) return;
    const [row]: Array<{ cashier: string | null; owner: string | null }> = await this.dataSource.query(
      `SELECT sale."cashierId" AS "cashier", shift."userId" AS "owner"
         FROM "pos_sales" sale
         LEFT JOIN "pos_shifts" shift ON shift."id" = sale."shiftId" AND shift."organization_id" = sale."organization_id"
        WHERE sale."organization_id" = $1
          AND sale."id" = ${'saleId' in target ? '$2' : `(SELECT r."pos_sale_id" FROM "pos_sale_returns" r WHERE r."id" = $2 AND r."organization_id" = $1)`}`,
      [organizationId, 'saleId' in target ? target.saleId : target.returnId],
    );
    // Not found stays the route's own answer.
    if (!row) return;
    if (row.cashier === actor.id || row.owner === actor.id) return;
    throw new ForbiddenError('pos.sale_belongs_to_another_cashier');
  }

  /**
   * Checks the tenders against the total and works out the change (QA C-04).
   *
   * The tenders must cover the sale; only cash may exceed it, and the excess is the change — card
   * and transfer are charged for the exact amount, so an overpayment on them is a keying mistake.
   * With no tenders (an older till) nothing is computed and the sale behaves as before.
   */
  static settleTenders(
    dto: Pick<ProcessSaleDto, 'payments'>,
    total: number,
    currency: string,
  ): { method: string | null; payments: PosPayment[]; amountTendered: number | null; changeDue: number; cashKept: number } {
    const payments = (dto.payments ?? []).map((payment) => ({
      method: payment.method,
      amount: roundToCurrency(payment.amount, currency),
      reference: payment.reference?.trim() || null,
    }));
    if (payments.length === 0) {
      return { method: null, payments: [], amountTendered: null, changeDue: 0, cashKept: 0 };
    }
    const paid = sumAmounts(payments.map((payment) => payment.amount));
    const cash = sumAmounts(payments.filter((payment) => payment.method === 'cash').map((p) => p.amount));
    if (paid < total) {
      throw new BadRequestError('pos.payment_short', { total, paid });
    }
    const changeDue = roundAmount(Math.max(paid - total, 0));
    if (changeDue > cash) {
      throw new BadRequestError('pos.payment_overpaid_non_cash', { total, paid });
    }
    const methods = [...new Set(payments.map((payment) => payment.method))];
    return {
      method: methods.length > 1 ? 'mixed' : methods[0],
      payments,
      amountTendered: cash > 0 ? cash : null,
      changeDue,
      cashKept: roundAmount(cash - changeDue),
    };
  }

  private static isUniqueViolation(error: unknown): boolean {
    return (
      error instanceof QueryFailedError &&
      (error as QueryFailedError & { driverError?: { code?: string } }).driverError?.code === '23505'
    );
  }
}
