import { Injectable, OnModuleInit } from '@nestjs/common';
import { SaleDocumentColumns, SaleLineColumns, SalesRows, SalesScopeSql, SalesSource, SalesSourceRegistry } from '../../contracts/sales/sales-source.contract';
import { documentUnitCostSql } from '../../inventory/contracts/stock-cost.contract';

/**
 * Who bought: the company's customer with the tax id on the ticket or, when it states none, the
 * company's «Consumidor final», which is the customer of the sales that do not identify the buyer.
 * A tax id that is not of a customer goes by what the ticket says. Two joins and not one with an
 * `OR`, which would walk every customer of the company for each ticket.
 */
const BUYER = `LEFT JOIN "customers" c ON c."organization_id" = s."organization_id" AND c."taxId" = s."customer_tax_id"
               LEFT JOIN "customers" anyone ON anyone."organization_id" = s."organization_id" AND anyone."is_final_consumer" AND s."customer_tax_id" IS NULL`;
const PRODUCT = `LEFT JOIN "products" p ON p."id" = (item->>'productId')::uuid`;
const OF_THE_BUYER = {
  customerId: 'COALESCE(c."id", anyone."id")',
  customerCode: 's."customer_tax_id"',
  customerName: 'COALESCE(c."companyName", anyone."companyName", s."customerName")',
} as const;
const OF_THE_PRODUCT = {
  productId: `(item->>'productId')::uuid`,
  productCode: 'p."sku"',
  productName: `COALESCE(p."name", item->>'productName')`,
} as const;

/**
 * What the till sold: its tickets that stand, less what was returned of them. A ticket is not an
 * invoice and never becomes one. The till charges in the books' currency.
 */
@Injectable()
export class TillSales implements SalesSource, OnModuleInit {
  readonly sourceName = 'till';

  constructor(private readonly sources: SalesSourceRegistry) {}

  onModuleInit(): void {
    this.sources.register(this);
  }

  documents(scope: SalesScopeSql): SalesRows<SaleDocumentColumns>[] {
    return [
      {
        columns: { soldOn: scope.dayOf('s."createdAt"'), amount: 's."total"', isSale: 'true' },
        from: `FROM "pos_sales" s WHERE ${this.tickets(scope)}`,
      },
      {
        columns: { soldOn: scope.dayOf('r."created_at"'), amount: '-r."total"', isSale: 'false' },
        from: `FROM "pos_sale_returns" r WHERE ${this.returns(scope)}`,
      },
    ];
  }

  lines(scope: SalesScopeSql): SalesRows<SaleLineColumns>[] {
    return [
      {
        columns: {
          ...OF_THE_PRODUCT,
          ...OF_THE_BUYER,
          quantity: `(item->>'quantity')::numeric`,
          revenue: `(item->>'lineSubtotal')::numeric`,
          cost: `(item->>'quantity')::numeric * ${documentUnitCostSql({
            organizationId: 's."organization_id"',
            sourceType: `'pos_sale'`,
            sourceId: 's."id"',
            productId: `(item->>'productId')::uuid`,
          })}`,
        },
        from: `FROM "pos_sales" s CROSS JOIN LATERAL jsonb_array_elements(s."items") item ${PRODUCT} ${BUYER} WHERE ${this.tickets(scope)}`,
      },
      {
        columns: {
          ...OF_THE_PRODUCT,
          ...OF_THE_BUYER,
          quantity: `-(item->>'quantity')::numeric`,
          revenue: `-(item->>'lineSubtotal')::numeric`,
          cost: `-(item->>'quantity')::numeric * NULLIF((item->>'unitCost')::numeric, 0)`,
        },
        from: `FROM "pos_sale_returns" r
               JOIN "pos_sales" s ON s."id" = r."pos_sale_id" AND s."organization_id" = r."organization_id"
              CROSS JOIN LATERAL jsonb_array_elements(r."items") item ${PRODUCT} ${BUYER} WHERE ${this.returns(scope)}`,
      },
    ];
  }

  private tickets(scope: SalesScopeSql): string {
    return `s."organization_id" = ${scope.organizationId}
      AND s."status" = 'PAID'
      AND ${scope.soldAt('s."createdAt"')}
      AND (${scope.branches} IS NULL OR s."branch_id" = ANY(${scope.branches}))`;
  }

  /** A ticket with a return cannot be voided, so a return always takes from one that stands. */
  private returns(scope: SalesScopeSql): string {
    return `r."organization_id" = ${scope.organizationId}
      AND ${scope.soldAt('r."created_at"')}
      AND (${scope.branches} IS NULL OR r."branch_id" = ANY(${scope.branches}))`;
  }
}
