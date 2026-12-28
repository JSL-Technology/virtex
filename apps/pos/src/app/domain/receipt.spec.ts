import type { PosSale, PosSaleReturn, ShiftReport } from '../core/pos-api.service';
import {
  PrintFormat,
  escapeHtml,
  fiscalDocumentLabel,
  receiptHtml,
  returnReceiptHtml,
  shiftReportHtml,
} from './receipt';

const f: PrintFormat = {
  t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
  money: (value) => `RD$${value.toFixed(2)}`,
  currency: 'DOP',
  dateTime: () => '20/10/2026 10:00',
  lang: 'es',
};

const sale = (over: Partial<PosSale> = {}): PosSale => ({
  id: 'abcdef12-0000-4000-8000-000000000000',
  terminalId: 'CAJA-1',
  shiftId: 's1',
  cashierId: 'u1',
  items: [
    {
      productId: 'p',
      productName: '<b>Café</b>',
      price: 100,
      quantity: 2,
      taxRate: 0.18,
      lineSubtotal: 200,
      lineTax: 36,
    },
  ],
  subtotal: 200,
  tax: 36,
  total: 236,
  paymentMethod: 'cash',
  customerName: 'Ana "La Jefa"',
  payments: [{ method: 'cash', amount: 300 }],
  amountTendered: 300,
  changeDue: 64,
  status: 'PAID',
  createdAt: '2026-10-20T14:00:00Z',
  ...over,
});

const header = {
  context: {
    organization: {
      legalName: 'Colmado & Hijos',
      taxId: '131-12345-6',
      country: 'DO',
    },
    currency: 'DOP',
    standardTaxRate: 0.18,
    taxRequiresConfiguration: false,
  },
  terminalId: 'CAJA-1',
  cashier: 'Dev User',
};

