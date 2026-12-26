import { EntityManager } from 'typeorm';
import { Invoice, InvoiceType } from './entities/invoice.entity';
import { issuedFiscalAttributes, statedFiscalAttributes } from './document-fiscal-attributes';

/**
 * What a document declares to its authority beyond its figures — the Dominican TipoIngresos — is
 * frozen on it when it is issued (audit 2026-12-13, F-06): what was stated for it, else what the
 * document it modifies declared, else the company's own answer. Never a code nobody declared.
 */
describe('the fiscal attributes a document is issued with', () => {
  const companyAnswering = (fiscalProfile: Record<string, string>, original?: Partial<Invoice>) =>
    ({
      findOne: async () => ({ id: 'org-1', country: 'DO', taxId: '131246753', fiscalProfile, timezone: 'America/Santo_Domingo' }),
      getRepository: () => ({ findOne: async () => original ?? null }),
    }) as unknown as EntityManager;

  it('an invoice that states nothing declares the company’s answer', async () => {
    const invoice = { type: InvoiceType.INVOICE, fiscalAttributes: {} };
    await expect(issuedFiscalAttributes(invoice, 'org-1', companyAnswering({ tipoIngreso: '01' }))).resolves.toEqual({ tipoIngreso: '01' });
  });

  it('an invoice that states its own declares it: a lease from a company whose income is operations', async () => {
    const invoice = { type: InvoiceType.INVOICE, fiscalAttributes: { tipoIngreso: '04' } };
    await expect(issuedFiscalAttributes(invoice, 'org-1', companyAnswering({ tipoIngreso: '01' }))).resolves.toEqual({ tipoIngreso: '04' });
  });

  it('a note declares what the document it modifies declared, whatever the company says now', async () => {
    const note = { type: InvoiceType.CREDIT_NOTE, originalInvoiceId: 'inv-1', fiscalAttributes: {} };
    const manager = companyAnswering({ tipoIngreso: '02' }, { id: 'inv-1', fiscalAttributes: { tipoIngreso: '04' } });
    await expect(issuedFiscalAttributes(note, 'org-1', manager)).resolves.toEqual({ tipoIngreso: '04' });
  });

  it('refuses to issue when nobody declared it: the code is never invented', async () => {
    const invoice = { type: InvoiceType.INVOICE, fiscalAttributes: {} };
    await expect(issuedFiscalAttributes(invoice, 'org-1', companyAnswering({}))).rejects.toMatchObject({
      messageKey: 'invoices.document_fiscal_attributes_missing',
    });
  });

  it('a draft keeps only published codes, of fields the market asks of a document', () => {
    expect(statedFiscalAttributes('DO', { tipoIngreso: ' 04 ' })).toEqual({ tipoIngreso: '04' });
    expect(statedFiscalAttributes('DO', undefined)).toEqual({});
    expect(() => statedFiscalAttributes('DO', { tipoIngreso: '99' })).toThrow();
    expect(() => statedFiscalAttributes('DO', { regimenFiscal: '601' })).toThrow();
  });
});
