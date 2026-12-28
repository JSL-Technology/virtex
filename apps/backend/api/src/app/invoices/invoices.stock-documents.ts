import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { StockDocumentParty, StockDocumentRegistry, StockDocumentSource } from '../contracts/stock-documents/stock-document.contract';

/**
 * Who a sales document that moved stock was with, for the lot trace (V4): an invoice and its
 * cancellation, a credit note and its annulment. The customer named on the document — the master
 * record's contact details when there is one, the name as printed otherwise.
 */
@Injectable()
export class InvoicesStockDocuments implements StockDocumentSource, OnModuleInit {
  readonly sourceTypes = ['invoice', 'credit_note', 'invoice_cancellation', 'invoice_rejection_annulment', 'credit_note_rejection_annulment'];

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
      `SELECT i."id", COALESCE(i."fiscal_number", i."invoiceNumber") AS "number", i."customer_id" AS "partyId",
              COALESCE(c."companyName", i."customerName") AS "partyName", c."email" AS "partyEmail", c."phone" AS "partyPhone"
         FROM "invoices" i
         LEFT JOIN "customers" c ON c."id" = i."customer_id" AND c."organization_id" = i."organization_id"
        WHERE i."organization_id" = $1 AND i."id" = ANY($2::uuid[])`,
      [organizationId, [...sourceIds]],
    );
    return rows.map((row) => ({
      sourceType,
      sourceId: row['id'] as string,
      number: row['number'],
      partyKind: 'customer',
      partyId: row['partyId'],
      partyName: row['partyName'],
      partyEmail: row['partyEmail'],
      partyPhone: row['partyPhone'],
    }));
  }
}
