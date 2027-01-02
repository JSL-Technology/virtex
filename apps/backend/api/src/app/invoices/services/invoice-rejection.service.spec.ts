import { InvoiceRejectionService } from './invoice-rejection.service';
import { CancellationMode, Invoice, InvoiceStatus, InvoiceType } from '../entities/invoice.entity';
import { FiscalSubmission, FiscalSubmissionStatus } from '../../einvoicing/entities/fiscal-submission.entity';
import { UnreceivedCause } from '../../einvoicing/services/fiscal-rejection.service';
import { unitOfWorkOver } from '../../shared/tenancy/testing';

/**
 * QA-05 (QA 2026-12-19): the E440000000001 charged ITBIS, its regime's rules refused to build it
 * after it was numbered, and it sat in error with nothing the taxpayer could do. A document the
 * authority never received now has the two ways out of a rejected one: corrected and sent again —
 * here as the E31 the sale should have been — or withdrawn, never sent.
 *
 * The service is built with only what the two paths read; the decisions are the real ones.
 */
describe('InvoiceRejectionService — a document the authority never received (QA-05)', () => {
  const refusal = {
    issues: [{ field: 'IndicadorFacturacion', messageKey: 'einvoicing.do.document_type_cannot_carry_itbis', params: { line: 1, type: '44' } }],
    at: '2026-12-18T10:00:00.000Z',
  };
  const invoice = () =>
    Object.assign(new Invoice(), {
      id: 'inv-44',
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      status: InvoiceStatus.PENDING,
      invoiceNumber: 'FAC-44',
      fiscalNumber: 'E440000000001',
      fiscalDocumentType: 'E44',
      fiscalSequence: 1,
      fiscalSeries: '',
      fiscalNumberExpiresAt: '2027-12-31',
      customerTaxId: '131246796',
      customerTaxIdType: 'RNC',
      customerTaxIdCountry: 'DO',
      customerTaxpayerKind: 'company',
      customerName: 'Zona Franca QA SRL',
      creditedTotal: 0,
      lineItems: [],
      notes: null,
    });
  const submission = () =>
    Object.assign(new FiscalSubmission(), {
      id: 'sub-44',
      organizationId: 'org-1',
      countryCode: 'DO',
      status: FiscalSubmissionStatus.ERROR,
      fiscalNumber: 'E440000000001',
      documentType: 'E44',
      refusal,
      reviewRequiredAt: new Date('2026-12-18T10:00:00Z'),
      trackingId: null,
      sentAt: null,
      sequenceConsumed: null,
      replacesFiscalNumber: null,
    });

  const harness = () => {
    const document = invoice();
    const locked = { submission: submission(), cause: UnreceivedCause.NEVER_DELIVERED };
    const manager: any = {
      query: jest.fn(async (sql: string) => (sql.includes('customer_payment_lines') ? [{ collections: 0, notes: 0 }] : [])),
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === Invoice) return document;
        // The company's fiscal day (`organizationToday`), read by entity name: no private import of another module.
        if ((entity as { name?: string })?.name === 'Organization') return { id: 'org-1', country: 'DO', timezone: 'America/Santo_Domingo' };
        return null;
      }),
      save: jest.fn(async (value: unknown) => value),
    };
    // The application's unit of work over this manager: `transaction` and `run` are its own.
    const db = unitOfWorkOver(manager);
    const rejections: any = {
      lockUnreceived: jest.fn(async () => locked),
      archive: jest.fn(async () => ({ id: 'rej-1', organizationId: 'org-1' })),
      mayReuseNumber: jest.fn(() => true),
      assertBuyerQualifies: jest.fn(),
      reissue: jest.fn(async () => undefined),
      release: jest.fn(async () => true),
      annul: jest.fn(async () => ({ released: true })),
    };
    const invoices: any = {
      assignFiscalNumber: jest.fn(async () => ({
        assignment: { fiscalNumber: 'E310000000009', documentType: 'E31', expiresAt: '2027-12-31', sequence: 9, series: '' },
      })),
      holdGoods: jest.fn(async () => undefined),
      returnGoods: jest.fn(async () => undefined),
    };
    const submissions: any = { assertIssuable: jest.fn(async () => undefined), process: jest.fn(async () => null) };
    const posting: any = { postCancellation: jest.fn(async () => ({ revenueEntryId: 'je-1', costEntryId: null })) };
    const events: any = { emit: jest.fn() };
    const customers: any = { resolveIdentityDocument: jest.fn() };
    const service = new InvoiceRejectionService(db, invoices, rejections, submissions, posting, events, customers);
    return { service, document, locked, manager, rejections, invoices, submissions, posting, customers };
  };

  it('is sent again as the type the sale should have been, its unspent number back to its range', async () => {
    const { service, rejections, invoices, submissions } = harness();
    const saved = await service.reissue('inv-44', { reason: 'Lleva ITBIS: es un crédito fiscal', documentType: 'E31' } as never, 'org-1', 'u-1');

    expect(rejections.archive).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'sub-44' }), UnreceivedCause.NEVER_DELIVERED);
    expect(invoices.assignFiscalNumber).toHaveBeenCalledWith(expect.anything(), 'E31', 'org-1', expect.anything());
    expect(rejections.release).toHaveBeenCalledWith(expect.anything(), 'org-1', 'sub-44', expect.objectContaining({ fiscalNumber: 'E440000000001', sequence: 1 }));
    expect(saved).toMatchObject({ fiscalNumber: 'E310000000009', fiscalDocumentType: 'E31' });
    expect(saved.notes).toBe('Reenviado corregido, sin haberse recibido: Lleva ITBIS: es un crédito fiscal');
    // Checked as the outbox will build it, after the submission is reset to carry it.
    expect(submissions.assertIssuable).toHaveBeenCalledWith(expect.objectContaining({ fiscalNumber: 'E310000000009' }), expect.anything());
    expect(rejections.reissue.mock.invocationCallOrder[0]).toBeLessThan(submissions.assertIssuable.mock.invocationCallOrder[0]);
  });

  it('a correction its rules still refuse is refused with its reasons, and nothing is sent', async () => {
    const { service, submissions } = harness();
    submissions.assertIssuable.mockRejectedValueOnce(
      Object.assign(new Error('refused'), { messageKey: 'einvoicing.document_refused_before_numbering' }),
    );
    await expect(service.reissue('inv-44', { reason: 'Corregido' } as never, 'org-1', 'u-1')).rejects.toMatchObject({
      messageKey: 'einvoicing.document_refused_before_numbering',
    });
    // Refused inside the transaction: it rolls back, and the outbox is never asked to send.
    await new Promise((resolve) => setImmediate(resolve));
    expect(submissions.process).not.toHaveBeenCalled();
  });

  it('withdrawn: undone in the books and the stock, marked as never filed, its number given back', async () => {
    const { service, rejections, invoices, posting, locked } = harness();
    const saved = await service.annul('inv-44', { reason: 'ITBIS en un E44' } as never, 'org-1', 'u-1');

    expect(posting.postCancellation).toHaveBeenCalled();
    expect(invoices.returnGoods).toHaveBeenCalled();
    // Its goods first, then its entries: the order every document takes them in (R-15).
    expect(invoices.holdGoods.mock.invocationCallOrder[0]).toBeLessThan(posting.postCancellation.mock.invocationCallOrder[0]);
    expect(saved).toMatchObject({ status: InvoiceStatus.VOID, cancellationMode: CancellationMode.WITHDRAWN, balance: 0 });
    expect(rejections.annul).toHaveBeenCalledWith(
      expect.anything(),
      locked,
      expect.objectContaining({ id: 'rej-1' }),
      expect.objectContaining({ release: expect.objectContaining({ fiscalNumber: 'E440000000001', documentType: 'E44', sequence: 1 }) }),
    );
  });

  it('a rejected one is annulled as rejected, not withdrawn', async () => {
    const { service, locked } = harness();
    locked.cause = UnreceivedCause.REJECTED;
    const saved = await service.annul('inv-44', { reason: 'Rechazado' } as never, 'org-1', 'u-1');
    expect(saved.cancellationMode).toBe(CancellationMode.REJECTED);
  });

  describe('which document a corrected buyer identifier is, decided before it is checked (L-8b)', () => {
    const correct = async (dto: Record<string, unknown>, frozen: Partial<Invoice> = {}) => {
      const parts = harness();
      Object.assign(parts.document, frozen);
      parts.customers.resolveIdentityDocument.mockImplementation(
        async (input: { taxId: string; taxpayerKind?: string }, _organization: string, known?: string | null) => ({
          taxId: input.taxId.replace(/-/g, ''),
          identityDocumentTypeCode: 'RESOLVED',
          identityDocumentCountry: 'ZZ',
          taxpayerKind: input.taxpayerKind ?? known ?? null,
        }),
      );
      const saved = await parts.service.reissue('inv-44', { reason: 'Identificación corregida', ...dto } as never, 'org-1', 'u-1');
      const calls = parts.customers.resolveIdentityDocument.mock.calls;
      return {
        saved,
        asked: calls.map(([input]: [unknown]) => input),
        known: calls.map((call: unknown[]) => call[2]),
      };
    };

    it('is the document the correction names', async () => {
      const { asked } = await correct({ customerTaxId: '001-1234567-8', customerTaxIdType: 'CEDULA', customerTaxIdCountry: 'do' });
      expect(asked).toEqual([{ taxId: '001-1234567-8', identityDocumentTypeCode: 'CEDULA', identityDocumentCountry: 'DO' }]);
    });

    it("of a buyer named by another state's document, that same document: a passport does not become an RNC by its shape", async () => {
      const { asked } = await correct(
        { customerTaxId: '123456789' },
        { customerTaxId: 'X1234567', customerTaxIdType: 'PASSPORT', customerTaxIdCountry: 'XX' },
      );
      expect(asked).toEqual([{ taxId: '123456789', identityDocumentTypeCode: 'PASSPORT', identityDocumentCountry: 'XX' }]);
    });

    it("of a domestic buyer, the one the market's own documents recognise", async () => {
      const { asked } = await correct({ customerTaxId: '001-1234567-8' });
      expect(asked).toEqual([{ taxId: '001-1234567-8' }]);
    });

    it('stores the number with the document the catalogue answered, and asks it once', async () => {
      const { saved, asked } = await correct({ customerTaxId: '101-23456-3' });
      expect(asked).toHaveLength(1);
      expect(saved).toMatchObject({ customerTaxId: '101234563', customerTaxIdType: 'RESOLVED', customerTaxIdCountry: 'ZZ' });
    });

    it('stores the kind of party the resolver answered: the one the correction states, else the one the document froze (L-8b2)', async () => {
      const stated = await correct({ customerTaxId: '9001234567', customerTaxpayerKind: 'individual' }, { customerTaxpayerKind: 'company' });
      expect(stated.asked).toEqual([{ taxId: '9001234567', taxpayerKind: 'individual' }]);
      expect(stated.known).toEqual(['company']);
      expect(stated.saved).toMatchObject({ customerTaxpayerKind: 'individual' });

      const frozen = await correct({ customerTaxId: '9001234567' }, { customerTaxpayerKind: 'company' });
      expect(frozen.known).toEqual(['company']);
      expect(frozen.saved).toMatchObject({ customerTaxpayerKind: 'company' });
    });
  });

  /**
   * AFIP checks the receiver VAT condition a comprobante states against its register, and the class
   * follows from it (L-8b3b). A corrected condition is judged as a customer's, and the market decides
   * the class again: a rejected factura A whose buyer is a consumidor final is reissued as a B, with
   * a new number, never as the A it was.
   */
  describe('a corrected answer of the buyer to its market (L-8b3b)', () => {
    const argentine = () => {
      const parts = harness();
      Object.assign(parts.document, {
        fiscalDocumentType: '1',
        fiscalNumber: '0004-00000012',
        customerTaxpayerKind: 'individual',
        customerFiscalProfile: { condicionIva: '1' },
      });
      Object.assign(parts.locked.submission, { countryCode: 'AR', documentType: '1', fiscalNumber: '0004-00000012' });
      parts.invoices.assignFiscalNumber.mockResolvedValue({
        assignment: { fiscalNumber: '0004-00000013', documentType: '6', expiresAt: null, sequence: 13, series: '0004' },
      });
      return parts;
    };

    it('is decided again by the market, not kept as the class the document had', async () => {
      const { service, invoices, rejections } = argentine();
      const saved = await service.reissue('inv-44', { reason: 'Es consumidor final', customerFiscalProfile: { condicionIva: '5' } } as never, 'org-1', 'u-1');
      expect(invoices.assignFiscalNumber).toHaveBeenCalledWith(expect.anything(), null, 'org-1', expect.anything());
      expect(saved).toMatchObject({ customerFiscalProfile: { condicionIva: '5' }, fiscalDocumentType: '6', fiscalNumber: '0004-00000013' });
      expect(rejections.release).toHaveBeenCalled();
    });

    it('keeps the type and the number when the answer is the same', async () => {
      const { service, invoices } = argentine();
      const saved = await service.reissue('inv-44', { reason: 'Reenvío', customerFiscalProfile: { condicionIva: ' 1 ' } } as never, 'org-1', 'u-1');
      expect(invoices.assignFiscalNumber).not.toHaveBeenCalled();
      expect(saved).toMatchObject({ fiscalDocumentType: '1', fiscalNumber: '0004-00000012', customerFiscalProfile: { condicionIva: '1' } });
    });

    it('is refused when AFIP would not accept it, and nothing changes', async () => {
      const { service, rejections } = argentine();
      for (const customerFiscalProfile of [{}, { condicionIva: '2' }, { condicionIva: '5', otro: 'x' }]) {
        await expect(service.reissue('inv-44', { reason: 'Corregido', customerFiscalProfile } as never, 'org-1', 'u-1')).rejects.toMatchObject({
          messageKey: 'customers.fiscal_profile_refused',
          params: expect.objectContaining({ authority: 'AFIP' }),
        });
      }
      expect(rejections.reissue).not.toHaveBeenCalled();
    });
  });
});
