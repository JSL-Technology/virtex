import { terminalDisplayName } from '../core/terminal-config.service';
import type {
  FiscalStamp,
  PosContext,
  PosSale,
  PosSaleReturn,
  ShiftReport,
  TenderMethod,
} from '../core/pos-api.service';

/** What the documents need to put words and amounts on paper, in the tenant's language and locale. */
export interface PrintFormat {
  t(key: string, params?: Record<string, unknown>): string;
  money(value: number): string;
  dateTime(value: string | Date): string;
  lang: string;
}

export interface ReceiptHeader {
  context: PosContext | null;
  terminalId: string;
  cashier: string;
  branch?: string | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ] as string,
  );
}

/**
 * Thermal-printer layout: 72 mm of paper (an 80 mm roll's printable width), one column, monospace
 * figures. Every value is escaped — product names and customer names are tenant-typed text.
 */
const STYLE = `
  @page { size: 80mm auto; margin: 4mm; }
  * { box-sizing: border-box; }
  body { font: 12px/1.35 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; width: 72mm; margin: 0 auto; color: #000; }
  h1 { font-size: 14px; margin: 0; text-align: center; text-transform: uppercase; }
  .c { text-align: center; } .r { text-align: right; } .muted { color: #333; }
  p { margin: 2px 0; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  .big td { font-size: 14px; font-weight: 700; padding-top: 3px; }
  .void { border: 2px solid #000; text-align: center; font-weight: 700; padding: 4px; margin: 6px 0; letter-spacing: 2px; }
  .doc { text-align: center; font-weight: 700; margin-top: 4px; }
  /* The DGII's QR: at least 22 x 22 mm with 3 mm clear around it; on a roll, centred at the foot. */
  .qr { display: block; width: 26mm; height: 26mm; padding: 3mm; margin: 4px auto 0; image-rendering: pixelated; }
  .legend { border: 1px solid #000; padding: 4px; margin: 6px 0; text-align: center; font-weight: 700; }
`;

function headerHtml(header: ReceiptHeader, f: PrintFormat): string {
  const org = header.context?.organization;
  const dominican = org?.country === 'DO';
  const commercial = org?.commercialName && org.commercialName !== org.legalName ? org.commercialName : null;
  return [
    // The name the public knows the business by heads the ticket, its legal name below it (the
    // DGII's representación impresa, *Informe Técnico e-CF* §18.2.1).
    `<h1>${escapeHtml(commercial || org?.legalName || f.t('apps.pos'))}</h1>`,
    commercial && org?.legalName ? `<p class="c">${escapeHtml(org.legalName)}</p>` : '',
    header.branch ? `<p class="c">${escapeHtml(header.branch)}</p>` : '',
    org?.taxId
      ? `<p class="c">${escapeHtml(f.t(dominican ? 'pos.ticket.rnc' : 'pos.ticket.tax_id', { taxId: org.taxId }))}</p>`
      : '',
    org?.address ? `<p class="c">${escapeHtml(org.address)}</p>` : '',
  ].join('');
}

/**
 * The buyer's tax ID, on a taxpayer document: the Dominican crédito fiscal prints «RNC Comprador»
 * (*Informe Técnico e-CF* §18), and a note on it names the same buyer.
 */
