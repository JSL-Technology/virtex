import { EntityManager } from 'typeorm';
import { PaymentMethod } from '../invoices/entities/invoice.entity';
import { DgiiRegimeAdapter } from '../einvoicing/regimes/do/dgii.adapter';
import { EcfXmlBuilderService } from '../einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfValidatorService } from '../einvoicing/regimes/do/ecf-validator.service';
import { DgiiSchemaValidatorService } from '../einvoicing/regimes/do/dgii-schema-validator.service';
import { PosSale, PosSaleStatus } from './entities/pos-sale.entity';
import { posReturnAsInvoice, posSaleAsInvoice, settlementOf } from './pos-sale-fiscal-document';
import type { PosSaleReturn } from './entities/pos-sale-return.entity';

/**
 * A till sale's e-CF (audit 2026-12-10, C-06), built by the real Dominican builder, rule validator
 * and the DGII's own XSD — the same adapter an invoice goes through, fed the sale itself.
 */
describe('a till sale as its e-CF', () => {
  const sale = (overrides: Partial<PosSale> = {}): PosSale =>
    ({
      id: '6f1c2a9e-0d4b-4c1e-9a77-3b2f5e8d1c00',
      organizationId: 'org-1',
      // What the receipt declared when it was rung (F-06).
      fiscalAttributes: { tipoIngreso: '01' },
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
    // A till sale is always paid for (F-07).
    expect(invoice.consideration).toBe('ONEROUS');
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
      taxId: '131190316',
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

  // Audit 2026-11-07, INV-04: a discount granted at the till travels as the line's discount, so the
  // item's amount and the ITBIS the DGII recomputes from it are what the ticket charged.
  it('carries a line discount as DescuentoMonto, and the XSD accepts it', async () => {
    const organization = {
      id: 'org-1',
      legalName: 'Colmado La Esquina SRL',
      taxId: '131190316',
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
      {} as never,
      new DgiiSchemaValidatorService(),
    );
    // Two bags of coffee at 250.00 with 50.00 off: 450.00 taxed, 81.00 of ITBIS.
    const discounted = sale({
      items: [
        { productId: 'p1', productName: 'Café molido 1 lb', price: 250, quantity: 2, taxRate: 0.18, discountAmount: 50, lineSubtotal: 450, lineTax: 81 },
        { productId: 'p2', productName: 'Plátano', price: 15, quantity: 6, taxRate: 0, lineSubtotal: 90, lineTax: 0 },
      ],
      subtotal: 540,
      discountTotal: 50,
      tax: 81,
      total: 621,
      payments: [{ method: 'cash', amount: 621 }],
      amountTendered: 621,
      changeDue: 0,
    } as Partial<PosSale>);

    const invoice = posSaleAsInvoice(discounted, 'America/Santo_Domingo');
    expect(invoice.lineItems.map((line) => line.discountAmount)).toEqual([50, 0]);

    const built = await adapter.build({ invoice, settlement: settlementOf(discounted), organizationId: 'org-1', manager, attempt: 1 });
    const xml = built.payload;
    expect(xml).toContain('<DescuentoMonto>50.00</DescuentoMonto>');
    expect(xml).toMatch(/<TipoSubDescuento>\$<\/TipoSubDescuento>\s*<MontoSubDescuento>50\.00<\/MontoSubDescuento>/);
    expect(xml).toContain('<MontoItem>450.00</MontoItem>');
    expect(xml).toContain('<MontoGravadoTotal>450.00</MontoGravadoTotal>');
    expect(xml).toContain('<TotalITBIS>81.00</TotalITBIS>');
    expect(xml).toContain('<MontoTotal>621.00</MontoTotal>');
  });

  /**
   * QA-06 (QA 19-dic-2026): the till's E310000000003, to Comercial Alfa SRL, was refused on every
   * attempt — «the range has no expiry date» — although its range had one: the sale never stored
   * the expiry its number was drawn with, so the e-CF went without `FechaVencimientoSecuencia`.
   */
  it('builds the E31 a taxpayer asks for at the till, declaring when its number expires', async () => {
    const organization = {
      id: 'org-1', legalName: 'Colmado La Esquina SRL', taxId: '131190316', address: 'Calle Duarte 12',
      timezone: 'America/Santo_Domingo', country: 'DO', fiscalProfile: { tipoIngreso: '01' },
    };
    const manager = {
      findOne: jest.fn(async (entity: unknown) => {
        const name = typeof entity === 'function' ? entity.name : String(entity);
        if (name === 'Organization') return organization;
        if (name === 'OrganizationSettings') return { baseCurrency: 'DOP' };
        return null;
      }),
      query: jest.fn(async () => [{ rate: '18.00', in_force: true }, { rate: '16.00', in_force: true }, { rate: '0.00', in_force: true }]),
    } as unknown as EntityManager;
    const adapter = new DgiiRegimeAdapter(
      {} as never, {} as never, new EcfXmlBuilderService(), new EcfValidatorService(),
      {} as never, {} as never, {} as never, {} as never, {} as never, new DgiiSchemaValidatorService(),
    );
    const taxpayerSale = sale({
      fiscalNumber: 'E310000000003',
      fiscalDocumentType: 'E31',
      fiscalSequence: 3,
      customerName: 'Comercial Alfa SRL',
      customerTaxId: '101010632',
      fiscalNumberExpiresAt: '2027-12-31',
    } as Partial<PosSale>);

    const built = await adapter.build({
      invoice: posSaleAsInvoice(taxpayerSale, 'America/Santo_Domingo'),
      settlement: settlementOf(taxpayerSale),
      organizationId: 'org-1',
      manager,
      attempt: 1,
    });

    expect(built.payload).toContain('<TipoeCF>31</TipoeCF>');
    expect(built.payload).toContain('<FechaVencimientoSecuencia>31-12-2027</FechaVencimientoSecuencia>');
    expect(built.payload).toContain('<RNCComprador>101010632</RNCComprador>');
  });

  describe('a till return as its credit note (E34)', () => {
    const organization = {
      id: 'org-1',
      legalName: 'Colmado La Esquina SRL',
      taxId: '131190316',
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
    const adapter = () =>
      new DgiiRegimeAdapter(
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
    const saleReturn = (overrides: Partial<PosSaleReturn> = {}): PosSaleReturn =>
      ({
        id: '0b7e9a51-6f2d-4e8a-a1c3-5d9f2b4e7a10',
        organizationId: 'org-1',
        // A note declares what its sale declared (F-06).
        fiscalAttributes: { tipoIngreso: '01' },
        posSaleId: sale().id,
        branchId: null,
        terminalId: 'T1',
        items: [
          { lineIndex: 0, productId: 'p1', productName: 'Café molido 1 lb', price: 250, quantity: 1, taxRate: 0.18, lineSubtotal: 250, lineTax: 45 },
        ],
        subtotal: 250,
        tax: 45,
        total: 295,
        refundMethod: 'cash',
        fullReturn: false,
        late: false,
        reason: 'Producto defectuoso',
        fiscalNumber: 'E340000000003',
        fiscalDocumentType: 'E34',
        fiscalSequence: 3,
        fiscalSeries: '',
        createdAt: new Date('2026-12-15T15:00:00Z'),
        ...overrides,
      }) as unknown as PosSaleReturn;
    const modifies = { fiscalNumber: 'E320000000015', issuedOn: '2026-12-10', total: 1120.99, referenceCode: '3', reason: 'Producto defectuoso' };

    it('cites the E32 it credits, refunds its ITBIS within thirty days, and the XSD accepts it', async () => {
      const built = await adapter().build({
        invoice: posReturnAsInvoice(saleReturn(), sale(), 'America/Santo_Domingo'),
        modifies,
        organizationId: 'org-1',
        manager,
        attempt: 1,
      });
      const xml = built.payload;
      expect(xml).toContain('<TipoeCF>34</TipoeCF>');
      expect(xml).toContain('<eNCF>E340000000003</eNCF>');
      expect(xml).toContain('<IndicadorNotaCredito>0</IndicadorNotaCredito>');
      expect(xml).toContain('<NCFModificado>E320000000015</NCFModificado>');
      expect(xml).toContain('<FechaNCFModificado>10-12-2026</FechaNCFModificado>');
      expect(xml).toContain('<CodigoModificacion>3</CodigoModificacion>');
      expect(xml).toContain('<RazonModificacion>Producto defectuoso</RazonModificacion>');
      expect(xml).toContain('<TotalITBIS>45.00</TotalITBIS>');
      expect(xml).toContain('<MontoTotal>295.00</MontoTotal>');
      // The consumer stays anonymous: a note of a consumo needs no buyer's RNC.
      expect(xml).not.toContain('<RNCComprador>');
    });

    it('a late return refunds the price only: no ITBIS, and IndicadorNotaCredito 1', async () => {
      const built = await adapter().build({
        invoice: posReturnAsInvoice(
          saleReturn({
            late: true,
            tax: 0,
            total: 250,
            items: [
              { lineIndex: 0, productId: 'p1', productName: 'Café molido 1 lb', price: 250, quantity: 1, taxRate: 0.18, lineSubtotal: 250, lineTax: 0 },
            ],
            createdAt: new Date('2027-01-20T15:00:00Z'),
          }),
          sale(),
          'America/Santo_Domingo',
        ),
        modifies,
        organizationId: 'org-1',
        manager,
        attempt: 1,
      });
      const xml = built.payload;
      expect(xml).toContain('<IndicadorNotaCredito>1</IndicadorNotaCredito>');
      expect(xml).not.toContain('<TotalITBIS>');
      expect(xml).toContain('<MontoTotal>250.00</MontoTotal>');
    });

    it('a return of discounted units credits what was paid for them, with their part of the discount (INV-04)', async () => {
      const built = await adapter().build({
        invoice: posReturnAsInvoice(
          saleReturn({
            items: [
              {
                lineIndex: 0, productId: 'p1', productName: 'Café molido 1 lb', price: 250, quantity: 1, taxRate: 0.18,
                discountAmount: 25, lineSubtotal: 225, lineTax: 40.5,
              },
            ],
            subtotal: 225,
            tax: 40.5,
            total: 265.5,
          }),
          sale(),
          'America/Santo_Domingo',
        ),
        modifies,
        organizationId: 'org-1',
        manager,
        attempt: 1,
      });
      const xml = built.payload;
      expect(xml).toContain('<DescuentoMonto>25.00</DescuentoMonto>');
      expect(xml).toContain('<MontoItem>225.00</MontoItem>');
      expect(xml).toContain('<TotalITBIS>40.50</TotalITBIS>');
      expect(xml).toContain('<MontoTotal>265.50</MontoTotal>');
    });

    it('a whole return annuls the E32 (CodigoModificacion 1)', async () => {
      const built = await adapter().build({
        invoice: posReturnAsInvoice(saleReturn({ fullReturn: true }), sale(), 'America/Santo_Domingo'),
        modifies: { ...modifies, referenceCode: '1' },
        organizationId: 'org-1',
        manager,
        attempt: 1,
      });
      expect(built.payload).toContain('<CodigoModificacion>1</CodigoModificacion>');
    });
  });
});
