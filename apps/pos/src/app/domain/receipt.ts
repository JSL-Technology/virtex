import { multiplyAmount } from '@virtex/shared/money';
import { terminalDisplayName, TENDER_METHODS } from '@virtex/shared/types';
import {
  escapeHtml,
  printDocumentHtml,
  type PrintBlock,
  type PrintDocument,
  type PrintRow,
} from '../devices/print-document';
import type {
  FiscalStamp,
  PosContext,
  PosSale,
  PosSaleReturn,
  ShiftReport,
} from '../core/pos-api.service';
import { sumInCurrency } from '@virtex/shared/money';

/** What the documents need to put words and amounts on paper, in the tenant's language and locale. */
export interface PrintFormat {
  t(key: string, params?: Record<string, unknown>): string;
  money(value: number): string;
  /** The one `money` writes in, whose decimals the amounts have. */
  currency: string | null;
  dateTime(value: string | Date): string;
  lang: string;
}

export interface ReceiptHeader {
  context: PosContext | null;
  terminalId: string;
  cashier: string;
  branch?: string | null;
}

export { escapeHtml };

function headerBlocks(header: ReceiptHeader, f: PrintFormat): PrintBlock[] {
  const org = header.context?.organization;
  const dominican = org?.country === 'DO';
  const commercial = org?.commercialName && org.commercialName !== org.legalName ? org.commercialName : null;
  const blocks: PrintBlock[] = [
    // The name the public knows the business by heads the ticket, its legal name below it (the
    // DGII's representación impresa, *Informe Técnico e-CF* §18.2.1).
    { kind: 'title', text: commercial || org?.legalName || f.t('apps.pos') },
  ];
  if (commercial && org?.legalName) blocks.push({ kind: 'text', align: 'center', text: org.legalName });
  if (header.branch) blocks.push({ kind: 'text', align: 'center', text: header.branch });
  if (org?.taxId) {
    blocks.push({ kind: 'text', align: 'center', text: f.t(dominican ? 'pos.ticket.rnc' : 'pos.ticket.tax_id', { taxId: org.taxId }) });
  }
  if (org?.address) blocks.push({ kind: 'text', align: 'center', text: org.address });
  return blocks;
}

/**
 * The buyer's tax ID, on a taxpayer document: the Dominican crédito fiscal prints «RNC Comprador»
 * (*Informe Técnico e-CF* §18), and a note on it names the same buyer.
 */
function buyerTaxIdBlocks(sale: PosSale, header: ReceiptHeader, f: PrintFormat): PrintBlock[] {
  if (!sale.customerTaxId) return [];
  const dominican = header.context?.organization?.country === 'DO';
  return [{ kind: 'text', text: f.t(dominican ? 'pos.ticket.buyer_rnc' : 'pos.ticket.buyer_tax_id', { taxId: sale.customerTaxId }) }];
}

/** The Dominican document types a till can hand out, by the name the DGII prints them under. */
const DO_DOCUMENT_TITLES = new Set(['B01', 'B02', 'B04', 'E31', 'E32', 'E34']);

/** How a comprobante is named, on paper and on the till's screen alike. */
export interface FiscalDocumentLabel {
  /** Its title where the market names its types («Factura de Consumo»): an i18n key; null elsewhere. */
  titleKey: string | null;
  /** The number line («NCF: B0200000001», «N.º fiscal: …»): an i18n key that takes `{{number}}`. */
  numberKey: string;
  number: string;
}

/**
 * How a sale's or a return's comprobante is named. A Dominican one is titled by its type
 * («Factura de Consumo Electrónica») and numbered as «e-NCF» or «NCF»; elsewhere, by its number
 * alone. Null when the document carries no comprobante.
 */
