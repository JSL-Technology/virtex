import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { StockDocumentParty, StockDocumentRegistry, StockDocumentSource } from '../contracts/stock-documents/stock-document.contract';

/**
 * Who a till ticket was sold to, for the lot trace (V4): the buyer named on it, when they gave a
 * name for their tax credit; otherwise an unnamed customer — the trace still counts the units.
 * A return names the sale it came from.
 */
@Injectable()
export class PosStockDocuments implements StockDocumentSource, OnModuleInit {
  readonly sourceTypes = ['pos_sale', 'pos_sale_void', 'pos_sale_return'];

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
    const rows: Array<Record<string, string | null>> =
      sourceType === 'pos_sale_return'
        ? await manager.query(
            `SELECT r."id", COALESCE(r."fiscal_number", s."fiscal_number") AS "number", s."customerName" AS "partyName"
               FROM "pos_sale_returns" r JOIN "pos_sales" s ON s."id" = r."pos_sale_id"
              WHERE r."organization_id" = $1 AND r."id" = ANY($2::uuid[])`,
            [organizationId, [...sourceIds]],
          )
        : await manager.query(
            `SELECT s."id", s."fiscal_number" AS "number", s."customerName" AS "partyName"
               FROM "pos_sales" s WHERE s."organization_id" = $1 AND s."id" = ANY($2::uuid[])`,
            [organizationId, [...sourceIds]],
          );
    return rows.map((row) => ({
      sourceType,
      sourceId: row['id'] as string,
      number: row['number'],
      partyKind: 'customer',
      partyId: null,
      partyName: row['partyName'],
      partyEmail: null,
      partyPhone: null,
    }));
  }
}
