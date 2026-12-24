import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FiscalSubmissionStatus } from '../../einvoicing/entities/fiscal-submission.entity';
import { PUBLIC_FISCAL_STATUSES, publicFiscalStatus } from '../../einvoicing/contracts/fiscal-standing.contract';
import { Invoice, InvoiceStatus, InvoiceType } from '../entities/invoice.entity';
import { CreatePublicInvoice, PUBLIC_INVOICE_STATUSES, fromPublicInvoice, internalStatusesOf, toPublicInvoice } from './public-invoice.dto';

const invoice = {
  id: 'i1',
  type: InvoiceType.INVOICE,
  status: InvoiceStatus.PENDING,
  invoiceNumber: 'INV-1',
  customerId: 'c1',
  customerName: 'Colmado La Esquina',
  issueDate: '2027-01-15',
  dueDate: '2027-02-14',
  currencyCode: 'DOP',
  subtotal: '1000.00',
  discountTotal: '0.00',
  tax: '180.00',
  excise: '0.00',
  serviceCharge: '0.00',
  total: '1180.00',
  balance: '1180.00',
  createdAt: new Date('2027-01-15T14:00:00Z'),
  updatedAt: new Date('2027-01-15T14:00:00Z'),
  lineItems: [{ description: 'Consultoría', quantity: '1.500000', price: '1000.00', discountRate: '0', taxableBase: '1000.00', taxTreatment: 'TAXED', taxRate: '0.18', taxAmount: '180.00', isService: true, unitCost: '400.00' }],
} as unknown as Invoice;

/** What the public API says of an invoice, and what it understands of one it is sent (R-16). */
describe('the public invoice', () => {
  it('states every status kept inside in a published word, and filters by it back', () => {
    for (const status of Object.values(InvoiceStatus)) expect(PUBLIC_INVOICE_STATUSES).toContain(toPublicInvoice({ ...invoice, status } as Invoice, undefined).status);
    const back = PUBLIC_INVOICE_STATUSES.flatMap(internalStatusesOf);
    expect([...back].sort()).toEqual(Object.values(InvoiceStatus).sort());
  });

  it('states every standing with the authority in a published word', () => {
    for (const status of Object.values(FiscalSubmissionStatus)) expect(PUBLIC_FISCAL_STATUSES).toContain(publicFiscalStatus(status));
    // Whatever needs a person is one word: an integration cannot act on the difference.
    for (const status of [FiscalSubmissionStatus.ERROR, FiscalSubmissionStatus.UNKNOWN, FiscalSubmissionStatus.NOT_CONFIGURED]) expect(publicFiscalStatus(status)).toBe('NEEDS_ATTENTION');
  });

  it('gives amounts as numbers, absences as null, and nothing of what the goods cost', () => {
    const shown = toPublicInvoice(invoice, undefined);
    expect(shown).toMatchObject({ total: 1180, tax: 180, fiscalNumber: null, fiscal: null, externalReference: null, originalInvoiceId: null, notes: null });
    expect(shown.lines).toEqual([expect.objectContaining({ quantity: 1.5, unitPrice: 1000, productId: null, unitOfMeasure: null })]);
    expect(JSON.stringify(shown)).not.toMatch(/cost/i);
    expect(JSON.stringify(shown)).not.toContain('undefined');
  });

  it('drafts unless told to issue, the opposite of the screens’ service', () => {
    const body = { customerId: 'c1', issueDate: '2027-01-15', dueDate: '2027-01-15', lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] } as CreatePublicInvoice;
    expect(fromPublicInvoice(body)).toMatchObject({ issue: false, lineItems: body.lines });
    expect(fromPublicInvoice({ ...body, issue: true, currency: 'USD' })).toMatchObject({ issue: true, currencyCode: 'USD' });
    expect(fromPublicInvoice(body)).not.toHaveProperty('currencyCode');
  });

  it.each([
    ['no lines', { lines: [] }, 'lines'],
    ['a quantity of nothing', { lines: [{ description: 'x', quantity: 0, unitPrice: 1 }] }, 'lines'],
    ['a negative price', { lines: [{ description: 'x', quantity: 1, unitPrice: -1 }] }, 'lines'],
    ['a customer that is no identifier', { customerId: 'yo' }, 'customerId'],
    ['a day the calendar does not have', { issueDate: '2027-02-30' }, 'issueDate'],
    ['a reference longer than the column', { externalReference: 'x'.repeat(65) }, 'externalReference'],
  ])('refuses %s before anything runs', async (_what, over, property) => {
    const body = plainToInstance(CreatePublicInvoice, {
      customerId: '3f2b8c1e-9d5a-4c77-8a10-2b6f0c9d1e11',
      issueDate: '2027-01-15',
      dueDate: '2027-01-15',
      lines: [{ description: 'x', quantity: 1, unitPrice: 1 }],
      ...over,
    });
    expect((await validate(body, { whitelist: true })).map((error) => error.property)).toEqual([property]);
  });
});
