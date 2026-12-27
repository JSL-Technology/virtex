import { toStockQuantity } from '../../inventory/contracts/unit-conversion.contract';
import { Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BUSINESS_EVENTS } from '../../contracts/business-events/business-events.contract';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, In } from 'typeorm';
import { QuoteStatus } from '@virtex/shared/types';
import { Quote } from '../entities/quote.entity';
import { QuoteLine } from '../entities/quote-line.entity';
import { CreateQuoteDto, UpdateQuoteDto } from '../dto/create-quote.dto';
import { CustomersService } from '../../customers/customers.service';
import { DocumentSequencesService } from '../../shared/document-sequences/document-sequences.service';
import { DocumentType } from '../../shared/document-sequences/entities/document-sequence.entity';
import { StockReservationRegistry, StockShortfallView } from '../../contracts/stock-reservations/stock-reservation.contract';
import { InvoicesService } from '../../invoices/invoices.service';
import { CreateInvoiceDto } from '../../invoices/dto/create-invoice.dto';
import { Invoice } from '../../invoices/entities/invoice.entity';
import type { PreviewedDocument } from '../../invoices/invoices.service';
import { OrganizationSettings } from '../../organizations/entities/organization-settings.entity';
import { ExchangeRates } from '../../contracts/exchange-rates/exchange-rates.contract';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { organizationTimeZoneOf } from '../../organizations/contracts/fiscal-today.contract';
import { fiscalDate } from '../../shared/fiscal-clock';
import { applyBranchScope, assertDocumentInScope, loadBranchScope, reassignDocumentBranch, resolveDocumentBranch } from '../../organizations/contracts/branch.contract';
import { organizationBaseCurrency } from '../../organizations/contracts/base-currency.contract';
import { convertToCurrency } from '../../common/money';

/** A quote as read: the row plus whether its validity has run out. */
export type QuoteView = Quote & {
  expired: boolean;
  /** On acceptance: the warehouses that now promise more than they hold (INV-07). */
  stockShortfalls?: StockShortfallView[];
};

/** The `source_type` an accepted quote's reservations carry. */
export const QUOTE_DEMAND = 'quote';

const isoDate = (value: Date | string): string => String(value instanceof Date ? value.toISOString() : value).slice(0, 10);

/**
 * Sales quotes, as a document with a lifecycle.
 *
 * DRAFT → SENT → ACCEPTED → INVOICED, with REJECTED (the customer said no, and why) and CANCELLED
 * (withdrawn before an answer) as the other ends. A quote past its validity date reads as expired:
 * it can still be rejected or cancelled, not accepted — the customer is accepting a price the
 * company no longer promised; it is duplicated with new dates instead.
 *
 * QA M-09: «Nueva cotización» led to «módulo en construcción». The API could create a quote and
 * convert an ACCEPTED one, and nothing could make a quote accepted, so conversion was unreachable.
 * The totals carried no tax, so the price a customer accepted grew by the ITBIS on the invoice.
 * Totals are now computed by the invoice's own engine (`InvoicesService.preview`): the quote shows
 * what the invoice will charge, to the cent.
 */