export function fiscalDocumentLabel(
  issued: Pick<PosSale, 'fiscalNumber' | 'fiscalDocumentType' | 'fiscalStamp'>,
  country: string | null | undefined,
): FiscalDocumentLabel | null {
  if (!issued.fiscalNumber) return null;
  const type = issued.fiscalDocumentType ?? issued.fiscalStamp?.documentType ?? null;
  if (country !== 'DO' || !type || !DO_DOCUMENT_TITLES.has(type)) {
    return { titleKey: null, numberKey: 'pos.ticket.fiscal_number', number: issued.fiscalNumber };
  }
  return {
    titleKey: `pos.ticket.document_type.${type.toLowerCase()}`,
    numberKey: type.startsWith('E') ? 'pos.ticket.encf' : 'pos.ticket.ncf',
    number: issued.fiscalNumber,
  };
}

/** The number line of a comprobante, in bold: centred under a title, or on its own. */
function fiscalNumberBlock(label: FiscalDocumentLabel, f: PrintFormat): PrintBlock {
  return {
    kind: 'text',
    strong: true,
    text: f.t(label.numberKey, { number: label.number }),
    ...(label.titleKey ? { align: 'center' as const } : {}),
  };
}

/** The comprobante block: what the document is and its number (see {@link fiscalDocumentLabel}). */
function fiscalDocumentBlocks(sale: PosSale, header: ReceiptHeader, f: PrintFormat): PrintBlock[] {
  const label = fiscalDocumentLabel(sale, header.context?.organization?.country);
  if (!label) {
    // The comprobante fiscal is what makes the ticket a tax document (QA R3-C02); without one the
    // ticket says so instead of passing for a receipt the customer can claim.
    return header.context?.organization?.country === 'DO' ? [{ kind: 'text', muted: true, text: f.t('pos.ticket.not_fiscal') }] : [];
  }
  return [
    ...(label.titleKey ? [{ kind: 'text', document: true, text: f.t(label.titleKey) } as PrintBlock] : []),
    fiscalNumberBlock(label, f),
  ];
}

/**
 * The electronic document's verification, at the foot (*Informe Técnico e-CF* §18.2.3): the QR,
 * the security code beneath it, the signing time as signed; and, while the DGII has not received
 * it, the contingency legend. A document not sealed yet says to reprint the ticket for them.
 */
function fiscalStampBlocks(
  issued: { fiscalNumber?: string | null; fiscalStamp?: FiscalStamp | null },
  f: PrintFormat,
): PrintBlock[] {
  const stamp = issued.fiscalStamp;
  if (!issued.fiscalNumber || !stamp) return [];
  if (!stamp.securityCode) {
    return [{ kind: 'rule' }, { kind: 'text', align: 'center', muted: true, text: f.t('pos.ticket.stamp_pending') }];
  }
  return [
    { kind: 'rule' },
    // The browser embeds the server's picture; a receipt printer draws the QR from its address.
    { kind: 'qr', image: stamp.qrDataUri, data: stamp.verificationUrl },
    { kind: 'text', align: 'center', text: f.t('pos.ticket.security_code', { code: stamp.securityCode }) },
    ...(stamp.signedAt
      ? [{ kind: 'text', align: 'center', text: f.t('pos.ticket.signed_at', { signedAt: stamp.signedAt }) } as PrintBlock]
      : []),
    ...(stamp.contingencyLegend ? [{ kind: 'legend', text: stamp.contingencyLegend } as PrintBlock] : []),
  ];
}

/**
 * A line on paper: what it is, quantity × price and its amount before any discount; beneath, the
 * discount it carries (audit 2026-11-07, INV-04). The lines and the discounts then add up to the
 * subtotal and the discount printed under them.
 */
function lineRows(
  line: { productName: string; quantity: number; price: number; lineSubtotal: number; discountAmount?: number | null },
  f: PrintFormat,
): PrintRow[] {
  const discount = Number(line.discountAmount ?? 0);
  return [
    { label: line.productName, detail: `${line.quantity} × ${f.money(line.price)}`, value: f.money(sumInCurrency([Number(line.lineSubtotal), discount], f.currency)) },
    ...(discount > 0 ? [{ label: f.t('pos.discount.printed_line'), value: f.money(-discount), muted: true }] : []),
  ];
}

