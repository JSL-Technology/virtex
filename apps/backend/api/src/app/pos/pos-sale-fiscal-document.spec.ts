import { EntityManager } from 'typeorm';
import { PaymentMethod } from '../invoices/entities/invoice.entity';
import { DgiiRegimeAdapter } from '../einvoicing/regimes/do/dgii.adapter';
import { EcfXmlBuilderService } from '../einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfValidatorService } from '../einvoicing/regimes/do/ecf-validator.service';
import { DgiiSchemaValidatorService } from '../einvoicing/regimes/do/dgii-schema-validator.service';
import { PosSale, PosSaleStatus } from './entities/pos-sale.entity';
import { posSaleAsInvoice, settlementOf } from './pos-sale-fiscal-document';

/**
 * A till sale's e-CF (audit 2026-12-10, C-06), built by the real Dominican builder, rule validator
 * and the DGII's own XSD — the same adapter an invoice goes through, fed the sale itself.
 */
describe('a till sale as its e-CF', () => {
  const sale = (overrides: Partial<PosSale> = {}): PosSale =>
    ({
      id: '6f1c2a9e-0d4b-4c1e-9a77-3b2f5e8d1c00',
      organizationId: 'org-1',
      branchId: null,
      terminalId: 'T1',
      items: [
        { productId: 'p1', productName: 'Café molido 1 lb', price: 250, quantity: 2, taxRate: 0.18, lineSubtotal: 500, lineTax: 90 },
        { productId: 'p2', productName: 'Plátano', price: 15, quantity: 6, taxRate: 0, lineSubtotal: 90, lineTax: 0 },
        { productId: 'p3', productName: 'Delivery', price: 100, quantity: 1, taxRate: 0.18, lineSubtotal: 100, lineTax: 18, isService: true },
      ],
      subtotal: 690,
      tax: 108,
      total: 798,
      paymentMethod: null,
      customerName: null,
      payments: [
        { method: 'cash', amount: 500 },
        { method: 'card', amount: 300 },
      ],
      amountTendered: 800,
      changeDue: 2,
      status: PosSaleStatus.PAID,
      fiscalNumber: 'E320000000015',
      fiscalDocumentType: 'E32',
      fiscalSequence: 15,
      fiscalSeries: '',
      // 22:30 in Santo Domingo is 02:30 UTC the next day: the e-CF keeps the day of the sale.
      createdAt: new Date('2026-12-11T02:30:00Z'),
      ...overrides,
    }) as unknown as PosSale;

  it('settles each tender net of change, and dates the sale in the tenant’s zone', () => {
    expect(settlementOf(sale())).toEqual([
      { method: PaymentMethod.CASH, amount: 498 },
      { method: PaymentMethod.CREDIT_CARD, amount: 300 },
    ]);
    const invoice = posSaleAsInvoice(sale(), 'America/Santo_Domingo');
    expect(invoice.issueDate).toBe('2026-12-10');
    expect(invoice.lineItems.map((line) => [line.taxTreatment, line.isService])).toEqual([
      ['TAXED', false],
      ['EXEMPT', false],
      ['TAXED', true],
    ]);
  });

  it('builds an E32 that the DGII’s XSD accepts, with both forms of payment', async () => {
    const organization = {
      id: 'org-1',
      legalName: 'Colmado La Esquina SRL',
      taxId: '131190317',
      address: 'Calle Duarte 12',
      timezone: 'America/Santo_Domingo',
      country: 'DO',
      fiscalProfile: { tipoIngreso: '01' },
    };
    const manager = {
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
    } as unknown as EntityManager;
    const adapter = new DgiiRegimeAdapter(
      {} as never,
      {} as never,
      new EcfXmlBuilderService(),
      new EcfValidatorService(),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new DgiiSchemaValidatorService(),
    );

    const built = await adapter.build({
      invoice: posSaleAsInvoice(sale(), 'America/Santo_Domingo'),
      settlement: settlementOf(sale()),
      organizationId: 'org-1',
      manager,
      attempt: 1,
    });

    const xml = built.payload;
    expect(xml).toContain('<TipoeCF>32</TipoeCF>');
    expect(xml).toContain('<eNCF>E320000000015</eNCF>');
    expect(xml).toContain('<FechaEmision>10-12-2026</FechaEmision>');
    expect(xml).toMatch(/<FormaPago>1<\/FormaPago>\s*<MontoPago>498\.00<\/MontoPago>/);
    expect(xml).toMatch(/<FormaPago>3<\/FormaPago>\s*<MontoPago>300\.00<\/MontoPago>/);
    expect(xml).toContain('<MontoTotal>798.00</MontoTotal>');
  });
});