@Injectable()
export class QuotesService {
  constructor(
    @InjectRepository(Quote)
    private readonly quoteRepository: Repository<Quote>,

    @InjectRepository(OrganizationSettings)
    private readonly orgSettingsRepository: Repository<OrganizationSettings>,
    private readonly exchangeRates: ExchangeRates,
    private readonly dataSource: DataSource,

    private readonly customersService: CustomersService,
    private readonly documentSequencesService: DocumentSequencesService,
    private readonly invoicesService: InvoicesService,
    /** The goods an accepted quote sets aside until it is invoiced or withdrawn (INV-07). */
    private readonly reservations: StockReservationRegistry,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** Announce a business fact after its transaction committed (see `contracts/business-events`). */
  private announce(name: string, quote: { id: string; quoteNumber?: string; total?: number; currencyCode?: string; status?: string }, organizationId: string, extra: Record<string, unknown> = {}): void {
    this.events?.emit(name, {
      organizationId,
      quoteId: quote.id,
      quoteNumber: quote.quoteNumber ?? null,
      total: quote.total === undefined ? null : Number(quote.total),
      currencyCode: quote.currencyCode ?? null,
      status: quote.status ?? null,
      ...extra,
    });
  }

  /** What the quote comes to, without saving: the invoice engine on the quote's lines. */
  async preview(dto: CreateQuoteDto, organizationId: string): Promise<PreviewedDocument> {
    this.assertDates(dto);
    return this.invoicesService.preview(this.asInvoice(dto), organizationId);
  }

  async create(dto: CreateQuoteDto, organizationId: string, owner: { id: string }): Promise<Quote> {
    this.assertDates(dto);
    const computed = await this.invoicesService.preview(this.asInvoice(dto), organizationId);
    const created = await this.dataSource.transaction(async (manager) => {
      const customer = await this.customersService.findOne(dto.customerId, organizationId, manager);
      const { currencyCode, exchangeRate, baseCurrency } = await this.currencyFor(dto, organizationId, manager);

      // A quote is not an invoice: drawing its number from the CUSTOMER_INVOICE sequence consumed
      // invoice numbers for documents that may never be invoiced.
      const quoteNumber = await this.documentSequencesService.getNextNumber(organizationId, DocumentType.QUOTE, manager);

      const branchId = await resolveDocumentBranch(manager, organizationId, owner.id, dto.branchId);
      const quote = manager.create(Quote, {
        organizationId,
        branchId,
        owner: { id: owner.id },
        customer,
        opportunity: dto.opportunityId ? { id: dto.opportunityId } : undefined,
        quoteNumber,
        issueDate: dto.issueDate as unknown as Date,
        expiryDate: dto.expiryDate as unknown as Date,
        currencyCode,
        exchangeRate,
        status: QuoteStatus.DRAFT,
      } as Partial<Quote>);
      this.applyComputation(quote, dto, computed, exchangeRate, baseCurrency);
      return manager.save(quote);
    });
    this.announce(BUSINESS_EVENTS.QUOTE_CREATED, created, organizationId, {
      customerId: created.customer?.id ?? null,
      customerName: (created.customer as { companyName?: string } | undefined)?.companyName ?? null,
      actorUserId: owner.id,
    });
    return created;
  }

  async update(id: string, dto: UpdateQuoteDto, organizationId: string, actorUserId: string | null = null): Promise<Quote> {
    this.assertDates(dto);
    const computed = await this.invoicesService.preview(this.asInvoice(dto), organizationId);
    return this.dataSource.transaction(async (manager) => {
      const quote = await this.load(id, organizationId, manager, true);
      if (quote.status !== QuoteStatus.DRAFT) {
        throw new ConflictError('sales.quote_not_editable', { quoteNumber: quote.quoteNumber });
      }
      const customer = await this.customersService.findOne(dto.customerId, organizationId, manager);
      const { currencyCode, exchangeRate, baseCurrency } = await this.currencyFor(dto, organizationId, manager);

      // The lines are the document: replaced whole, in the order written.
      await manager.delete(QuoteLine, { quote: { id: quote.id } });
      Object.assign(quote, {
        customer,
        opportunity: dto.opportunityId ? { id: dto.opportunityId } : null,
        issueDate: dto.issueDate,
        expiryDate: dto.expiryDate,
        currencyCode,
        exchangeRate,
        branchId: await reassignDocumentBranch(manager, organizationId, actorUserId, quote.branchId, dto.branchId),
      });
      this.applyComputation(quote, dto, computed, exchangeRate, baseCurrency);
      return manager.save(quote);
    });
  }

  async findAll(
    organizationId: string,
    filters: { status?: string; branchId?: string } = {},
    actorUserId?: string,
  ): Promise<QuoteView[]> {
    const statuses = Object.values(QuoteStatus) as string[];
    const query = this.quoteRepository
      .createQueryBuilder('quote')
      .leftJoinAndSelect('quote.customer', 'customer')
      .leftJoinAndSelect('quote.lines', 'lines')
      .where('quote.organizationId = :organizationId', { organizationId });
    if (filters.status && statuses.includes(filters.status)) {
      query.andWhere('quote.status = :status', { status: filters.status });
    }
    if (actorUserId || filters.branchId) {
      const scope = await loadBranchScope(this.dataSource.manager, organizationId, actorUserId ?? null);
      applyBranchScope(query, 'quote', scope, filters.branchId);
    }
    const quotes = await query.orderBy('quote.issueDate', 'DESC').addOrderBy('quote.quoteNumber', 'DESC').getMany();
    return quotes.map((quote) => this.view(quote));
  }

  async findOne(id: string, organizationId: string, actorUserId?: string): Promise<QuoteView> {
    const quote = await this.load(id, organizationId, this.dataSource.manager, true);
    if (actorUserId) {
      assertDocumentInScope(await loadBranchScope(this.dataSource.manager, organizationId, actorUserId), quote.branchId);
    }
    return this.view(quote);
  }

  /** The customer has it. Nothing is e-mailed from here; this records that it went out. */
  async markSent(id: string, organizationId: string): Promise<QuoteView> {
    return this.transition(id, organizationId, [QuoteStatus.DRAFT], (quote) => {
      quote.status = QuoteStatus.SENT;
      quote.sentAt = new Date();
    });
  }

  /**
   * The customer said yes. From DRAFT as well as SENT: a quote agreed across the counter was never
   * «sent». Refused once expired: the customer is accepting a price no longer promised.
   */
  async accept(id: string, organizationId: string): Promise<QuoteView> {
    const today = await this.todayFor(organizationId);
    let stockShortfalls: StockShortfallView[] = [];
    const view = await this.transition(
      id,
      organizationId,
      [QuoteStatus.DRAFT, QuoteStatus.SENT],
      (quote) => {
        if (isoDate(quote.expiryDate) < today) {
          throw new ConflictError('sales.quote_expired_cannot_accept', { quoteNumber: quote.quoteNumber });
        }
        quote.status = QuoteStatus.ACCEPTED;
        quote.acceptedAt = new Date();
      },
      // An accepted quote is the company's sales order: its goods are set aside in the warehouse
      // of the branch that quoted it, in the same transaction, so the till and every other sale
      // stop offering them (INV-07). A promise is never refused for want of stock; the
      // warehouses left short are returned so the person accepting it knows what to buy.
      async (manager, quote) => {
        stockShortfalls = await this.reservations.reserve(
          manager,
          organizationId,
          { sourceType: QUOTE_DEMAND, sourceId: quote.id, reference: quote.quoteNumber },
          // In stock units: ten boxes of 24 set aside 240 pieces (INV-14).
          (quote.lines ?? [])
            .filter((line) => line.product?.id)
            .map((line) => ({ productId: line.product.id, quantity: toStockQuantity(Number(line.quantity), line.stockFactor) })),
          { branchId: quote.branchId },
        );
      },
    );
    this.announce(BUSINESS_EVENTS.QUOTE_ACCEPTED, view, organizationId);
    return Object.assign(view, { stockShortfalls });
  }

  /** The customer said no. The reason is what sales needs next time. */
  async reject(id: string, reason: string, organizationId: string): Promise<QuoteView> {
    const text = reason?.trim();
    if (!text) throw new BadRequestError('sales.quote_rejection_reason_required');
    const view = await this.transition(
      id,
      organizationId,
      [QuoteStatus.DRAFT, QuoteStatus.SENT, QuoteStatus.ACCEPTED],
      (quote) => {
        quote.status = QuoteStatus.REJECTED;
        quote.rejectedAt = new Date();
        quote.rejectionReason = text;
      },
      // What an accepted quote had set aside is free again (INV-07); a no-op for one never accepted.
      (manager, quote) => this.reservations.release(manager, organizationId, { sourceType: QUOTE_DEMAND, sourceId: quote.id }, 'rejected'),
    );
    this.announce(BUSINESS_EVENTS.QUOTE_REJECTED, view, organizationId, { reason: text });
    return view;
  }

  /** Withdrawn before an answer. Kept, numbered: a gap in the numbering is not explained by absence. */
  async cancel(id: string, reason: string | undefined, organizationId: string): Promise<QuoteView> {
    return this.transition(id, organizationId, [QuoteStatus.DRAFT, QuoteStatus.SENT], (quote) => {
      quote.status = QuoteStatus.CANCELLED;
      quote.rejectionReason = reason?.trim() || null;
    });
  }

  /**
   * A new draft from an existing quote: same customer and lines, dated today, valid for as long
   * as the original was. How an expired or rejected quote is revised.
   */
  async duplicate(id: string, organizationId: string, owner: { id: string }): Promise<Quote> {
    const source = await this.load(id, organizationId, this.dataSource.manager, true);
    const validityDays = Math.max(
      1,
      Math.round((Date.parse(isoDate(source.expiryDate)) - Date.parse(isoDate(source.issueDate))) / 86_400_000),
    );
    const issueDate = await this.todayFor(organizationId);
    const expiryDate = new Date(Date.parse(issueDate) + validityDays * 86_400_000).toISOString().slice(0, 10);
    return this.create(
      {
        customerId: source.customer.id,
        issueDate,
        expiryDate,
        currencyCode: source.currencyCode,
        documentDiscountRate: Number(source.documentDiscountRate) || undefined,
        notes: source.notes ?? undefined,
        lines: this.sortedLines(source).map((line) => ({
          productId: line.product?.id,
          description: line.description,
          quantity: Number(line.quantity),
          // The unit the quote stated; a line written before units converted is in the stock unit.
          unitOfMeasure: line.unitOfMeasure ?? undefined,
          unitPrice: Number(line.unitPrice),
          discountRate: Number(line.discountRate) || undefined,
        })),
      },
      organizationId,
      owner,
    );
  }

  /**
   * Turn an accepted quote into an invoice.
   *
   * The invoice is created as a DRAFT: converting a quote is a commercial step, and issuing is a
   * fiscal one that consumes an e-NCF. Its lines carry the quote's prices and discounts; the tax
   * comes from the catalogue exactly as on a directly created invoice.
   *
   * The quote is claimed first (ACCEPTED → INVOICED in one conditional UPDATE) so two clicks, or two
   * people, cannot make two invoices from it; if the invoice cannot be created the claim is undone.
   */
  async convertToInvoice(quoteId: string, organizationId: string, options: { issue?: boolean } = {}): Promise<Invoice> {
    const quote = await this.load(quoteId, organizationId, this.dataSource.manager, true);
    if (quote.status === QuoteStatus.INVOICED) {
      throw new ConflictError('sales.quote_quote_number_has_already_invoiced', { quoteNumber: quote.quoteNumber });
    }
    if (quote.status !== QuoteStatus.ACCEPTED) {
      throw new BadRequestError('sales.only_accepted_quotes_can_invoiced');
    }
    if (!quote.lines?.length) {
      throw new BadRequestError('sales.quote_has_no_lines_invoice');
    }

    const claimed = await this.quoteRepository.update(
      { id: quote.id, organizationId, status: QuoteStatus.ACCEPTED },
      { status: QuoteStatus.INVOICED },
    );
    if (!claimed.affected) {
      throw new ConflictError('sales.quote_quote_number_has_already_invoiced', { quoteNumber: quote.quoteNumber });
    }

    try {
      const settings = await this.orgSettingsRepository.findOne({ where: { organizationId } });
      const termDays = quote.customer?.paymentTermDays ?? settings?.defaultPaymentTermDays ?? 30;
      const issueDate = await this.todayFor(organizationId);
      const dueDate = new Date(Date.parse(issueDate) + Math.max(0, termDays) * 86_400_000).toISOString().slice(0, 10);

      const invoice = await this.invoicesService.create(
        {
          customerId: quote.customer.id,
          // Invoiced from the branch that quoted it.
          branchId: quote.branchId ?? undefined,
          issueDate,
          dueDate,
          currencyCode: quote.currencyCode,
          // A quote offers a price: what it becomes is a sale, never a delivery free of charge (F-07).
          consideration: 'ONEROUS',
          documentDiscountRate: Number(quote.documentDiscountRate) || undefined,
          notes: quote.notes ?? undefined,
          issue: options.issue === true,
          lineItems: this.sortedLines(quote).map((line) => ({
            productId: line.product?.id,
            description: line.description,
            quantity: Number(line.quantity),
            // The unit the quote stated; a line written before units converted is in the stock unit.
            unitOfMeasure: line.unitOfMeasure ?? undefined,
            unitPrice: Number(line.unitPrice),
            discountRate: Number(line.discountRate) || undefined,
          })),
        } as CreateInvoiceDto,
        organizationId,
        null,
        // The goods the accepted quote set aside pass to the invoice in its own transaction, so
        // the invoice issues against them and nobody else can take them in between (INV-07).
        { takesReservationsOf: { sourceType: QUOTE_DEMAND, sourceId: quote.id } },
      );
      await this.quoteRepository.update({ id: quote.id, organizationId }, { invoiceId: invoice.id });
      return invoice;
    } catch (error) {
      await this.quoteRepository.update(
        { id: quote.id, organizationId, status: QuoteStatus.INVOICED },
        { status: QuoteStatus.ACCEPTED },
      );
      throw error;
    }
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────

  private assertDates(dto: CreateQuoteDto): void {
    if (isoDate(dto.expiryDate) < isoDate(dto.issueDate)) {
      throw new BadRequestError('sales.quote_expiry_before_issue');
    }
  }

  private asInvoice(dto: CreateQuoteDto): CreateInvoiceDto {
    return {
      customerId: dto.customerId,
      issueDate: dto.issueDate,
      dueDate: dto.expiryDate,
      currencyCode: dto.currencyCode,
      documentDiscountRate: dto.documentDiscountRate,
      lineItems: dto.lines.map((line) => ({
        productId: line.productId,
        description: line.description,
        quantity: line.quantity,
        unitOfMeasure: line.unitOfMeasure,
        unitPrice: line.unitPrice,
        discountRate: line.discountRate,
      })),
    } as CreateInvoiceDto;
  }

  private applyComputation(
    quote: Quote,
    dto: CreateQuoteDto,
    computed: PreviewedDocument,
    exchangeRate: number,
    baseCurrency: string,
  ): void {
    quote.lines = dto.lines.map((line, index) => {
      const result = computed.lines[index];
      const priced = computed.pricing[index];
      return Object.assign(new QuoteLine(), {
        lineOrder: index,
        product: line.productId ? { id: line.productId } : null,
        description: line.description.trim(),
        quantity: line.quantity,
        // The unit the preview resolved, and the stock units one of it holds — frozen (INV-14).
        unitOfMeasure: priced?.unitOfMeasure ?? line.unitOfMeasure ?? null,
        stockFactor: priced?.stockFactor ?? 1,
        // The price the preview settled on: the one sent, or the list's / catalogue's.
        unitPrice: priced?.unitPrice ?? line.unitPrice ?? 0,
        priceListId: priced?.priceListId ?? null,
        listPrice: priced?.listPrice ?? null,
        discountRate: line.discountRate ?? 0,
        taxRate: result?.taxRate ?? 0,
        taxAmount: result?.taxAmount ?? 0,
        lineTotal: result?.subtotal ?? 0,
      });
    });
    quote.documentDiscountRate = dto.documentDiscountRate ?? 0;
    quote.notes = dto.notes?.trim() || null;
    quote.subtotal = computed.subtotal;
    quote.discountTotal =
      computed.discountTotal + computed.lines.reduce((sum, line) => sum + (line.discountAmount ?? 0), 0);
    quote.taxTotal = computed.tax + computed.excise;
    quote.total = computed.total;
    // In the base currency's own minor units, by the one conversion rule invoices use too.
    quote.totalInBaseCurrency = convertToCurrency(computed.total, exchangeRate, baseCurrency);
  }

  private async currencyFor(
    dto: CreateQuoteDto,
    organizationId: string,
    manager: EntityManager,
  ): Promise<{ currencyCode: string; exchangeRate: number; baseCurrency: string }> {
    const baseCurrency = await organizationBaseCurrency(manager, organizationId);
    const currencyCode = dto.currencyCode || baseCurrency;
    if (currencyCode === baseCurrency) return { currencyCode, exchangeRate: 1, baseCurrency };
    // Through the resolver: direct, inverted, or crossed through the dollar, in the direction the
    // document stores — units of base currency per one unit of transaction currency.
    const rateType = await this.exchangeRates.rateTypeFor(organizationId, manager);
    const exchangeRate = await this.exchangeRates.rateFor(currencyCode, baseCurrency, dto.issueDate, manager, rateType);
    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new BadRequestError('sales.exchange_rate_configured_currency_code_not', { currencyCode });
    }
    return { currencyCode, exchangeRate, baseCurrency };
  }

  private async load(id: string, organizationId: string, manager: EntityManager, withLines: boolean): Promise<Quote> {
    const quote = await manager.findOne(Quote, {
      where: { id, organizationId },
      relations: withLines ? ['customer', 'lines', 'lines.product'] : ['customer'],
    });
    if (!quote) throw new NotFoundError('sales.quote_not_found');
    return quote;
  }

  private async transition(
    id: string,
    organizationId: string,
    from: QuoteStatus[],
    apply: (quote: Quote) => void,
    /** What else the transition does, in its transaction, after the header is written. */
    alongside?: (manager: EntityManager, quote: Quote) => Promise<unknown>,
  ): Promise<QuoteView> {
    return this.dataSource.transaction(async (manager) => {
      // The quote row is locked first, so two transitions of one quote run one after the other.
      await manager.query(`SELECT "id" FROM "quotes" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [id, organizationId]);
      const quote = await this.load(id, organizationId, manager, true);
      if (!from.includes(quote.status)) {
        throw new ConflictError('sales.quote_transition_not_allowed', {
          quoteNumber: quote.quoteNumber,
          status: quote.status,
        });
      }
      apply(quote);
      // Only the header changes; saving the eager lines back is unnecessary and racy.
      const { lines, ...header } = quote;
      await manager.update(Quote, { id: quote.id, organizationId, status: In(from) }, {
        status: header.status,
        sentAt: header.sentAt,
        acceptedAt: header.acceptedAt,
        rejectedAt: header.rejectedAt,
        rejectionReason: header.rejectionReason,
      });
      if (alongside) await alongside(manager, { ...quote, lines } as Quote);
      return this.view({ ...quote, lines } as Quote);
    });
  }

  private sortedLines(quote: Quote): QuoteLine[] {
    return [...(quote.lines ?? [])].sort((a, b) => a.lineOrder - b.lineOrder);
  }

  /**
   * Today in the company's fiscal timezone (QA R3-M02): a quote converted at 21:00 in Santo Domingo
   * was dated tomorrow, from the server's UTC clock. The zone is remembered per company so the
   * synchronous `view` reads the same calendar.
   */
  private readonly zones = new Map<string, string>();
  private async todayFor(organizationId: string): Promise<string> {
    const zone = await organizationTimeZoneOf(this.dataSource.manager, organizationId);
    this.zones.set(organizationId, zone);
    return fiscalDate(zone);
  }

  private view(quote: Quote): QuoteView {
    const today = fiscalDate(this.zones.get(quote.organizationId) ?? 'UTC');
    const expired = [QuoteStatus.DRAFT, QuoteStatus.SENT].includes(quote.status) && isoDate(quote.expiryDate) < today;
    return Object.assign(quote, { lines: this.sortedLines(quote), expired });
  }
}
