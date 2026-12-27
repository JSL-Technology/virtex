import { EntityManager } from 'typeorm';
import { Invoice, InvoiceType, PaymentMethod } from '../../../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../../../invoices/entities/invoice-line-item.entity';
import { buyerContact, DgiiRegimeAdapter } from './dgii.adapter';
import { EcfXmlBuilderService } from './ecf-xml-builder.service';
import { EcfValidatorService } from './ecf-validator.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';

/**
 * Who the comprobante names, built by the real builder and checked against the DGII's own XSD
 * (audit 2026-12-13, I-04 and I-05): the buyer's e-mail and contact, which were never sent, and
 * the issuer's registered activity, which was the product's own industry category.
 */
describe('the parties an e-CF names', () => {
  const organizationWith = (overrides: Record<string, unknown> = {}) => ({
    id: 'org-1',
    legalName: 'ACME SRL',
    taxId: '131190316',
    address: 'Av. 27 de Febrero 100',
    timezone: 'America/Santo_Domingo',
    country: 'DO',
    industry: 'retail',
    fiscalProfile: { tipoIngreso: '01', actividadEconomica: 'Venta al por menor de equipos informáticos' },
    ...overrides,
  });

  const managerFor = (organization: object) =>
    ({
      findOne: jest.fn(async (entity: unknown) => {
        const name = typeof entity === 'function' ? entity.name : String(entity);
        if (name === 'Organization') return organization;
        if (name === 'OrganizationSettings') return { baseCurrency: 'DOP' };
        return null;
      }),
      query: jest.fn(async () => [
        { rate: '18.00', in_force: true },
        { rate: '16.00', in_force: true },
        { rate: '0.00', in_force: true },
      ]),
    }) as unknown as EntityManager;

  const adapter = new DgiiRegimeAdapter(
    {} as never,
    {} as never,
    new EcfXmlBuilderService(),
    new EcfValidatorService(),
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new DgiiSchemaValidatorService(),
  );

  const invoiceFor = (customer: Record<string, unknown> | undefined): Invoice => {
    const invoice = new Invoice();
    Object.assign(invoice, {
      id: 'inv-1',
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      consideration: 'ONEROUS',
      invoiceNumber: 'FAC-1',
      fiscalNumber: 'E310000000001',
      fiscalDocumentType: 'E31',
      fiscalNumberExpiresAt: '2027-12-31',
      fiscalAttributes: { tipoIngreso: '01' },
      customerName: 'Cliente SRL',
      customerTaxId: '101234563',
      customerTaxIdType: 'RNC',
      customerTaxIdCountry: 'DO',
      customer,
      issueDate: '2026-12-13',
      dueDate: '2026-12-13',
      paymentMethod: PaymentMethod.CASH,
      currencyCode: 'DOP',
      exchangeRate: 1,
      tax: 180,
      total: 1180,
      serviceCharge: 0,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
    });
    const line = new InvoiceLineItem();
    Object.assign(line, {
      sortOrder: 0, description: 'Laptop', isService: false, quantity: 1, price: 1000,
      discountAmount: 0, documentDiscountAmount: 0, taxableBase: 1000, taxRate: 0.18,
      taxTreatment: TaxTreatment.TAXED, taxAmount: 180, exciseAmount: 0,
    });
    invoice.lineItems = [line];
    return invoice;
  };

  const build = async (organization: object, customer?: Record<string, unknown>) =>
    (await adapter.build({ invoice: invoiceFor(customer), organizationId: 'org-1', manager: managerFor(organization), attempt: 1 }))
      .payload;

  it('names the buyer’s e-mail and whom to reach there', async () => {
    const xml = await build(organizationWith(), {
      email: ' compras@cliente.do ', contactPerson: 'Ana Pérez', phone: '809-555-1234',
    });
    expect(xml).toContain('<ContactoComprador>Ana Pérez / 809-555-1234</ContactoComprador>');
    expect(xml).toContain('<CorreoComprador>compras@cliente.do</CorreoComprador>');
  });

  it('sends neither when the customer has none, and still builds without a customer row', async () => {
    const xml = await build(organizationWith());
    expect(xml).not.toContain('<ContactoComprador>');
    expect(xml).not.toContain('<CorreoComprador>');
  });

  it('declares the activity registered in the RNC, never the product’s industry category', async () => {
    expect(await build(organizationWith())).toContain(
      '<ActividadEconomica>Venta al por menor de equipos informáticos</ActividadEconomica>',
    );
    const withoutActivity = await build(organizationWith({ fiscalProfile: { tipoIngreso: '01' } }));
    expect(withoutActivity).not.toContain('<ActividadEconomica>');
    expect(withoutActivity).not.toContain('retail');
  });

  it('the contact is whichever of name and phone the customer has', () => {
    expect(buyerContact('Ana', null)).toBe('Ana');
    expect(buyerContact('  ', '809-555-1234')).toBe('809-555-1234');
    expect(buyerContact(undefined, '')).toBeUndefined();
  });
});
