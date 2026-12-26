import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  CopilotToolContext,
  CopilotToolRegistry,
  asValidDto,
  opt,
  partyName,
  s,
} from '../contracts/copilot/copilot-tools.contract';
import { PERMISSIONS } from '../shared/permissions';
import { InvoicesService } from './invoices.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { InvoiceStatus } from './entities/invoice.entity';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { PaymentTerms } from '../contracts/payment-terms/payment-terms.contract';
import type { DataAccess } from '../shared/tenancy/tenant-unit-of-work';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

const LINE = s.object({
  product_id: s.nullable(s.string('Product id from search_products; null for a free-text line')),
  description: s.nullable(s.string('Required when there is no product')),
  quantity: s.number('> 0'),
  unit_price: s.nullable(s.number("Null to use the product's own sale price")),
});

/**
 * Sales invoices, as copilot tools: reading them, and proposing a DRAFT. The draft is built and
 * priced by the same `preview` the invoice form uses; it is created (never issued) only when the
 * person confirms, and issuing it — which assigns the fiscal number — stays on the invoice screen.
 */
@Injectable()
export class InvoicesCopilotTools implements OnModuleInit {
  constructor(
    private readonly registry: CopilotToolRegistry,
    private readonly invoices: InvoicesService,
    private readonly db: TenantUnitOfWork,
    /** When the draft falls due, resolved as the invoice form and the service resolve it (ARQ-11). */
    private readonly paymentTerms: PaymentTerms,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      {
        kind: 'read',
        name: 'list_invoices',
        branchScope: 'applied',
        records: 'invoice',
        externalText: true,
        description:
          'Sales invoices, newest first, filtered by status, customer, issue-date range or a number/name fragment. ' +
          "Returns number, fiscal number (the authority's number where the market has one, e.g. NCF, CFDI folio), customer, dates, total, balance, status and consideration " +
          "(GRATUITOUS: a delivery free of charge — a sample or gift — whose total is its stated value, owed by nobody and never revenue).",
        permissions: [PERMISSIONS.INVOICES_VIEW],
        inputSchema: s.object({
          status: s.nullable(s.enum(Object.values(InvoiceStatus))),
          customer_id: s.nullable(s.string()),
          from: s.nullable(s.string('Issue date from, YYYY-MM-DD')),
          to: s.nullable(s.string('Issue date to, YYYY-MM-DD')),
          search: s.nullable(s.string('Invoice number, fiscal number or customer name fragment')),
          limit: s.integer('1-50'),
        }),
        run: async (ctx, input) => {
          const page = await this.invoices.findAll(ctx.organizationId, {
            status: opt(input, 'status'),
            customerId: opt(input, 'customer_id'),
            from: opt(input, 'from'),
            to: opt(input, 'to'),
            search: opt(input, 'search'),
            limit: Math.min(Math.max(Number(input['limit'] ?? 20), 1), 50),
            actorUserId: ctx.user.id,
          });
          return {
            total: page.total,
            items: page.items.map((invoice) => ({
              id: invoice.id,
              number: invoice.invoiceNumber,
              fiscalNumber: invoice.fiscalNumber ?? null,
              customer: invoice.customerName,
              issueDate: invoice.issueDate,
              dueDate: invoice.dueDate,
              currency: invoice.currencyCode,
              total: Number(invoice.total),
              balance: Number(invoice.balance),
              status: invoice.status,
              consideration: invoice.consideration,
            })),
          };
        },
      },
      {
        kind: 'read',
        name: 'get_invoice',
        branchScope: 'applied',
        records: 'invoice',
        externalText: true,
        description:
          'One sales invoice with its lines, taxes and payments status, and its consideration ' +
          '(GRATUITOUS: a delivery free of charge, owed by nobody and never revenue).',
        permissions: [PERMISSIONS.INVOICES_VIEW],
        inputSchema: s.object({ id: s.string('Invoice id from list_invoices') }),
        run: async (ctx, input) => {
          const invoice = await this.invoices.findOne(String(input['id']), ctx.organizationId, ctx.user.id);
          return {
            id: invoice.id,
            number: invoice.invoiceNumber,
            fiscalNumber: invoice.fiscalNumber ?? null,
            customer: invoice.customerName,
            issueDate: invoice.issueDate,
            dueDate: invoice.dueDate,
            currency: invoice.currencyCode,
            subtotal: Number(invoice.subtotal),
            tax: Number(invoice.tax),
            total: Number(invoice.total),
            balance: Number(invoice.balance),
            status: invoice.status,
            consideration: invoice.consideration,
            lines: (invoice.lineItems ?? []).map((line) => ({
              description: line.description,
              quantity: Number(line.quantity),
              price: Number(line.price),
              total: Number(line.lineSubtotal ?? 0),
            })),
          };
        },
      },
      {
        kind: 'draft',
        name: 'draft_invoice',
        branchScope: 'applied',
        description:
          'PROPOSE a sales invoice as a draft (not issued, no fiscal number). The person sees the priced preview and ' +
          'confirms it themselves. Resolve the customer and products with search_customers / search_products first.',
        permissions: [PERMISSIONS.INVOICES_CREATE],
        inputSchema: s.object({
          customer_id: s.string(),
          issue_date: s.nullable(s.string('YYYY-MM-DD; today when null')),
          payment_term_id: s.nullable(s.string("Payment term id; the customer's term, else the company default, when null")),
          due_date: s.nullable(s.string('YYYY-MM-DD typed by the person; from the payment term when null')),
          notes: s.nullable(s.string()),
          lines: s.array(LINE),
        }),
        propose: async (ctx, input) => {
          const dto = await this.toDto(ctx, input);
          const computed = await this.invoices.preview(dto, ctx.organizationId);
          const names = await productNames(this.db, ctx.organizationId, dto.lineItems.map((line) => line.productId));
          const customer = await partyName(this.db, 'customer', ctx.organizationId, dto.customerId);
          // The schedule the invoice will carry, by the same contract and precedence as the service
          // (ARQ-11). This used to read two day counts with its own SQL and its own fallback.
          const [party]: Array<{ paymentTermId: string | null; baseCurrency: string | null }> = await this.db.query(
            `SELECT c."payment_term_id" AS "paymentTermId", s."base_currency" AS "baseCurrency"
               FROM "customers" c
               LEFT JOIN "organization_settings" s ON s."organization_id" = c."organization_id"
              WHERE c."id" = $1 AND c."organization_id" = $2`,
            [dto.customerId, ctx.organizationId],
          );
          const due = await this.paymentTerms.dueScheduleFor({
            organizationId: ctx.organizationId,
            issueDate: dto.issueDate,
            total: computed.netReceivable,
            currencyCode: dto.currencyCode ?? party?.baseCurrency ?? 'USD',
            paymentTermId: dto.paymentTermId,
            dueDate: dto.dueDate,
            partyPaymentTermId: party?.paymentTermId ?? null,
          });
          return {
            // Dates resolved now: confirmed tomorrow, the invoice still carries the dates shown.
            input: { ...input, issue_date: dto.issueDate, payment_term_id: due.paymentTermId, due_date: due.dueDate },
            summary: `Draft invoice for ${customer} · ${dto.lineItems.length} line(s) · total ${computed.total}`,
            preview: {
              customerId: dto.customerId,
              customerName: customer,
              issueDate: dto.issueDate,
              dueDate: due.dueDate,
              paymentSchedule: due.schedule,
              earlyPaymentDiscount: due.earlyPaymentDiscount,
              subtotal: computed.subtotal,
              tax: computed.tax,
              total: computed.total,
              lines: computed.lines.map((line, index) => ({
                description: dto.lineItems[index]?.description || names.get(dto.lineItems[index]?.productId ?? '') || '',
                quantity: Number(dto.lineItems[index]?.quantity ?? 0),
                subtotal: line.subtotal,
                tax: line.taxAmount,
              })),
            },
          };
        },
        commit: async (ctx, input) => {
          const dto = await this.toDto(ctx, input);
          const invoice = await this.invoices.create(dto, ctx.organizationId, ctx.user.id);
          return { id: invoice.id, entityType: 'invoice', link: `/invoices/${invoice.id}`, label: invoice.invoiceNumber ?? '' };
        },
      },
    );
  }

  private async toDto(ctx: CopilotToolContext, input: Record<string, unknown>): Promise<CreateInvoiceDto> {
    const issueDate = opt<string>(input, 'issue_date') ?? (await organizationToday(this.db.manager, ctx.organizationId));
    const lines = Array.isArray(input['lines']) ? (input['lines'] as Array<Record<string, unknown>>) : [];
    return asValidDto(CreateInvoiceDto, {
      customerId: input['customer_id'],
      issueDate,
      paymentTermId: opt(input, 'payment_term_id'),
      dueDate: opt(input, 'due_date'),
      notes: opt(input, 'notes'),
      // Always a draft: issuing assigns the fiscal number and is done on the invoice screen.
      issue: false,
      lineItems: lines.map((line) => ({
        productId: opt(line, 'product_id'),
        description: opt(line, 'description'),
        quantity: line['quantity'],
        unitPrice: opt(line, 'unit_price'),
      })),
    });
  }
}

/** Product names by id, for previews of lines that name a product but carry no description. */
export async function productNames(dataSource: DataAccess, organizationId: string, ids: Array<string | undefined>) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Map<string, string>();
  const rows: Array<{ id: string; name: string }> = await dataSource.query(
    `SELECT "id", "name" FROM "products" WHERE "organization_id" = $1 AND "id" = ANY($2::uuid[])`,
    [organizationId, wanted],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}