/**
 * The subtotal block: before the discounts and the discounts when there are any, so the paper adds
 * up (subtotal − discounts + taxes = total); the subtotal alone, as always, when there are none.
 */
function subtotalRows(subtotal: number, discount: number, f: PrintFormat): PrintRow[] {
  if (!(discount > 0)) return [{ label: f.t('pos.subtotal'), value: f.money(subtotal) }];
  return [
    { label: f.t('pos.subtotal'), value: f.money(sumInCurrency([subtotal, discount], f.currency)) },
    { label: f.t('pos.discount.total'), value: f.money(-discount) },
  ];
}

/** Every discount the lines carry. */
function discountOf(lines: ReadonlyArray<{ discountAmount?: number | null }> | null | undefined, f: PrintFormat): number {
  return sumInCurrency((lines ?? []).map((line) => Number(line.discountAmount ?? 0)), f.currency);
}

function terminalCashier(header: ReceiptHeader, f: PrintFormat): string {
  return f.t('pos.ticket.terminal_cashier', {
    terminal: terminalDisplayName(header.terminalId, (key) => f.t(key)),
    cashier: header.cashier,
  });
}

/** A sale's ticket. A voided sale prints with the void stamped across it and its reason. */
export function receiptDocument(sale: PosSale, header: ReceiptHeader, f: PrintFormat): PrintDocument {
  const discount = Number(
    sale.discountTotal ?? discountOf(sale.items, f),
  );
  const tenders: PrintRow[] = (sale.payments ?? []).map((payment) => ({
    label: f.t('pos.pay.method.' + payment.method),
    ...(payment.reference ? { note: `#${payment.reference}` } : {}),
    value: f.money(payment.amount),
  }));
  if (Number(sale.changeDue) > 0) tenders.push({ label: f.t('pos.pay.change'), value: f.money(sale.changeDue) });
  const blocks: PrintBlock[] = [
    ...headerBlocks(header, f),
    { kind: 'rule' },
    ...fiscalDocumentBlocks(sale, header, f),
    { kind: 'text', text: f.t('pos.ticket.number', { number: sale.id.slice(0, 8).toUpperCase() }) },
    { kind: 'text', text: f.dateTime(sale.createdAt) },
    { kind: 'text', text: terminalCashier(header, f) },
    { kind: 'text', text: `${f.t('pos.customer')}: ${sale.customerName || f.t('pos.walk_in_customer')}` },
    ...buyerTaxIdBlocks(sale, header, f),
    ...(sale.status === 'CANCELLED'
      ? [
          { kind: 'stamp', text: f.t('pos.ticket.voided') } as PrintBlock,
          ...(sale.voidReason ? [{ kind: 'text', text: sale.voidReason } as PrintBlock] : []),
        ]
      : []),
    { kind: 'rule' },
    { kind: 'rows', rows: (sale.items ?? []).flatMap((line) => lineRows(line, f)) },
    { kind: 'rule' },
    {
      kind: 'rows',
      rows: [
        ...subtotalRows(Number(sale.subtotal), discount, f),
        { label: f.t('pos.taxes'), value: f.money(sale.tax) },
        { label: f.t('pos.total'), value: f.money(sale.total), emphasis: true },
      ],
    },
    { kind: 'rule' },
    { kind: 'rows', rows: tenders },
    ...fiscalStampBlocks(sale, f),
    { kind: 'rule' },
    { kind: 'text', align: 'center', text: f.t('pos.ticket.thanks') },
  ];
  return { title: f.t('pos.ticket.title'), lang: f.lang, blocks };
}

export function receiptHtml(sale: PosSale, header: ReceiptHeader, f: PrintFormat): string {
  return printDocumentHtml(receiptDocument(sale, header, f));
}

/**
 * A return's slip: the credit note that refunds it (DO: «Nota de Crédito Electrónica», E34; B04 on
 * paper), the comprobante it modifies, the lines and amounts given back, how, why, and a line for
 * the customer to sign for the money. A late return says that only the price went back.
 */
