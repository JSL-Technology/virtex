import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { StockPartyKind } from '@virtex/shared/types';

/** A document a stock movement names, as the stock ledger stores it. */
export interface StockDocumentRef {
  sourceType: string;
  sourceId: string;
}

/**
 * Who a stock document was with, for the lot trace (V4): the supplier a lot came from, the customer
 * it went to. Inventory knows only the `(sourceType, sourceId)` pair its kardex lines carry; the
 * module that owns the document says what it is.
 */
export interface StockDocumentParty extends StockDocumentRef {
  /** The document's own number: `FAC-00000012`, `REC-2026-000003`. */
  number: string | null;
  partyKind: StockPartyKind | null;
  partyId: string | null;
  partyName: string | null;
  /** The contact details a recall needs, when the document has them. */
  partyEmail: string | null;
  partyPhone: string | null;
}

/**
 * One module's answer for the source types it owns. `describe` receives the ids of one type at a
 * time and returns what it finds; an id it does not know is simply absent.
 */
export interface StockDocumentSource {
  readonly sourceTypes: ReadonlyArray<string>;
  describe(
    manager: EntityManager,
    organizationId: string,
    sourceType: string,
    sourceIds: ReadonlyArray<string>,
  ): Promise<StockDocumentParty[]>;
}

/**
 * The modules that own documents which move stock register here (sales, the till, purchasing,
 * payables), so a lot recall can say who to call without Inventory importing any of them.
 */
@Injectable()
export class StockDocumentRegistry {
  private readonly sources = new Map<string, StockDocumentSource>();

  register(source: StockDocumentSource): void {
    for (const type of source.sourceTypes) {
      if (!this.sources.has(type)) this.sources.set(type, source);
    }
  }

  /** What each document is, by `sourceType:sourceId`; documents no module describes are absent. */
  async describe(
    manager: EntityManager,
    organizationId: string,
    refs: ReadonlyArray<StockDocumentRef>,
  ): Promise<Map<string, StockDocumentParty>> {
    const byType = new Map<string, Set<string>>();
    for (const ref of refs) {
      if (!ref.sourceId || !this.sources.has(ref.sourceType)) continue;
      const ids = byType.get(ref.sourceType) ?? new Set<string>();
      ids.add(ref.sourceId);
      byType.set(ref.sourceType, ids);
    }
    const found = new Map<string, StockDocumentParty>();
    for (const [type, ids] of byType) {
      const source = this.sources.get(type);
      if (!source) continue;
      for (const party of await source.describe(manager, organizationId, type, [...ids])) {
        found.set(`${party.sourceType}:${party.sourceId}`, party);
      }
    }
    return found;
  }
}
