import * as path from 'path';
import { DataSource } from 'typeorm';
import { FlowDocumentType } from '@virtex/shared/types';
import { isFlowDocumentType } from './contracts/document-flow.contracts';
import { DocumentFlowCatalog } from './document-flow.catalog';
import { EDGE_SPECS, NODE_SPECS, statusKindOf } from './document-flow.specs';

/**
 * The registry names entities and properties as strings — that is what keeps the map from
 * importing a dozen modules — so nothing but this test notices when one of them stops existing.
 *
 * It loads the real entity metadata (by glob, the way the CLI data source does, so the boundary
 * checker sees no import) without connecting to a database, compiles the catalog against it and
 * requires zero problems.
 */
describe('relationship map registry', () => {
  let catalog: DocumentFlowCatalog;
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      entities: [
        path.join(__dirname, '..', '**', '*.entity.{js,ts}'),
        path.join(__dirname, '..', '..', '..', '..', '..', '..', 'libs', '**', '*.entity.{js,ts}'),
      ],
    });
    // Metadata only: `buildMetadatas` reads the decorators and opens no connection.
    await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    catalog = new DocumentFlowCatalog(dataSource);
  }, 120_000);

  it('resolves every node and edge spec against the live entities', () => {
    expect(catalog.problems()).toEqual([]);
    expect(catalog.nodes()).toHaveLength(Object.values(FlowDocumentType).length);
    expect(catalog.edges()).toHaveLength(EDGE_SPECS.length);
  });

  /**
   * The map is typed by the list of each document that `@virtex/shared/types` declares. The accounting
   * ones still declare theirs in the entity, and this reads it there: a hand-written copy of the lists
   * lived here, and four statuses were missing from both (audit 2026-12-27, FU-06).
   */
  it('knows every status the database column admits', () => {
    const read = catalog.nodes().flatMap(({ spec }) => {
      const column = dataSource.getMetadata(spec.entity).columns.find((one) => one.propertyName === spec.statusProp);
      return column?.enum && spec.statusMap ? [{ type: spec.type, admitted: column.enum.map(String).sort(), known: Object.keys(spec.statusMap).sort() }] : [];
    });
    expect(read.map((one) => one.type)).toEqual(expect.arrayContaining(['JOURNAL_ENTRY', 'INTERCOMPANY_TRANSACTION', 'FIXED_ASSET']));
    for (const { type, admitted, known } of read) expect({ type, known }).toEqual({ type, known: admitted });
  });

  it('reads every searchable type by a number column', () => {
    for (const node of catalog.nodes()) {
      if (node.spec.searchable) expect(node.selects['number']).toBeDefined();
    }
  });

  it('declares one spec per document type, keyed consistently', () => {
    for (const type of Object.values(FlowDocumentType)) {
      expect(NODE_SPECS[type].type).toBe(type);
      expect(NODE_SPECS[type].typeKey).toBe(`relationship_map.doc.${type.toLowerCase()}`);
    }
  });

  it('refuses prototype keys as document types', () => {
    for (const evil of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '', 'sales_invoice']) {
      expect(isFlowDocumentType(evil)).toBe(false);
    }
    expect(isFlowDocumentType('SALES_INVOICE')).toBe(true);
  });
});

describe('relationship map statuses', () => {
  it('says that a bill held for a mismatch and a submission of unknown fate still wait for somebody', () => {
    expect(statusKindOf(NODE_SPECS.VENDOR_BILL, 'ON_HOLD')).toBe('pending');
    expect(statusKindOf(NODE_SPECS.FISCAL_SUBMISSION, 'UNKNOWN')).toBe('pending');
    expect(statusKindOf(NODE_SPECS.FISCAL_SUBMISSION, 'WITHDRAWN')).toBe('cancelled');
    expect(statusKindOf(NODE_SPECS.PURCHASE_ORDER, 'CLOSED')).toBe('closed');
  });

  it('keeps a partially received order and a partially paid invoice open', () => {
    expect(statusKindOf(NODE_SPECS.PURCHASE_ORDER, 'PARTIALLY_RECEIVED')).toBe('open');
    expect(statusKindOf(NODE_SPECS.PURCHASE_ORDER, 'RECEIVED')).toBe('closed');
    expect(statusKindOf(NODE_SPECS.SALES_INVOICE, 'Partially Paid')).toBe('open');
    expect(statusKindOf(NODE_SPECS.VENDOR_BILL, 'PARTIALLY_PAID')).toBe('open');
  });

  it('closes an invoiced quote', () => {
    expect(statusKindOf(NODE_SPECS.SALES_QUOTE, 'INVOICED')).toBe('closed');
  });

  it('never guesses an unknown value', () => {
    expect(statusKindOf(NODE_SPECS.SALES_INVOICE, 'Postponed')).toBe('unknown');
    expect(statusKindOf(NODE_SPECS.SALES_OPPORTUNITY, 'NEGOTIATION')).toBe('open');
    expect(statusKindOf(NODE_SPECS.BANK_TRANSFER, null)).toBe('closed');
  });
});
