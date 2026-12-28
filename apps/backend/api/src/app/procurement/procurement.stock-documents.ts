import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { StockDocumentParty, StockDocumentRegistry, StockDocumentSource } from '../contracts/stock-documents/stock-document.contract';

/**
 * Who goods received against an order came from, for the lot trace (V4): the order's supplier. A
 * receipt, its void and a return to the supplier all carry the receipt's id.
 */
@Injectable()
export class ProcurementStockDocuments implements StockDocumentSource, OnModuleInit {
  readonly sourceTypes = ['purchase_order_receipt', 'purchase_return'];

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
      `SELECT r."id", r."number" AS "number", o."supplier_id" AS "partyId", s."name" AS "partyName",
              s."email" AS "partyEmail", s."phone" AS "partyPhone"
         FROM "purchase_order_receipts" r
         JOIN "purchase_orders" o ON o."id" = r."order_id"
         LEFT JOIN "suppliers" s ON s."id" = o."supplier_id" AND s."organization_id" = o."organization_id"
        WHERE r."organization_id" = $1 AND r."id" = ANY($2::uuid[])`,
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