export function returnReceiptDocument(
  saleReturn: PosSaleReturn,
  sale: PosSale,
  header: ReceiptHeader,
  f: PrintFormat,
): PrintDocument {
  const label = fiscalDocumentLabel(saleReturn, header.context?.organization?.country);
  // The share of the sale's discounts this return gives back: the customer is refunded what they paid.
  const discount = discountOf(saleReturn.items, f);
  const blocks: PrintBlock[] = [
    ...headerBlocks(header, f),
    { kind: 'rule' },
    // Titled as the credit note it is where the market names its types; a plain slip otherwise.
    { kind: 'text', document: true, text: f.t(label?.titleKey ?? 'pos.return.slip_title') },
    ...(label ? [fiscalNumberBlock(label, f)] : []),
    {
      kind: 'text',
      text: sale.fiscalNumber
        ? f.t('pos.return.modifies', { number: sale.fiscalNumber })
        : f.t('pos.return.of_ticket', { number: sale.id.slice(0, 8).toUpperCase() }),
    },
    { kind: 'text', text: f.t('pos.return.sale_date', { when: f.dateTime(sale.createdAt) }) },
    { kind: 'text', text: f.dateTime(saleReturn.createdAt) },
    { kind: 'text', text: terminalCashier(header, f) },
    { kind: 'text', text: `${f.t('pos.customer')}: ${sale.customerName || f.t('pos.walk_in_customer')}` },
    ...buyerTaxIdBlocks(sale, header, f),
    { kind: 'text', text: `${f.t('pos.return.reason_label')}: ${saleReturn.reason}` },
    { kind: 'rule' },
    { kind: 'rows', rows: (saleReturn.items ?? []).flatMap((line) => lineRows(line, f)) },
    { kind: 'rule' },
    {
      kind: 'rows',
      rows: [
        ...subtotalRows(Number(saleReturn.subtotal), discount, f),
        { label: f.t('pos.taxes'), value: f.money(saleReturn.tax) },
        { label: f.t('pos.return.refunded'), value: f.money(saleReturn.total), emphasis: true },
        { label: f.t('pos.return.refund_method'), value: f.t('pos.pay.method.' + saleReturn.refundMethod) },
      ],
    },
    ...(saleReturn.late ? [{ kind: 'text', muted: true, text: f.t('pos.return.late_note') } as PrintBlock] : []),
    ...fiscalStampBlocks(saleReturn, f),
    { kind: 'rule' },
    { kind: 'text', align: 'center', text: f.t('pos.return.customer_signature') },
    { kind: 'gap' },
    { kind: 'text', align: 'center', text: '______________________' },
  ];
  return { title: f.t('pos.return.slip_title'), lang: f.lang, blocks };
}

export function returnReceiptHtml(saleReturn: PosSaleReturn, sale: PosSale, header: ReceiptHeader, f: PrintFormat): string {
  return printDocumentHtml(returnReceiptDocument(saleReturn, sale, header, f));
}