describe('receipt', () => {
  it('escapes every tenant-typed value', () => {
    expect(escapeHtml(`<script>"x"&'y'</script>`)).toBe(
      '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;',
    );
    const html = receiptHtml(sale(), header, f);
    expect(html).not.toContain('<b>Café</b>');
    expect(html).toContain('&lt;b&gt;Café&lt;/b&gt;');
    expect(html).toContain('Colmado &amp; Hijos');
    expect(html).toContain('Ana &quot;La Jefa&quot;');
  });

  it('prints totals, tenders, change and the short ticket number', () => {
    const html = receiptHtml(sale(), header, f);
    expect(html).toContain('RD$236.00');
    expect(html).toContain('RD$64.00');
    expect(html).toContain('ABCDEF12');
    expect(html).not.toContain('pos.ticket.voided');
  });

  it('stamps a voided sale with the void and its reason', () => {
    const html = receiptHtml(
      sale({ status: 'CANCELLED', voidReason: 'Cobro duplicado' }),
      header,
      f,
    );
    expect(html).toContain('pos.ticket.voided');
    expect(html).toContain('Cobro duplicado');
  });

  it('the Z report shows counted cash and the variance; the X report does not', () => {
    const report: ShiftReport = {
      shift: {
        id: 's1',
        terminalId: 'CAJA-1',
        userId: 'u1',
        status: 'CLOSED',
        openingBalance: 500,
        salesTotal: 236,
        salesCount: 1,
        expectedBalance: 736,
        closingBalance: 730,
        closingVariance: -6,
        openedAt: '2026-10-20T12:00:00Z',
        closedAt: '2026-10-20T20:00:00Z',
      },
      salesCount: 1,
      subtotal: 200,
      tax: 36,
      total: 236,
      byMethod: { cash: 236, card: 0, transfer: 0, other: 0 },
      itemsSold: 2,
      averageTicket: 236,
      voidedCount: 0,
      voidedTotal: 0,
      expectedCash: 736,
      topProducts: [],
    };
    const z = shiftReportHtml(report, header, f);
    expect(z).toContain('pos.report.z_title');
    expect(z).toContain('RD$-6.00');
    const x = shiftReportHtml(
      {
        ...report,
        shift: {
          ...report.shift,
          status: 'OPEN',
          closingBalance: null,
          closingVariance: null,
        },
      },
      header,
      f,
    );
    expect(x).toContain('pos.report.x_title');
    expect(x).not.toContain('pos.report.variance');
  });

  describe('the Dominican representación impresa (Informe Técnico e-CF §18.2)', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgo=';
    const stamped = (over: Partial<NonNullable<PosSale['fiscalStamp']>> = {}): Partial<PosSale> => ({
      fiscalNumber: 'E320000000123',
      fiscalDocumentType: 'E32',
      fiscalStamp: {
        documentType: 'E32',
        status: 'ACCEPTED',
        securityCode: 'Ab3dE9',
        signedAt: '20-10-2026 10:00:07',
        verificationUrl: 'https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RncEmisor=131123456',
        qrDataUri: PNG,
        contingencyLegend: null,
        ...over,
      },
    });

    it('titles an E32 as a Factura de Consumo Electrónica numbered by its e-NCF, with the RNC and address', () => {
      const html = receiptHtml(sale(stamped()), {
        ...header,
        context: { ...header.context, organization: { ...header.context.organization, address: 'Calle Segunda 1, Gascue' } },
      }, f);
      expect(html).toContain('pos.ticket.document_type.e32');
      expect(html).toContain('pos.ticket.encf:{&quot;number&quot;:&quot;E320000000123&quot;}');
      expect(html).toContain('pos.ticket.rnc:');
      expect(html).toContain('Calle Segunda 1, Gascue');
      expect(html).not.toContain('pos.ticket.fiscal_number');
    });

    it('draws at least 22 mm of code, the clear margin apart (Informe Técnico e-CF §18.2.3)', () => {
      const rules = /\.qr \{([^}]*)\}/.exec(receiptHtml(sale(stamped()), header, f))?.[1] ?? '';
      const mm = (property: string) => Number(new RegExp(`(?:^|[ ;])${property}: ([\\d.]+)mm`).exec(rules)?.[1]);
      const drawn = rules.includes('box-sizing: content-box') ? mm('width') : mm('width') - 2 * mm('padding');
      expect(drawn).toBeGreaterThanOrEqual(22);
      expect(mm('height')).toBe(mm('width'));
      expect(mm('padding')).toBeGreaterThanOrEqual(3);
    });

    it('prints the QR, the security code beneath it and the signing time as signed', () => {
      const html = receiptHtml(sale(stamped()), header, f);
      expect(html).toContain(`<img class="qr" alt="QR" src="${PNG}">`);
      expect(html.indexOf('class="qr"')).toBeLessThan(html.indexOf('pos.ticket.security_code'));
      expect(html).toContain('pos.ticket.security_code:{&quot;code&quot;:&quot;Ab3dE9&quot;}');
      expect(html).toContain('pos.ticket.signed_at:{&quot;signedAt&quot;:&quot;20-10-2026 10:00:07&quot;}');
      expect(html).not.toContain('class="legend"');
    });

    it('carries the contingency legend while the DGII has not received the document', () => {
      const legend = 'e-CF emitido en modalidad de Contingencia, el cual podrá ser consultado para su validez fiscal, a partir de las setenta y dos (72) horas.';
      const html = receiptHtml(sale(stamped({ status: 'CONTINGENCY', contingencyLegend: legend })), header, f);
      expect(html).toContain(`<div class="legend">${legend}</div>`);
    });

    it('says to reprint when the e-CF is not sealed yet, and prints no empty verification', () => {
      const html = receiptHtml(sale(stamped({ securityCode: null, signedAt: null, qrDataUri: null })), header, f);
      expect(html).toContain('pos.ticket.stamp_pending');
      expect(html).not.toContain('class="qr"');
      expect(html).not.toContain('pos.ticket.security_code');
    });

    it('embeds only an image the server drew, never a URL', () => {
      const html = receiptHtml(sale(stamped({ qrDataUri: 'https://evil.example/x.png' })), header, f);
      expect(html).not.toContain('<img');
      expect(html).toContain('pos.ticket.security_code');
    });

    it('numbers a pre-printed B02 by its NCF and prints no electronic verification', () => {
      const html = receiptHtml(sale({ fiscalNumber: 'B0200000045', fiscalDocumentType: 'B02', fiscalStamp: null }), header, f);
      expect(html).toContain('pos.ticket.document_type.b02');
      expect(html).toContain('pos.ticket.ncf:{&quot;number&quot;:&quot;B0200000045&quot;}');
      expect(html).not.toContain('pos.ticket.security_code');
    });

    it('a ticket with no comprobante says it is not one', () => {
      expect(receiptHtml(sale(), header, f)).toContain('pos.ticket.not_fiscal');
    });

    it('elsewhere, the number as before and the generic tax id', () => {
      const html = receiptHtml(
        sale({ fiscalNumber: '001-002-000000123', fiscalDocumentType: '01' }),
        { ...header, context: { ...header.context, organization: { ...header.context.organization, country: 'EC' } } },
        f,
      );
      expect(html).toContain('pos.ticket.fiscal_number');
      expect(html).toContain('pos.ticket.tax_id');
      expect(html).not.toContain('pos.ticket.document_type');
    });
  });

  describe('how a comprobante is named, on paper and on screen (audit 2026-11-07, INV-02)', () => {
    it('a Dominican type is titled and numbered by NCF or e-NCF', () => {
      expect(fiscalDocumentLabel({ fiscalNumber: 'B0200000001', fiscalDocumentType: 'B02' }, 'DO')).toEqual({
        titleKey: 'pos.ticket.document_type.b02',
        numberKey: 'pos.ticket.ncf',
        number: 'B0200000001',
      });
      expect(fiscalDocumentLabel({ fiscalNumber: 'E310000000003', fiscalDocumentType: 'E31' }, 'DO')).toEqual({
        titleKey: 'pos.ticket.document_type.e31',
        numberKey: 'pos.ticket.encf',
        number: 'E310000000003',
      });
    });

    it('takes the type from the stamp when the sale does not state it', () => {
      const label = fiscalDocumentLabel(
        {
          fiscalNumber: 'E340000000002',
          fiscalDocumentType: null,
          fiscalStamp: {
            documentType: 'E34',
            status: 'ACCEPTED',
            securityCode: 'Ab1Cd2',
            signedAt: null,
            verificationUrl: null,
            qrDataUri: null,
            contingencyLegend: null,
          },
        },
        'DO',
      );
      expect(label?.titleKey).toBe('pos.ticket.document_type.e34');
      expect(label?.numberKey).toBe('pos.ticket.encf');
    });

    it('elsewhere, or for a type the DGII prints under no title, the number alone', () => {
      const generic = { titleKey: null, numberKey: 'pos.ticket.fiscal_number', number: '001-002-000000123' };
      expect(fiscalDocumentLabel({ fiscalNumber: '001-002-000000123', fiscalDocumentType: '01' }, 'EC')).toEqual(generic);
      expect(fiscalDocumentLabel({ fiscalNumber: '001-002-000000123', fiscalDocumentType: 'B15' }, 'DO')).toEqual(generic);
      expect(fiscalDocumentLabel({ fiscalNumber: '001-002-000000123', fiscalDocumentType: 'B02' }, null)).toEqual(generic);
    });

    it('nothing to name without a comprobante', () => {
      expect(fiscalDocumentLabel({ fiscalNumber: null, fiscalDocumentType: 'B02' }, 'DO')).toBeNull();
      expect(fiscalDocumentLabel({}, 'DO')).toBeNull();
    });
  });

  describe('a buyer who asked for crédito fiscal', () => {
    it('prints the buyer’s RNC under their name on a Dominican E31', () => {
      const html = receiptHtml(
        sale({ customerName: 'Comprador SRL', customerTaxId: '101234563', fiscalNumber: 'E310000000001', fiscalDocumentType: 'E31' }),
        header,
        f,
      );
      expect(html).toContain('pos.ticket.document_type.e31');
      expect(html).toContain(escapeHtml('pos.ticket.buyer_rnc:{"taxId":"101234563"}'));
      expect(html.indexOf('Comprador SRL')).toBeLessThan(html.indexOf('pos.ticket.buyer_rnc'));
    });

    it('names it neutrally elsewhere, and prints nothing for a consumer', () => {
      const elsewhere = { ...header, context: { ...header.context, organization: { ...header.context.organization, country: 'CO' } } };
      expect(receiptHtml(sale({ customerTaxId: '900123456' }), elsewhere, f)).toContain(
        escapeHtml('pos.ticket.buyer_tax_id:{"taxId":"900123456"}'),
      );
      const consumer = receiptHtml(sale(), header, f);
      expect(consumer).not.toContain('pos.ticket.buyer_rnc');
      expect(consumer).not.toContain('pos.ticket.buyer_tax_id');
    });
  });

  describe('a return’s slip: the credit note (audit 2026-12-10, #18)', () => {
    const saleReturn = (over: Partial<PosSaleReturn> = {}): PosSaleReturn => ({
      id: 'r1',
      posSaleId: 'abcdef12-0000-4000-8000-000000000000',
      shiftId: 's2',
      terminalId: 'CAJA-1',
      items: [
        { lineIndex: 0, productId: 'p', productName: '<b>Café</b>', price: 100, quantity: 1, taxRate: 0.18, lineSubtotal: 100, lineTax: 18 },
      ],
      subtotal: 100,
      tax: 18,
      total: 118,
      refundMethod: 'cash',
      fullReturn: false,
      late: false,
      reason: 'Defectuoso <roto>',
      fiscalNumber: 'E340000000001',
      fiscalDocumentType: 'E34',
      fiscalStamp: {
        documentType: 'E34',
        status: 'ACCEPTED',
        securityCode: 'Zx9Qw1',
        signedAt: '05-11-2026 10:00:07',
        verificationUrl: 'https://ecf.dgii.gov.do/ecf/ConsultaTimbre?x',
        qrDataUri: 'data:image/png;base64,AAAA',
        contingencyLegend: null,
      },
      createdAt: '2026-11-05T14:00:00Z',
      ...over,
    });
    const original = sale({ fiscalNumber: 'E320000000123', fiscalDocumentType: 'E32' });

    it('titled «Nota de Crédito Electrónica», its e-NCF, the e-NCF it modifies, and its verification', () => {
      const html = returnReceiptHtml(saleReturn(), original, header, f);
      expect(html).toContain('pos.ticket.document_type.e34');
      expect(html).toContain(escapeHtml('pos.ticket.encf:{"number":"E340000000001"}'));
      expect(html).toContain(escapeHtml('pos.return.modifies:{"number":"E320000000123"}'));
      expect(html).toContain('<img class="qr"');
      expect(html).toContain('Zx9Qw1');
      expect(html).toContain('05-11-2026 10:00:07');
      expect(html).toContain('RD$118.00');
      expect(html).toContain('pos.return.customer_signature');
      expect(html).toContain('Defectuoso &lt;roto&gt;');
      expect(html).not.toContain('<b>Café</b>');
      expect(html).not.toContain('pos.return.late_note');
    });

    it('a late return says only the price went back; a paper B04 is an NCF without QR', () => {
      const late = returnReceiptHtml(
        saleReturn({ late: true, tax: 0, total: 100, fiscalNumber: 'B0400000001', fiscalDocumentType: 'B04', fiscalStamp: null }),
        sale({ fiscalNumber: 'B0200000201', fiscalDocumentType: 'B02' }),
        header,
        f,
      );
      expect(late).toContain('pos.return.late_note');
      expect(late).toContain('pos.ticket.document_type.b04');
      expect(late).toContain(escapeHtml('pos.ticket.ncf:{"number":"B0400000001"}'));
      expect(late).not.toContain('class="qr"');
    });

    it('a sale without a comprobante: a plain slip that names the ticket', () => {
      const html = returnReceiptHtml(saleReturn({ fiscalNumber: null, fiscalDocumentType: null, fiscalStamp: null }), sale(), header, f);
      expect(html).toContain('pos.return.slip_title');
      expect(html).toContain(escapeHtml('pos.return.of_ticket:{"number":"ABCDEF12"}'));
    });
  });

  it('the shift report lists the refunds and the cash they took from the drawer', () => {
    const report: ShiftReport = {
      shift: { id: 's1', terminalId: 'CAJA-1', userId: 'u1', status: 'OPEN', openingBalance: 500, salesTotal: 236, salesCount: 1, openedAt: '2026-10-20T12:00:00Z' },
      salesCount: 1,
      subtotal: 200,
      tax: 36,
      total: 236,
      byMethod: { cash: 236, card: 0, transfer: 0, other: 0 },
      itemsSold: 2,
      averageTicket: 236,
      voidedCount: 0,
      voidedTotal: 0,
      refundsCount: 1,
      refundsTotal: 118,
      cashRefunds: 118,
      expectedCash: 618,
      topProducts: [],
    };
    const html = shiftReportHtml(report, header, f);
    expect(html).toContain(escapeHtml('pos.report.refunds:{"count":1}'));
    expect(html).toContain('pos.report.cash_refunds');
    expect(html).toContain('RD$-118.00');
    expect(html).toContain('RD$618.00');
  });
  describe('discounts on paper (audit 2026-11-07, INV-04)', () => {
    // 2 × 150.00 with 30.00 off, and 1 × 50.00 with 5.00 off: 365.00 less 35.00 is 330.00.
    const discounted = sale({
      items: [
        { productId: 'p1', productName: 'Café', price: 150, quantity: 2, taxRate: 0.18, discountAmount: 30, lineSubtotal: 270, lineTax: 48.6 },
        { productId: 'p2', productName: 'Té', price: 50, quantity: 1, taxRate: 0.18, discountAmount: 5, lineSubtotal: 45, lineTax: 8.1 },
        { productId: 'p3', productName: 'Agua', price: 15, quantity: 1, taxRate: 0.18, lineSubtotal: 15, lineTax: 2.7 },
      ],
      subtotal: 330,
      discountTotal: 35,
      tax: 59.4,
      total: 389.4,
    });

    it('each line at its price, its discount beneath, and the discounts between subtotal and taxes', () => {
      const html = receiptHtml(discounted, header, f);
      const rows = html.slice(html.indexOf('Café'), html.indexOf('pos.taxes'));
      // The line before its discount, then the discount, so the paper adds up.
      expect(rows).toContain('RD$300.00');
      expect(rows).toContain('pos.discount.printed_line');
      expect(rows).toContain('RD$-30.00');
      expect(rows).toContain('RD$-5.00');
      // Subtotal before the discounts, the discounts, then taxes on what is left and the total.
      expect(rows).toContain('<td>pos.subtotal</td><td class="r">RD$365.00</td>');
      expect(rows).toContain('<td>pos.discount.total</td><td class="r">RD$-35.00</td>');
      expect(html).toContain('RD$389.40');
      // The line without a discount prints no discount row.
      expect((rows.match(/pos\.discount\.printed_line/g) ?? []).length).toBe(2);
    });

    it('a ticket without a discount prints exactly as before', () => {
      const html = receiptHtml(sale(), header, f);
      expect(html).not.toContain('pos.discount.');
      expect(html).toContain('<td>pos.subtotal</td><td class="r">RD$200.00</td>');
    });

    it('the return’s slip gives back the line less its share of the discount', () => {
      const html = returnReceiptHtml(
        {
          id: 'r1',
          posSaleId: discounted.id,
          shiftId: 's2',
          terminalId: 'CAJA-1',
          items: [
            { lineIndex: 0, productId: 'p1', productName: 'Café', price: 150, quantity: 1, taxRate: 0.18, discountAmount: 15, lineSubtotal: 135, lineTax: 24.3 },
          ],
          subtotal: 135,
          tax: 24.3,
          total: 159.3,
          refundMethod: 'cash',
          fullReturn: false,
          late: false,
          reason: 'Defectuoso',
          fiscalNumber: null,
          fiscalDocumentType: null,
          fiscalStamp: null,
          createdAt: '2026-11-05T14:00:00Z',
        },
        discounted,
        header,
        f,
      );
      expect(html).toContain('RD$150.00');
      expect(html).toContain('RD$-15.00');
      expect(html).toContain('<td>pos.discount.total</td><td class="r">RD$-15.00</td>');
      expect(html).toContain('RD$159.30');
    });

    it('the X and Z reports say how many sales were discounted and by how much', () => {
      const report: ShiftReport = {
        shift: { id: 's1', terminalId: 'CAJA-1', userId: 'u1', status: 'OPEN', openingBalance: 500, salesTotal: 389.4, salesCount: 1, openedAt: '2026-10-20T12:00:00Z' },
        salesCount: 1,
        subtotal: 330,
        tax: 59.4,
        total: 389.4,
        byMethod: { cash: 389.4, card: 0, transfer: 0, other: 0 },
        itemsSold: 4,
        averageTicket: 389.4,
        voidedCount: 0,
        voidedTotal: 0,
        discountsCount: 1,
        discountsTotal: 35,
        expectedCash: 889.4,
        topProducts: [],
      };
      const html = shiftReportHtml(report, header, f);
      expect(html).toContain(escapeHtml('pos.report.discounts:{"count":1}'));
      expect(html).toContain('RD$-35.00');
      expect(shiftReportHtml({ ...report, discountsCount: 0, discountsTotal: 0 }, header, f)).not.toContain('pos.report.discounts');
    });
  });
});
