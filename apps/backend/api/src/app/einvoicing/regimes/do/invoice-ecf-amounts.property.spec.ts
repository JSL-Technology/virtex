import { EntityManager } from 'typeorm';
import { Invoice, InvoiceType, PaymentMethod } from '../../../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../../../invoices/entities/invoice-line-item.entity';
import { computeDocument } from '../../../taxes/contracts/tax-engine';
import { DgiiRegimeAdapter } from './dgii.adapter';
import { EcfXmlBuilderService } from './ecf-xml-builder.service';
import { EcfValidatorService } from './ecf-validator.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';

/**
 * One sale, one set of amounts (audit 2026-12-13, I-01).
 *
 * The invoice engine rounds the ITBIS of each line and totals the rounded lines; the comprobante
 * used to recompute it per rate bucket from the summed bases. The two agreed on most small
 * baskets and drifted by cents on the rest: 25.9 % of the 1–5 line baskets the audit drew, 70.6 %
 * of the 21–60 line ones. The printed invoice, the ledger and the 607 then carried one total and
 * the e-CF and its QR another.
 *
 * Here the invoice is computed by the real engine, presented to the real adapter, and built by the
 * real builder, over baskets drawn from a fixed seed. The adapter itself refuses a comprobante that
 * does not declare the sale (`assertDeclaresTheSale`), so a basket that builds is a basket that
 * agrees; the expectations below say so again, number by number, so a failure names the amounts.
 */
