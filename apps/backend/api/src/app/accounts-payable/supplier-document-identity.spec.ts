import { ReceivedDocumentAnswerRegistry } from '../contracts/fiscal-records/received-document-answer.contract';
import { exampleDocumentNumber } from '../markets';
import { AccountsPayableService } from './accounts-payable.service';
import type { BillSupplier } from './supplier-snapshot';

/**
 * The number on a supplier's document, checked by the rule of the company's own market.
 *
 * QA B-02: a purchase backed by a document the authority issues in the supplier's name needs that
 * supplier identified, because the return reports each purchase against their identifier and
 * rejects a line without one. The check used to run for one market and to skip every other, so the
 * same supplier invoice could be recorded — and paid — twice anywhere else (AP-03), and the refusal
 * named the Dominican comprobante to a tenant of any country.
 */
describe('the supplier’s document, by its market’s rule', () => {
  // No answer given to any supplier's document: that refusal has its own case in accounts-payable.spec.
  const service = Object.assign(Object.create(AccountsPayableService.prototype) as AccountsPayableService, {
    answers: new ReceivedDocumentAnswerRegistry(),
  });

  // The company is read through the organizations contract (`companyCountryOf`); every company
  // is in a market (`FK_organizations_country`).
  type Manager = {
    findOne: (entity: unknown, options: { where: { id: string } }) => Promise<unknown>;
    query: jest.Mock<Promise<unknown[]>, [string, unknown[]?]>;
  };
  const managerFor = (country: string, existing: Array<{ id: string }>): Manager => ({
    // By the entity's name: the organizations module's entity is not this module's to import.
    findOne: async (entity, { where }) => ((entity as { name?: string }).name === 'Organization' ? { id: where.id, country } : null),
    query: jest.fn(async (sql: string) => (sql.includes('vendor_bills') ? existing : [])),
  });

  const assertIdentity = (manager: Manager, raw: string | null, supplier: unknown): Promise<string | null> =>
    (
      service as unknown as {
        assertFiscalIdentity: (m: unknown, org: string, raw: string | null, s: unknown) => Promise<string | null>;
      }
    ).assertFiscalIdentity(manager, 'org-1', raw, supplier);

  /** The supplier as the bill names them: the number with the document it is, as the bill froze it (L-8c). */
  const party = (supplier: Partial<BillSupplier> & Pick<BillSupplier, 'name'>): BillSupplier => ({
    id: 'sup-0',
    taxId: null,
    documentType: null,
    documentCountry: null,
    country: null,
    taxpayerType: null,
    ...supplier,
  });
  const rnc = (taxId: string) => ({ taxId, documentType: 'RNC', documentCountry: 'DO' });
  const check = (
    country: string,
    raw: string | null,
    supplier: Partial<BillSupplier> & Pick<BillSupplier, 'name'>,
    existing: Array<{ id: string }> = [],
  ): Promise<string | null> => assertIdentity(managerFor(country, existing), raw, party(supplier));

  it('refuses a document the authority issues in the supplier’s name when the supplier is unidentified', async () => {
    await expect(check('DO', 'B0100000001', { name: 'Sin RNC SRL', taxId: null })).rejects.toMatchObject({
      messageKey: 'accounts_payable.supplier_document_requires_supplier_tax_id',
      params: { supplier: 'Sin RNC SRL', document: 'B0100000001', authority: 'DGII' },
    });
  });

  it('knows the supplier is identified by the document the bill states, not by the number (L-8c)', async () => {
    const unidentified = { messageKey: 'accounts_payable.supplier_document_requires_supplier_tax_id' };
    // A valid RNC's digits, stated as another state's document or as none.
    await expect(check('DO', 'B0100000001', { name: 'X', taxId: '130862346', documentType: 'NIT', documentCountry: 'CO' })).rejects.toMatchObject(unidentified);
    await expect(check('DO', 'B0100000001', { name: 'X', taxId: '130862346' })).rejects.toMatchObject(unidentified);
  });

  it('accepts a valid identifier and returns the number in the market’s canonical form', async () => {
    await expect(check('DO', 'b01-0000-0001', { name: 'X', ...rnc('130-86234-6') })).resolves.toBe('B0100000001');
  });

  it('says what the authority refused and why, in that authority’s name', async () => {
    await expect(check('DO', 'B01-123', { name: 'X', ...rnc('130862346') })).rejects.toMatchObject({
      messageKey: 'accounts_payable.supplier_document_refused',
      params: {
        document: 'B01-123',
        authority: 'DGII',
        reason: { messageKey: 'accounts_payable.supplier_document_reason.format', params: { example: exampleDocumentNumber('DO') } },
      },
    });
    await expect(check('DO', 'B9900000001', { name: 'X', ...rnc('130862346') })).rejects.toMatchObject({
      messageKey: 'accounts_payable.supplier_document_refused',
      params: { reason: { messageKey: 'accounts_payable.supplier_document_reason.unknown_type' } },
    });
  });

  it('needs no supplier identifier where the company issues the document itself', async () => {
    // A minor expense and a payment abroad: the counterparty has no local identifier by definition.
    await expect(check('DO', 'B1300000001', { name: 'Colmado', taxId: null })).resolves.toBe('B1300000001');
    await expect(check('DO', 'B1700000001', { name: 'AWS', taxId: null })).resolves.toBe('B1700000001');
  });

  it('checks the number of any market that publishes a shape, not one market’s', async () => {
    // The CFDI folio fiscal is a UUID the SAT stamped: a Mexican purchase is checked by the SAT's
    // rule and refused in the SAT's name, which the previous version never did for any market but one.
    await expect(check('MX', 'A-123', { name: 'Proveedor MX' })).rejects.toMatchObject({
      messageKey: 'accounts_payable.supplier_document_refused',
      params: { document: 'A-123', authority: 'SAT', reason: { messageKey: 'accounts_payable.supplier_document_reason.format' } },
    });
    await expect(check('MX', '6f8b1c2a-1234-4abc-9def-0123456789ab', { name: 'Proveedor MX' })).resolves.toBe(
      '6F8B1C2A-1234-4ABC-9DEF-0123456789AB',
    );
  });

  it('keeps as printed a number no authority publishes a shape for, and refuses nothing', async () => {
    // The honest answer in a market whose rule verifies nothing — the supplier's own invoice number:
    // not an error, and not a claim. The caller keeps what was typed; `null` says «nothing to correct».
    await expect(check('US', 'INV-7781', { name: 'Supplier LLC', taxId: null })).resolves.toBeNull();
  });

  it('does not apply when no number was given', async () => {
    await expect(check('DO', null, { name: 'Informal', taxId: null })).resolves.toBeNull();
    await expect(check('DO', '   ', { name: 'Informal', taxId: null })).resolves.toBeNull();
  });

  it('refuses the same document from the same supplier on a second live bill, in any market', async () => {
    const duplicate = { messageKey: 'accounts_payable.supplier_document_already_recorded' };
    await expect(
      check('DO', 'B0100000001', { id: 'sup-1', name: 'X', ...rnc('130862346') }, [{ id: 'bill-1' }]),
    ).rejects.toMatchObject(duplicate);
    // The rule ran in one market only: elsewhere the same invoice could be entered and paid twice.
    await expect(
      check('MX', '6f8b1c2a-1234-4abc-9def-0123456789ab', { id: 'sup-2', name: 'Proveedor MX' }, [{ id: 'bill-2' }]),
    ).rejects.toMatchObject(duplicate);
    await expect(
      check('US', 'INV-7781', { id: 'sup-3', name: 'Supplier LLC' }, [{ id: 'bill-3' }]),
    ).rejects.toMatchObject(duplicate);
  });

  it('compares the key as the database stores it, so case alone is not a different document', async () => {
    // A market that keeps the number as printed hands back mixed case and punctuation; the stored key
    // is upper-cased with the punctuation dropped, and comparing anything else misses the duplicate.
    const manager = managerFor('US', []);

    await assertIdentity(manager, 'inv-7781/a', party({ id: 'sup-4', name: 'Supplier LLC', taxId: '12-3456789', documentType: 'EIN', documentCountry: 'US' }));

    const duplicateQuery = manager.query.mock.calls.find((call) => String(call[0]).includes('vendor_bills'));
    expect(duplicateQuery?.[1]).toContain('INV7781A');
    expect(duplicateQuery?.[1]).toContain('123456789');
  });
});