/** The X report (open shift) or Z report (closed shift), for the drawer's paper trail. */
export function shiftReportDocument(report: ShiftReport, header: ReceiptHeader, f: PrintFormat): PrintDocument {
  const shift = report.shift;
  const closed = shift.status === 'CLOSED';
  const row = (label: string, value: string): PrintRow => ({ label, value });
  const title = f.t(closed ? 'pos.report.z_title' : 'pos.report.x_title');
  const balance: PrintRow[] = [
    row(f.t('pos.report.voided', { count: report.voidedCount }), f.money(report.voidedTotal)),
    ...(report.refundsCount ? [row(f.t('pos.report.refunds', { count: report.refundsCount }), f.money(report.refundsTotal ?? 0))] : []),
    ...(report.discountsCount
      ? [row(f.t('pos.report.discounts', { count: report.discountsCount }), f.money(-Number(report.discountsTotal ?? 0)))]
      : []),
    row(f.t('pos.report.opening_float'), f.money(shift.openingBalance)),
    ...(report.cashRefunds ? [row(f.t('pos.report.cash_refunds'), f.money(-Number(report.cashRefunds)))] : []),
    row(
      f.t('pos.report.expected_cash'),
      f.money(closed && shift.expectedBalance != null ? shift.expectedBalance : report.expectedCash),
    ),
    ...(closed && shift.closingBalance != null ? [row(f.t('pos.counted_cash'), f.money(shift.closingBalance))] : []),
    ...(closed && shift.closingVariance != null
      ? [{ label: f.t('pos.report.variance'), value: f.money(shift.closingVariance), emphasis: true }]
      : []),
  ];
  const blocks: PrintBlock[] = [
    ...headerBlocks(header, f),
    { kind: 'rule' },
    { kind: 'title', text: title },
    { kind: 'text', align: 'center', text: terminalCashier(header, f) },
    { kind: 'text', align: 'center', text: f.t('pos.report.opened_at', { when: f.dateTime(shift.openedAt) }) },
    ...(closed && shift.closedAt
      ? [{ kind: 'text', align: 'center', text: f.t('pos.report.closed_at', { when: f.dateTime(shift.closedAt) }) } as PrintBlock]
      : []),
    { kind: 'text', align: 'center', text: f.t('pos.report.printed_at', { when: f.dateTime(new Date()) }) },
    { kind: 'rule' },
    {
      kind: 'rows',
      rows: [
        row(f.t('pos.report.sales_count'), String(report.salesCount)),
        row(f.t('pos.report.items_sold'), String(report.itemsSold)),
        row(f.t('pos.subtotal'), f.money(report.subtotal)),
        row(f.t('pos.taxes'), f.money(report.tax)),
        { label: f.t('pos.total'), value: f.money(report.total), emphasis: true },
        row(f.t('pos.report.average_ticket'), f.money(report.averageTicket)),
      ],
    },
    { kind: 'rule' },
    { kind: 'rows', rows: TENDER_METHODS.map((method) => row(f.t('pos.pay.method.' + method), f.money(report.byMethod[method] ?? 0))) },
    { kind: 'rule' },
    { kind: 'rows', rows: balance },
    // The drawer as it was counted, note by note, at opening and at closing (V5).
    ...(['opening', 'closing'] as const).flatMap((stage): PrintBlock[] => {
      const lines = report.cashCounts?.[stage] ?? [];
      if (!lines.length) return [];
      return [
        { kind: 'rule' },
        { kind: 'text', strong: true, text: f.t(stage === 'opening' ? 'pos.report.count_opening' : 'pos.report.count_closing') },
        {
          kind: 'rows',
          rows: lines.map((line) =>
            row(`${line.quantity} × ${f.money(line.value)}`, f.money(multiplyAmount(line.value, line.quantity))),
          ),
        },
      ];
    }),
    // Each time a supervisor opened the drawer with no sale, and why (V6).
    ...(report.drawerOpenings?.length
      ? [
          { kind: 'rule' } as PrintBlock,
          { kind: 'text', strong: true, text: f.t('pos.report.drawer_openings', { count: report.drawerOpenings.length }) } as PrintBlock,
          { kind: 'rows', rows: report.drawerOpenings.map((opening) => row(opening.reason, f.dateTime(opening.openedAt))) } as PrintBlock,
        ]
      : []),
    ...(report.topProducts.length
      ? [
          { kind: 'rule' } as PrintBlock,
          { kind: 'text', strong: true, text: f.t('pos.report.top_products') } as PrintBlock,
          { kind: 'rows', rows: report.topProducts.map((p) => row(`${p.quantity} × ${p.productName}`, f.money(p.total))) } as PrintBlock,
        ]
      : []),
    { kind: 'rule' },
    { kind: 'text', align: 'center', text: f.t('pos.report.signature') },
    { kind: 'gap' },
    { kind: 'text', align: 'center', text: '______________________' },
  ];
  return { title, lang: f.lang, blocks };
}

export function shiftReportHtml(report: ShiftReport, header: ReceiptHeader, f: PrintFormat): string {
  return printDocumentHtml(shiftReportDocument(report, header, f));
}
