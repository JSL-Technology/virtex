import { Injectable, OnModuleInit } from '@nestjs/common';
import { SaleDocumentColumns, SaleLineColumns, SalesRows, SalesScopeSql, SalesSource, SalesSourceRegistry } from '../../contracts/sales/sales-source.contract';

/**
 * Which invoices are sales, and with what sign.
 *
 * An issued invoice or debit note adds, a credit note subtracts, and a draft or a delivery free of
 * charge is not a sale. The subtle one is the void document. An invoice annulled or rejected left
 * the sales and leaves the figure. An invoice credited in full is void too, but it is still the
 * sale it was, corrected by its note (`CancellationMode.CREDIT_NOTE`): leaving it out while its
 * note subtracts takes the sale away twice, so a 1,000 sale returned the same day read as −1,000.
 */
const COUNTS = `(i."consideration" = 'ONEROUS'
  AND i."status" <> 'Draft'
  AND (i."status" <> 'Void' OR i."cancellation_mode" = 'CREDIT_NOTE'))`;

const SIGN = `(CASE WHEN i."type" = 'CREDIT_NOTE' THEN -1 ELSE 1 END)`;

/**
 * What the line cost, in the books' currency: the stock ledger's unit cost, never the document's
 * currency. Zero is what the column holds when nobody recorded one. Goods credited without coming
 * back (`restockGoods: false`) were still spent, as the ledger has it.
 */
const COST = `(CASE
  WHEN i."type" = 'CREDIT_NOTE' AND i."cost_of_sale" = 0 AND li."productId" IS NOT NULL AND NOT li."is_service" THEN 0
  ELSE NULLIF(li."unit_cost", 0) * li."quantity" * ${SIGN} END)`;

@Injectable()
export class InvoiceSales implements SalesSource, OnModuleInit {
  readonly sourceName = 'invoices';

  constructor(private readonly sources: SalesSourceRegistry) {}

  onModuleInit(): void {
    this.sources.register(this);
  }

  documents(scope: SalesScopeSql): SalesRows<SaleDocumentColumns>[] {
    return [
      {
        columns: { soldOn: 'i."issueDate"', amount: `${SIGN} * i."total_in_base_currency"`, isSale: `i."type" = 'INVOICE'` },
        from: `FROM "invoices" i WHERE ${this.asked(scope)}`,
      },
    ];
  }

  lines(scope: SalesScopeSql): SalesRows<SaleLineColumns>[] {
    return [
      {
        columns: {
          productId: 'li."productId"',
          productCode: 'p."sku"',
          productName: 'COALESCE(p."name", li."description")',
          customerId: 'i."customer_id"',
          customerCode: 'i."customer_tax_id"',
          customerName: 'i."customerName"',
          quantity: `${SIGN} * li."quantity"`,
          // The tax base, not `line_subtotal`: the document's own discount comes off that one.
          revenue: `${SIGN} * li."taxable_base" * i."exchange_rate"`,
          cost: COST,
        },
        from: `FROM "invoice_line_item" li
               JOIN "invoices" i ON i."id" = li."invoiceId"
               LEFT JOIN "products" p ON p."id" = li."productId"
              WHERE ${this.asked(scope)}`,
      },
    ];
  }

  private asked(scope: SalesScopeSql): string {
    return `i."organization_id" = ${scope.organizationId}
      AND ${COUNTS}
      AND ${scope.soldOn('i."issueDate"')}
      AND (${scope.branches} IS NULL OR i."branch_id" = ANY(${scope.branches}))`;
  }
}