function buyerTaxIdHtml(sale: PosSale, header: ReceiptHeader, f: PrintFormat): string {
  if (!sale.customerTaxId) return '';
  const dominican = header.context?.organization?.country === 'DO';
  return `<p>${escapeHtml(f.t(dominican ? 'pos.ticket.buyer_rnc' : 'pos.ticket.buyer_tax_id', { taxId: sale.customerTaxId }))}</p>`;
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
function fiscalNumberHtml(label: FiscalDocumentLabel, f: PrintFormat): string {
  const line = `<strong>${escapeHtml(f.t(label.numberKey, { number: label.number }))}</strong>`;
  return label.titleKey ? `<p class="c">${line}</p>` : `<p>${line}</p>`;
}

/** The comprobante block: what the document is and its number (see {@link fiscalDocumentLabel}). */
function fiscalDocumentHtml(sale: PosSale, header: ReceiptHeader, f: PrintFormat): string {
  const label = fiscalDocumentLabel(sale, header.context?.organization?.country);
  if (!label) {
    // The comprobante fiscal is what makes the ticket a tax document (QA R3-C02); without one the
    // ticket says so instead of passing for a receipt the customer can claim.
    return header.context?.organization?.country === 'DO'
      ? `<p class="muted">${escapeHtml(f.t('pos.ticket.not_fiscal'))}</p>`
      : '';
  }
  return (
    (label.titleKey ? `<p class="doc">${escapeHtml(f.t(label.titleKey))}</p>` : '') +
    fiscalNumberHtml(label, f)
  );
}

/**
 * The electronic document's verification, at the foot (*Informe Técnico e-CF* §18.2.3): the QR,
 * the security code beneath it, the signing time as signed; and, while the DGII has not received
 * it, the contingency legend. A document not sealed yet says to reprint the ticket for them.
 */
function fiscalStampHtml(
  issued: { fiscalNumber?: string | null; fiscalStamp?: FiscalStamp | null },
  f: PrintFormat,
): string {
  const stamp = issued.fiscalStamp;
  if (!issued.fiscalNumber || !stamp) return '';
  if (!stamp.securityCode) {
    return `<hr><p class="c muted">${escapeHtml(f.t('pos.ticket.stamp_pending'))}</p>`;
  }
  return [
    `<hr>`,
    // Only a data URI the server drew is embedded: nothing on the ticket is fetched when printed.
    stamp.qrDataUri?.startsWith('data:image/png;base64,')
      ? `<img class="qr" alt="QR" src="${escapeHtml(stamp.qrDataUri)}">`
      : '',
    `<p class="c">${escapeHtml(f.t('pos.ticket.security_code', { code: stamp.securityCode }))}</p>`,
    stamp.signedAt ? `<p class="c">${escapeHtml(f.t('pos.ticket.signed_at', { signedAt: stamp.signedAt }))}</p>` : '',
    stamp.contingencyLegend ? `<div class="legend">${escapeHtml(stamp.contingencyLegend)}</div>` : '',
  ].join('');
}

function document(title: string, lang: string, body: string): string {
  return `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * A line on paper: what it is, quantity × price and its amount before any discount; beneath, the
 * discount it carries (audit 2026-11-07, INV-04). The lines and the discounts then add up to the
 * subtotal and the discount printed under them.
 */
function lineRowsHtml(
  line: { productName: string; quantity: number; price: number; lineSubtotal?: number | null; discountAmount?: number | null },
  f: PrintFormat,
): string {
  const discount = Number(line.discountAmount ?? 0);
  const net = Number(line.lineSubtotal ?? line.price * line.quantity);
  return (
    `<tr><td>${escapeHtml(line.productName)}<br><span class="muted">${escapeHtml(line.quantity)} × ${escapeHtml(f.money(line.price))}</span></td>` +
    `<td class="r">${escapeHtml(f.money(cents(net + discount)))}</td></tr>` +
    (discount > 0
      ? `<tr><td class="muted">${escapeHtml(f.t('pos.discount.printed_line'))}</td><td class="r">${escapeHtml(f.money(-discount))}</td></tr>`
      : '')
  );
}

/**
 * The subtotal block: before the discounts and the discounts when there are any, so the paper adds
 * up (subtotal − discounts + taxes = total); the subtotal alone, as always, when there are none.
 */
function subtotalRowsHtml(subtotal: number, discount: number, f: PrintFormat): string {
  if (!(discount > 0)) {
    return `<tr><td>${escapeHtml(f.t('pos.subtotal'))}</td><td class="r">${escapeHtml(f.money(subtotal))}</td></tr>`;
  }
  return (
    `<tr><td>${escapeHtml(f.t('pos.subtotal'))}</td><td class="r">${escapeHtml(f.money(cents(subtotal + discount)))}</td></tr>` +
    `<tr><td>${escapeHtml(f.t('pos.discount.total'))}</td><td class="r">${escapeHtml(f.money(-discount))}</td></tr>`
  );
}

/** A sale's ticket. A voided sale prints with the void stamped across it and its reason. */
export function receiptHtml(
  sale: PosSale,
  header: ReceiptHeader,
  f: PrintFormat,
): string {
  const rows = (sale.items ?? []).map((line) => lineRowsHtml(line, f)).join('');
  const discount = Number(
    sale.discountTotal ?? cents((sale.items ?? []).reduce((total, line) => total + Number(line.discountAmount ?? 0), 0)),
  );
  const tenders = (sale.payments ?? [])
    .map(
      (payment) =>
        `<tr><td>${escapeHtml(f.t('pos.pay.method.' + payment.method))}${payment.reference ? ` <span class="muted">#${escapeHtml(payment.reference)}</span>` : ''}</td>` +
        `<td class="r">${escapeHtml(f.money(payment.amount))}</td></tr>`,
    )
    .join('');
  const body = [
    headerHtml(header, f),
    `<hr>`,
    fiscalDocumentHtml(sale, header, f),
    `<p>${escapeHtml(f.t('pos.ticket.number', { number: sale.id.slice(0, 8).toUpperCase() }))}</p>`,
    `<p>${escapeHtml(f.dateTime(sale.createdAt))}</p>`,
    `<p>${escapeHtml(f.t('pos.ticket.terminal_cashier', { terminal: terminalDisplayName(header.terminalId, (key) => f.t(key)), cashier: header.cashier }))}</p>`,
    `<p>${escapeHtml(f.t('pos.customer'))}: ${escapeHtml(sale.customerName || f.t('pos.walk_in_customer'))}</p>`,
    buyerTaxIdHtml(sale, header, f),
    sale.status === 'CANCELLED'
      ? `<div class="void">${escapeHtml(f.t('pos.ticket.voided'))}</div>${sale.voidReason ? `<p>${escapeHtml(sale.voidReason)}</p>` : ''}`
      : '',
    `<hr><table>${rows}</table><hr>`,
    `<table>`,
    subtotalRowsHtml(Number(sale.subtotal), discount, f),
    `<tr><td>${escapeHtml(f.t('pos.taxes'))}</td><td class="r">${escapeHtml(f.money(sale.tax))}</td></tr>`,
    `<tr class="big"><td>${escapeHtml(f.t('pos.total'))}</td><td class="r">${escapeHtml(f.money(sale.total))}</td></tr>`,
    `</table><hr><table>${tenders}`,
    Number(sale.changeDue) > 0
      ? `<tr><td>${escapeHtml(f.t('pos.pay.change'))}</td><td class="r">${escapeHtml(f.money(sale.changeDue))}</td></tr>`
      : '',
    `</table>`,
    fiscalStampHtml(sale, f),
    `<hr>`,
    `<p class="c">${escapeHtml(f.t('pos.ticket.thanks'))}</p>`,
  ].join('');
  return document(f.t('pos.ticket.title'), f.lang, body);
}

/**
 * A return's slip: the credit note that refunds it (DO: «Nota de Crédito Electrónica», E34; B04 on
 * paper), the comprobante it modifies, the lines and amounts given back, how, why, and a line for
 * the customer to sign for the money. A late return says that only the price went back.
 */
export function returnReceiptHtml(
  saleReturn: PosSaleReturn,
  sale: PosSale,
  header: ReceiptHeader,
  f: PrintFormat,
): string {
  const label = fiscalDocumentLabel(saleReturn, header.context?.organization?.country);
  const rows = (saleReturn.items ?? []).map((line) => lineRowsHtml(line, f)).join('');
  // The share of the sale's discounts this return gives back: the customer is refunded what they paid.
  const discount = cents((saleReturn.items ?? []).reduce((total, line) => total + Number(line.discountAmount ?? 0), 0));
  // Titled as the credit note it is where the market names its types; a plain slip otherwise.
  const documentBlock =
    `<p class="doc">${escapeHtml(f.t(label?.titleKey ?? 'pos.return.slip_title'))}</p>` +
    (label ? fiscalNumberHtml(label, f) : '');
  const body = [
    headerHtml(header, f),
    `<hr>`,
    documentBlock,
    sale.fiscalNumber
      ? `<p>${escapeHtml(f.t('pos.return.modifies', { number: sale.fiscalNumber }))}</p>`
      : `<p>${escapeHtml(f.t('pos.return.of_ticket', { number: sale.id.slice(0, 8).toUpperCase() }))}</p>`,
    `<p>${escapeHtml(f.t('pos.return.sale_date', { when: f.dateTime(sale.createdAt) }))}</p>`,
    `<p>${escapeHtml(f.dateTime(saleReturn.createdAt))}</p>`,
    `<p>${escapeHtml(f.t('pos.ticket.terminal_cashier', { terminal: terminalDisplayName(header.terminalId, (key) => f.t(key)), cashier: header.cashier }))}</p>`,
    `<p>${escapeHtml(f.t('pos.customer'))}: ${escapeHtml(sale.customerName || f.t('pos.walk_in_customer'))}</p>`,
    buyerTaxIdHtml(sale, header, f),
    `<p>${escapeHtml(f.t('pos.return.reason_label'))}: ${escapeHtml(saleReturn.reason)}</p>`,
    `<hr><table>${rows}</table><hr>`,
    `<table>`,
    subtotalRowsHtml(Number(saleReturn.subtotal), discount, f),
    `<tr><td>${escapeHtml(f.t('pos.taxes'))}</td><td class="r">${escapeHtml(f.money(saleReturn.tax))}</td></tr>`,
    `<tr class="big"><td>${escapeHtml(f.t('pos.return.refunded'))}</td><td class="r">${escapeHtml(f.money(saleReturn.total))}</td></tr>`,
    `<tr><td>${escapeHtml(f.t('pos.return.refund_method'))}</td><td class="r">${escapeHtml(f.t('pos.pay.method.' + saleReturn.refundMethod))}</td></tr>`,
    `</table>`,
    saleReturn.late ? `<p class="muted">${escapeHtml(f.t('pos.return.late_note'))}</p>` : '',
    fiscalStampHtml(saleReturn, f),
    `<hr><p class="c">${escapeHtml(f.t('pos.return.customer_signature'))}</p><p>&nbsp;</p><p class="c">______________________</p>`,
  ].join('');
  return document(f.t('pos.return.slip_title'), f.lang, body);
}

const METHODS: TenderMethod[] = ['cash', 'card', 'transfer', 'other'];

/** The X report (open shift) or Z report (closed shift), for the drawer's paper trail. */
export function shiftReportHtml(
  report: ShiftReport,
  header: ReceiptHeader,
  f: PrintFormat,
): string {
  const shift = report.shift;
  const closed = shift.status === 'CLOSED';
  const row = (label: string, value: string) =>
    `<tr><td>${escapeHtml(label)}</td><td class="r">${escapeHtml(value)}</td></tr>`;
  const body = [
    headerHtml(header, f),
    `<hr><h1>${escapeHtml(f.t(closed ? 'pos.report.z_title' : 'pos.report.x_title'))}</h1>`,
    `<p class="c">${escapeHtml(f.t('pos.ticket.terminal_cashier', { terminal: terminalDisplayName(header.terminalId, (key) => f.t(key)), cashier: header.cashier }))}</p>`,
    `<p class="c">${escapeHtml(f.t('pos.report.opened_at', { when: f.dateTime(shift.openedAt) }))}</p>`,
    closed && shift.closedAt
      ? `<p class="c">${escapeHtml(f.t('pos.report.closed_at', { when: f.dateTime(shift.closedAt) }))}</p>`
      : '',
    `<p class="c">${escapeHtml(f.t('pos.report.printed_at', { when: f.dateTime(new Date()) }))}</p>`,
    `<hr><table>`,
    row(f.t('pos.report.sales_count'), String(report.salesCount)),
    row(f.t('pos.report.items_sold'), String(report.itemsSold)),
    row(f.t('pos.subtotal'), f.money(report.subtotal)),
    row(f.t('pos.taxes'), f.money(report.tax)),
    `<tr class="big"><td>${escapeHtml(f.t('pos.total'))}</td><td class="r">${escapeHtml(f.money(report.total))}</td></tr>`,
    row(f.t('pos.report.average_ticket'), f.money(report.averageTicket)),
    `</table><hr><table>`,
    ...METHODS.map((method) =>
      row(
        f.t('pos.pay.method.' + method),
        f.money(report.byMethod[method] ?? 0),
      ),
    ),
    `</table><hr><table>`,
    row(
      f.t('pos.report.voided', { count: report.voidedCount }),
      f.money(report.voidedTotal),
    ),
    report.refundsCount
      ? row(f.t('pos.report.refunds', { count: report.refundsCount }), f.money(report.refundsTotal ?? 0))
      : '',
    report.discountsCount
      ? row(f.t('pos.report.discounts', { count: report.discountsCount }), f.money(-Number(report.discountsTotal ?? 0)))
      : '',
    row(f.t('pos.report.opening_float'), f.money(shift.openingBalance)),
    report.cashRefunds
      ? row(f.t('pos.report.cash_refunds'), f.money(-Number(report.cashRefunds)))
      : '',
    row(
      f.t('pos.report.expected_cash'),
      f.money(
        closed && shift.expectedBalance != null
          ? shift.expectedBalance
          : report.expectedCash,
      ),
    ),
    closed && shift.closingBalance != null
      ? row(f.t('pos.counted_cash'), f.money(shift.closingBalance))
      : '',
    closed && shift.closingVariance != null
      ? `<tr class="big"><td>${escapeHtml(f.t('pos.report.variance'))}</td><td class="r">${escapeHtml(f.money(shift.closingVariance))}</td></tr>`
      : '',
    `</table>`,
    // The drawer as it was counted, note by note, at opening and at closing (V5).
    ...(['opening', 'closing'] as const).map((stage) => {
      const lines = report.cashCounts?.[stage] ?? [];
      if (!lines.length) return '';
      const title = f.t(stage === 'opening' ? 'pos.report.count_opening' : 'pos.report.count_closing');
      return `<hr><p><strong>${escapeHtml(title)}</strong></p><table>${lines
        .map((line) => row(`${line.quantity} × ${f.money(line.value)}`, f.money((Math.round(line.value * 100) * line.quantity) / 100)))
        .join('')}</table>`;
    }),
    report.topProducts.length
      ? `<hr><p><strong>${escapeHtml(f.t('pos.report.top_products'))}</strong></p><table>${report.topProducts
          .map((p) => row(`${p.quantity} × ${p.productName}`, f.money(p.total)))
          .join('')}</table>`
      : '',
    `<hr><p class="c">${escapeHtml(f.t('pos.report.signature'))}</p><p>&nbsp;</p><p class="c">______________________</p>`,
  ].join('');
  return document(
    f.t(closed ? 'pos.report.z_title' : 'pos.report.x_title'),
    f.lang,
    body,
  );
}
