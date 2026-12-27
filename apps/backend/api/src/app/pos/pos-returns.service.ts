import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { InvoiceStatus, InvoiceType, PosSaleStatus, PosShiftStatus } from '@virtex/shared/types';
import { PosShift } from './entities/pos-shift.entity';
import { PosSale } from './entities/pos-sale.entity';
import { PosSaleReturn, PosSaleReturnItem } from './entities/pos-sale-return.entity';
import { PosPostingService } from './pos-posting.service';
import { posSaleAsInvoice } from './pos-sale-fiscal-document';
import { ReturnSaleDto } from './dto/return-sale.dto';
import { sealThenTransmit } from './seal-wait';
import { GoodsOfSaleService } from '../sales/services/goods-of-sale.service';
import { isStockedProduct } from '../inventory/contracts/sellable-product.contract';
import { FiscalAdapterFactory } from '../invoices/adapters/fiscal-adapter.factory';
import { noteEmissionOf } from '../invoices/adapters/note-emission';
import { Invoice } from '../invoices/entities/invoice.entity';
import type { FiscalNumberAssignment } from '../invoices/interfaces/fiscal-adapter.interface';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { issuedDocumentFiscalAttributes, organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { FiscalSubmissionService, PrintedFiscalStamp } from '../einvoicing/services/fiscal-submission.service';
import { FiscalContingencyService } from '../einvoicing/services/fiscal-contingency.service';
import { SigningReadinessService } from '../einvoicing/services/signing-readiness.service';
import { creditNoteRefundsTax, marketFor } from '../markets';
import { fiscalDate } from '../shared/fiscal-clock';
import { roundAmount, sumAmounts } from '../common/money';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { AuthenticatedUser } from '../security/principal';

/** Below this, two quantities are the same: quantities carry six decimals. */
const QUANTITY_EPSILON = 1e-7;

/** A return, as the till and the back office read it: with what its credit note prints. */
export type PosSaleReturnView = PosSaleReturn & { fiscalStamp: PrintedFiscalStamp | null };


/**
 * The lines a return refunds, priced from the sale itself.
 *
 * Each line is charged back at the sale's own unit price and rate, rounded as the sale rounded it,
 * and never beyond what is still unreturned of that line, in quantity, price, discount or tax: two
 * partial returns cannot refund a cent more than the line took. A late return refunds no tax.
 *
 * A discounted line refunds what the customer paid for the units, not their price before the
 * discount (audit 2026-11-07, INV-04): the units take back their share of the line's discount, in
 * proportion to the quantity, and the last units take back what is left of it, so the shares of
 * every return of a line add up to its discount exactly.
 */
export function returnLines(
  sale: Pick<PosSale, 'items'>,
  previous: ReadonlyArray<Pick<PosSaleReturn, 'items'>>,
  requested: ReadonlyArray<{ lineIndex: number; quantity: number }>,
  late: boolean,
): PosSaleReturnItem[] {
  const items = sale.items ?? [];
  const seen = new Set<number>();
  return requested.map(({ lineIndex, quantity }) => {
    if (seen.has(lineIndex)) throw new BadRequestError('pos.return_line_repeated', { line: lineIndex + 1 });
    seen.add(lineIndex);
    const sold = items[lineIndex];
    if (!sold) throw new BadRequestError('pos.return_line_not_on_sale', { line: lineIndex + 1 });

    const already = previous.flatMap((r) => r.items ?? []).filter((item) => item.lineIndex === lineIndex);
    const returnedQuantity = already.reduce((total, item) => total + Number(item.quantity), 0);
    const remaining = Number(sold.quantity) - returnedQuantity;
    if (quantity - remaining > QUANTITY_EPSILON) {
      throw new BadRequestError('pos.return_exceeds_sold', {
        product: sold.productName,
        remaining: Math.max(0, roundAmount(remaining * 1_000_000) / 1_000_000),
      });
    }
    const subtotalLeft = roundAmount(Number(sold.lineSubtotal) - sumAmounts(already.map((item) => Number(item.lineSubtotal))));
    const taxLeft = roundAmount(Number(sold.lineTax) - sumAmounts(already.map((item) => Number(item.lineTax))));
    const soldDiscount = Number(sold.discountAmount ?? 0);
    const discountLeft = Math.max(0, roundAmount(soldDiscount - sumAmounts(already.map((item) => Number(item.discountAmount ?? 0)))));
    const whole = Math.abs(quantity - remaining) <= QUANTITY_EPSILON;
    // The rest of the line refunds exactly what is left of it; a part, its price at the sale's rate
    // less its share of the line's discount.
    const discountAmount = whole
      ? discountLeft
      : Math.min(discountLeft, roundAmount((soldDiscount * quantity) / Number(sold.quantity)));
    const lineSubtotal = whole
      ? subtotalLeft
      : Math.min(subtotalLeft, roundAmount(roundAmount(Number(sold.price) * quantity) - discountAmount));
    const lineTax = late ? 0 : whole ? taxLeft : Math.min(taxLeft, roundAmount(lineSubtotal * Number(sold.taxRate)));
    return {
      lineIndex,
      productId: sold.productId,
      productName: sold.productName,
      price: Number(sold.price),
      quantity: whole ? remaining : quantity,
      taxRate: Number(sold.taxRate),
      ...(discountAmount > 0 ? { discountAmount } : {}),
      lineSubtotal: Math.max(0, lineSubtotal),
      lineTax: Math.max(0, lineTax),
      isService: sold.isService === true,
    };
  });
}

/**
 * Returns of till sales (audit 2026-12-10, #18).
 *
 * The goods come back to the refunding till's branch, the money goes out of its open drawer (or
 * back to the card or account), the books are reversed for what came back, and — when the sale
 * carried a comprobante — a credit note is issued that cites it: in the Dominican Republic an E34
 * for an issuer that issues e-CF (even against a pre-printed B02 of before: *Formato e-CF*, nota
 * 79), a B04 for one that does not. The E34 goes through the e-CF outbox like the sale's E32.
 *
 * A supervisor's act (`pos:manage_shifts`, enforced by the route), with a reason, in one
 * transaction with the sale and the refunding shift locked: two supervisors cannot return the same
 * units twice, and the drawer's count moves with the refund.
 */
@Injectable()
export class PosReturnsService {
  private readonly logger = new Logger(PosReturnsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly inventory: GoodsOfSaleService,
    private readonly postingService: PosPostingService,
    private readonly numbering: FiscalAdapterFactory,
    private readonly fiscalSubmissions: FiscalSubmissionService,
    private readonly signing: SigningReadinessService,
    private readonly contingencies: FiscalContingencyService,
  ) {}

  async returnSale(organizationId: string, saleId: string, dto: ReturnSaleDto, actor: AuthenticatedUser): Promise<PosSaleReturnView> {
    let owedCountry: string | null = null;
    const saved = await this.dataSource.transaction(async (manager) => {
      const sale = await manager
        .createQueryBuilder(PosSale, 'sale')
        .where('sale.organizationId = :organizationId', { organizationId })
        .andWhere('sale.id = :saleId', { saleId })
        .setLock('pessimistic_write')
        .getOne();
      if (!sale) throw new NotFoundError('pos.sale_not_found');
      if (sale.status !== PosSaleStatus.PAID) throw new BadRequestError('pos.return_of_voided_sale');

      const shift = await manager
        .createQueryBuilder(PosShift, 'shift')
        .where('shift.organizationId = :organizationId', { organizationId })
        .andWhere('shift.terminalId = :terminalId', { terminalId: dto.terminalId })
        .andWhere('shift.status = :status', { status: PosShiftStatus.OPEN })
        .setLock('pessimistic_write')
        .getOne();
      if (!shift) throw new BadRequestError('pos.return_needs_open_shift');

      const identity = await organizationFiscalIdentity(manager, organizationId);
      const timeZone = identity?.timeZone ?? 'UTC';
      const today = await organizationToday(manager, organizationId);
      // Past the market's window the refund is the price only, and the note says so (DO: 30 days,
      // Reglamento 293-11 arts. 8 and 28; the e-CF's `IndicadorNotaCredito` is then 1). Elsewhere
      // a return always gives the tax back.
      const late = !creditNoteRefundsTax(identity?.country ?? null, fiscalDate(timeZone, sale.createdAt), today);

      const previous = await manager.find(PosSaleReturn, { where: { organizationId, posSaleId: sale.id } });
      const items = returnLines(sale, previous, dto.lines, late);
      const subtotal = sumAmounts(items.map((item) => item.lineSubtotal));
      const tax = sumAmounts(items.map((item) => item.lineTax));
      const total = sumAmounts([subtotal, tax]);
      if (!(total > 0)) throw new BadRequestError('pos.return_has_nothing_to_refund');
      const fullReturn =
        previous.length === 0 &&
        (sale.items ?? []).every((sold, index) => {
          const line = items.find((item) => item.lineIndex === index);
          return line !== undefined && Math.abs(Number(line.quantity) - Number(sold.quantity)) <= QUANTITY_EPSILON;
        });

      const saleReturn = manager.create(PosSaleReturn, {
        id: randomUUID(),
        organizationId,
        posSaleId: sale.id,
        shiftId: shift.id,
        branchId: shift.branchId ?? sale.branchId ?? null,
        terminalId: dto.terminalId,
        items,
        subtotal,
        tax,
        total,
        refundMethod: dto.refundMethod,
        fullReturn,
        late,
        reason: dto.reason.trim(),
        returnedBy: actor.id,
        createdAt: new Date(),
        fiscalNumber: null,
        fiscalDocumentType: null,
        fiscalSequence: null,
        fiscalSeries: null,
        fiscalAttributes: {},
        journalEntryId: null,
        costJournalEntryId: null,
        costOfReturn: 0,
      });

      await this.inventory.hold(manager, organizationId, items.map((item) => item.productId));
      // The credit note, when the sale carried a comprobante: drawn inside this transaction, so a
      // refused one gives its number back.
      const country = identity?.country ?? null;
      if (sale.fiscalNumber) {
        const note = await this.creditNoteNumber(manager, organizationId, country, sale, saleReturn, timeZone);
        saleReturn.fiscalNumber = note?.fiscalNumber ?? null;
        saleReturn.fiscalDocumentType = note?.documentType ?? null;
        saleReturn.fiscalSequence = note?.sequence ?? null;
        saleReturn.fiscalSeries = note?.series ?? null;
        saleReturn.fiscalNumberExpiresAt = note?.expiresAt ?? null;
        // A note declares what the sale it modifies declared (audit 2026-12-13, F-06).
        saleReturn.fiscalAttributes = note ? await issuedDocumentFiscalAttributes(manager, organizationId, { inherited: sale.fiscalAttributes }) : {};
      }
      const electronic = this.electronicCountry(country, saleReturn.fiscalDocumentType);
      if (electronic) {
        await this.signing.assertReadyToSign(organizationId, manager);
        if (!(await this.fiscalSubmissions.canTransmit(organizationId, electronic, manager))) {
          throw new BadRequestError('invoices.transmission_not_configured', { country: electronic });
        }
      }

      // The goods back on the refunding branch's shelf, at the cost the kardex takes them in at.
      let cost = 0;
      for (const item of items) {
        if (item.isService || !(await isStockedProduct(manager, organizationId, item.productId))) continue;
        const { unitCost, lots } = await this.inventory.increaseStock(item.productId, Number(item.quantity), manager, organizationId, {
          place: { branchId: saleReturn.branchId },
          type: 'SALE_RETURN',
          reference: `POS return ${dto.terminalId}`,
          sourceType: 'pos_sale_return',
          sourceId: saleReturn.id,
          // The lots the customer brought back when named; else the very lots the sale took (V4).
          lots: dto.lines.find((line) => line.lineIndex === item.lineIndex)?.lots,
          reverseOf: { sourceType: 'pos_sale', sourceId: sale.id },
        });
        item.unitCost = unitCost;
        if (lots.length) item.lots = lots;
        cost = sumAmounts([cost, roundAmount(unitCost * Number(item.quantity))]);
      }
      saleReturn.costOfReturn = cost;

      const cash = dto.refundMethod === 'cash' ? total : 0;
      await this.postingService.postReturn(
        manager,
        saleReturn,
        {
          cash,
          nonCash: roundAmount(total - cash),
          goodsRevenue: sumAmounts(items.filter((item) => !item.isService).map((item) => item.lineSubtotal)),
          servicesRevenue: sumAmounts(items.filter((item) => item.isService).map((item) => item.lineSubtotal)),
          goodsDiscount: sumAmounts(items.filter((item) => !item.isService).map((item) => item.discountAmount ?? 0)),
          servicesDiscount: sumAmounts(items.filter((item) => item.isService).map((item) => item.discountAmount ?? 0)),
          tax,
          cost,
        },
        sale,
        today,
        actor.id,
      );
      const stored = await manager.save(PosSaleReturn, saleReturn);

      // The note is owed to the authority from the moment the return exists (outbox).
      if (electronic) {
        await this.fiscalSubmissions.registerPendingPosReturn(stored, electronic, manager);
        // Its credit note, checked now as the outbox will build it (QA-05).
        await this.fiscalSubmissions.assertPosReturnIssuable(stored, manager);
        owedCountry = electronic;
      }

      shift.refundsTotal = sumAmounts([Number(shift.refundsTotal ?? 0), total]);
      shift.refundsCount = (shift.refundsCount ?? 0) + 1;
      if (cash > 0) shift.cashRefundsTotal = sumAmounts([Number(shift.cashRefundsTotal ?? 0), cash]);
      await manager.save(PosShift, shift);

      this.logger.warn(
        {
          event: 'pos_sale_returned',
          organizationId,
          saleId: sale.id,
          returnId: stored.id,
          shiftId: shift.id,
          total,
          late,
          fiscalNumber: stored.fiscalNumber,
          returnedBy: actor.id,
        },
        'POS sale returned',
      );
      return stored;
    });

    if (owedCountry) {
      await sealThenTransmit(
        this.dataSource,
        organizationId,
        (sealOnly, onSealed) => this.fiscalSubmissions.processPosReturn(saved.id, organizationId, onSealed, { sealOnly }),
        this.logger,
        `POS return ${saved.id}`,
        this.fiscalSubmissions.sealsAhead(owedCountry),
      );
    }
    return this.withFiscalStamp(organizationId, saved);
  }

  /** A sale's returns, oldest first, each with its credit note's verification. */
  async listReturns(organizationId: string, saleId: string): Promise<PosSaleReturnView[]> {
    const sale = await this.dataSource.getRepository(PosSale).findOne({ where: { id: saleId, organizationId }, select: ['id'] });
    if (!sale) throw new NotFoundError('pos.sale_not_found');
    const returns = await this.dataSource
      .getRepository(PosSaleReturn)
      .find({ where: { organizationId, posSaleId: saleId }, order: { createdAt: 'ASC' } });
    return Promise.all(returns.map((saleReturn) => this.withFiscalStamp(organizationId, saleReturn)));
  }

  private async withFiscalStamp(organizationId: string, saleReturn: PosSaleReturn): Promise<PosSaleReturnView> {
    const fiscalStamp = saleReturn.fiscalNumber
      ? await this.fiscalSubmissions.printedStamp(organizationId, { posSaleReturnId: saleReturn.id })
      : null;
    return Object.assign(saleReturn, { fiscalStamp });
  }

  /**
   * The credit note's number, from the market's numbering, as a note of the sale.
   *
   * An issuer of electronic documents credits even a pre-printed sale with an electronic note; under
   * a contingency it declared, which says it cannot issue one, even an electronic sale with a
   * pre-printed note, replaced with the rest when the contingency ends (`noteEmissionOf`).
   */
  private async creditNoteNumber(
    manager: EntityManager,
    organizationId: string,
    country: string | null,
    sale: PosSale,
    saleReturn: PosSaleReturn,
    timeZone: string,
  ): Promise<FiscalNumberAssignment | null> {
    const adapter = this.numbering.forCountry(country);
    const paper = await this.contingencies.paperIssuing(organizationId, saleReturn.branchId, undefined, manager);
    const note = new Invoice();
    Object.assign(note, {
      organizationId,
      branchId: saleReturn.branchId,
      type: InvoiceType.CREDIT_NOTE,
      status: InvoiceStatus.CREDIT_NOTE,
      consideration: 'ONEROUS',
      customerName: sale.customerName ?? '',
      customerTaxId: null,
      tax: saleReturn.tax,
      subtotal: saleReturn.subtotal,
      total: saleReturn.total,
      currencyCode: await organizationBaseCurrency(manager, organizationId),
    });
    const assignment = await adapter.assignCreditNoteNumber({
      invoice: note,
      organizationId,
      manager,
      requestedType: null,
      ...noteEmissionOf(paper),
      originalInvoice: posSaleAsInvoice(sale, timeZone),
    });
    if (!assignment.fiscalNumber && !assignment.documentType) return null;
    await this.contingencies.assertPaperAllowed(organizationId, assignment.documentType, saleReturn.branchId, undefined, manager);
    return assignment;
  }

  /** The market's code when this document type is an electronic one its regime transmits; else null. */
  private electronicCountry(country: string | null, documentType: string | null): string | null {
    if (!country || !documentType) return null;
    const type = marketFor(country).documents.types.find((candidate) => candidate.code === documentType);
    return type?.isElectronic && this.fiscalSubmissions.handles(country) ? country : null;
  }
}
