import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { StockDocumentParty, StockDocumentRegistry, StockDocumentSource } from '../contracts/stock-documents/stock-document.contract';

/**
 * Who goods a supplier's bill brought in came from, for the lot trace (V4): the bill's supplier,
 * for the bill and for its void.
 */
@Injectable()
export class AccountsPayableStockDocuments implements StockDocumentSource, OnModuleInit {
  readonly sourceTypes = ['vendor_bill', 'vendor_bill_void'];

  constructor(private readonly registry: StockDocumentRegistry) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async describe(
    manager: EntityManager,
    organizationId: string,
    sourceType: string,
    sourceIds: ReadonlyArray<string>,
  ): Promise<StockDocumentParty[]> {
    const rows: Array<Record<string, string | null>> = await manager.query(
      `SELECT b."id", COALESCE(b."supplier_fiscal_number", b."supplier_invoice_number") AS "number", b."vendor_id" AS "partyId",
              s."name" AS "partyName", s."email" AS "partyEmail", s."phone" AS "partyPhone"
         FROM "vendor_bills" b
         LEFT JOIN "suppliers" s ON s."id" = b."vendor_id" AND s."organization_id" = b."organization_id"
        WHERE b."organization_id" = $1 AND b."id" = ANY($2::uuid[])`,
      [organizationId, [...sourceIds]],
    );
    return rows.map((row) => ({
      sourceType,
      sourceId: row['id'] as string,
      number: row['number'],
      partyKind: 'supplier',
      partyId: row['partyId'],
      partyName: row['partyName'],
      partyEmail: row['partyEmail'],
      partyPhone: row['partyPhone'],
    }));
  }
}