describe('the e-CF declares exactly what the invoice engine recorded', () => {
  const organization = {
    id: 'org-1',
    legalName: 'ACME SRL',
    taxId: '131190316',
    address: 'Av. 27 de Febrero 100',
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
  const builder = new EcfXmlBuilderService();
  const adapter = new DgiiRegimeAdapter(
    {} as never,
    {} as never,
    builder,
    new EcfValidatorService(),
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new DgiiSchemaValidatorService(),
  );

  /** A deterministic generator: a failure reproduces on every run and on every machine. */
  const generator = (seed: number) => {
    let state = seed;
    return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  };

  interface Basket {
    currencyCode: 'DOP' | 'USD';
    exchangeRate: number;
    documentDiscountRate: number;
    serviceChargeRate: number;
    lines: Array<{
      quantity: number;
      unitPrice: number;
      discountRate: number;
      taxTreatment: TaxTreatment;
      taxRate: number;
      isService: boolean;
    }>;
  }

  const draw = (random: () => number, minLines: number, maxLines: number): Basket => {
    const count = minLines + Math.floor(random() * (maxLines - minLines + 1));
    const foreign = random() < 0.25;
    return {
      currencyCode: foreign ? 'USD' : 'DOP',
      exchangeRate: foreign ? Math.round((56 + random() * 6) * 10000) / 10000 : 1,
      documentDiscountRate: random() < 0.3 ? Math.round(random() * 15) / 100 : 0,
      serviceChargeRate: random() < 0.2 ? 0.1 : 0,
      lines: Array.from({ length: count }, () => {
        const pick = random();
        const taxTreatment = pick < 0.1 ? TaxTreatment.EXEMPT : TaxTreatment.TAXED;
        return {
          quantity: 1 + Math.floor(random() * 12),
          unitPrice: Math.round((0.5 + random() * (foreign ? 90 : 4900)) * 100) / 100,
          discountRate: random() < 0.25 ? Math.round(random() * 30) / 100 : 0,
          taxTreatment,
          taxRate: taxTreatment === TaxTreatment.EXEMPT ? 0 : pick < 0.85 ? 0.18 : 0.16,
          isService: random() < 0.3,
        };
      }),
    };
  };

  /** The invoice as `InvoicesService` saves it: every amount is the engine's. */
  const invoiceOf = (basket: Basket, sequence: number): Invoice => {
    const doc = computeDocument({
      countryCode: 'DO',
      currencyCode: basket.currencyCode,
      statutoryTaxRates: [0.18, 0.16, 0],
      lines: basket.lines,
      documentDiscountRate: basket.documentDiscountRate,
      serviceChargeRate: basket.serviceChargeRate,
    });
    const invoice = new Invoice();
    Object.assign(invoice, {
      id: `inv-${sequence}`,
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      consideration: 'ONEROUS',
      invoiceNumber: `FAC-${sequence}`,
      fiscalNumber: `E31${String(sequence).padStart(10, '0')}`,
      fiscalDocumentType: 'E31',
      fiscalNumberExpiresAt: '2027-12-31',
      fiscalAttributes: { tipoIngreso: '01' },
      customerName: 'Cliente SRL',
      customerTaxId: '101234563',
      customerTaxIdType: 'RNC',
      customerTaxIdCountry: 'DO',
      issueDate: '2026-12-13',
      dueDate: '2026-12-13',
      paymentMethod: PaymentMethod.CASH,
      currencyCode: basket.currencyCode,
      exchangeRate: basket.exchangeRate,
      subtotal: doc.subtotal,
      discountTotal: doc.discountTotal,
      tax: doc.tax,
      serviceCharge: doc.serviceCharge,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
      total: doc.total,
    });
    invoice.lineItems = doc.lines.map((computed, index) => {
      const source = basket.lines[index];
      const line = new InvoiceLineItem();
      Object.assign(line, {
        sortOrder: index,
        description: `Artículo ${index + 1}`,
        isService: source.isService,
        quantity: source.quantity,
        price: source.unitPrice,
        discountAmount: computed.discountAmount,
        documentDiscountAmount: computed.documentDiscountAmount,
        taxableBase: computed.taxableBase,
        taxRate: computed.taxRate,
        taxTreatment: computed.taxTreatment,
        taxAmount: computed.taxAmount,
        exciseAmount: 0,
      });
      return line;
    });
    return invoice;
  };

  const tag = (xml: string, name: string): number | null => {
    const match = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`));
    return match ? Number(match[1]) : null;
  };

  it.each([
    ['1–5 lines', 1, 5, 2026],
    ['6–20 lines', 6, 20, 1213],
    ['21–60 lines', 21, 60, 3223],
  ])('%s: total and ITBIS are the invoice’s, in its currency and in pesos', async (_label, minLines, maxLines, seed) => {
    const random = generator(seed);
    for (let sequence = 1; sequence <= 100; sequence++) {
      const invoice = invoiceOf(draw(random, minLines, maxLines), sequence);
      const built = await adapter.build({ invoice, organizationId: 'org-1', manager, attempt: 1 });
      const xml = built.payload;

      if (invoice.currencyCode === 'DOP') {
        expect({ sequence, total: tag(xml, 'MontoTotal'), itbis: tag(xml, 'TotalITBIS') ?? 0 }).toEqual({
          sequence,
          total: invoice.total,
          itbis: invoice.tax,
        });
      } else {
        expect({ sequence, total: tag(xml, 'MontoTotalOtraMoneda'), itbis: tag(xml, 'TotalITBISOtraMoneda') ?? 0 }).toEqual({
          sequence,
          total: invoice.total,
          itbis: invoice.tax,
        });
      }
    }
    // Every basket goes through the DGII's own XSD as well: a few seconds per hundred.
  }, 120_000);

  it('the audit’s own basket: forty lines of RD$12.25 at 18 % declare 578.40, not 578.20', async () => {
    const invoice = invoiceOf(
      {
        currencyCode: 'DOP',
        exchangeRate: 1,
        documentDiscountRate: 0,
        serviceChargeRate: 0,
        lines: Array.from({ length: 40 }, () => ({
          quantity: 1,
          unitPrice: 12.25,
          discountRate: 0,
          taxTreatment: TaxTreatment.TAXED,
          taxRate: 0.18,
          isService: false,
        })),
      },
      1,
    );
    expect(invoice.tax).toBe(88.4);
    const xml = (await adapter.build({ invoice, organizationId: 'org-1', manager, attempt: 1 })).payload;
    expect(xml).toContain('<TotalITBIS>88.40</TotalITBIS>');
    expect(xml).toContain('<MontoTotal>578.40</MontoTotal>');
  });

  it('a line whose recorded ITBIS is not its own is refused before anything is signed', async () => {
    const invoice = invoiceOf(
      {
        currencyCode: 'DOP',
        exchangeRate: 1,
        documentDiscountRate: 0,
        serviceChargeRate: 0,
        lines: [{ quantity: 1, unitPrice: 1000, discountRate: 0, taxTreatment: TaxTreatment.TAXED, taxRate: 0.18, isService: false }],
      },
      1,
    );
    invoice.lineItems[0].taxAmount = 179.5;
    await expect(adapter.build({ invoice, organizationId: 'org-1', manager, attempt: 1 })).rejects.toMatchObject({
      issues: [expect.objectContaining({ messageKey: 'einvoicing.do.line_itbis_does_not_follow_from_line' })],
    });
  });
});
