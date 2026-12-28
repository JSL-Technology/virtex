import { dateFromDayFirst } from '@virtex/shared/formats';
import type { VendorBillLineNatureValue } from '@virtex/shared/types';
import type { ReceivedDocumentLine, ReceivedDocumentReading } from '../../contracts';
import { allocate, roundAmount, roundUnitPrice, toFraction } from '../../kit/money';

/**
 * A supplier's e-CF, as the company's electronic receptor received it, read field by field
 * («Formato Comprobante Fiscal Electrónico (e-CF) v1.0», `04-formatos-xml/`; the XSD of each type in
 * `05-xsd/`). The receptor only keeps a document that passed its type's XSD and the signature check,
 * so the structure read here is the schema's; anything else reads as null rather than as a guess.
 *
 * The figures are the `Totales` section's, always in Dominican pesos (the `OtraMoneda` section only
 * repeats them in another currency, under names of its own). An item's `IndicadorFacturacion` says
 * its ITBIS rate (1 = ITBIS1, 2 = ITBIS2, 3 = ITBIS3, 4 = exento) or that it is not billed (0); with
 * `IndicadorMontoGravado` 1, a taxed item's amount includes its ITBIS, and is brought back to its base.
 *
 * A discount over the whole document (`DescuentosORecargos`) lowers each rate's base in `Totales` and
 * no item (fields 92–96 of the format): the items alone add up to more than was billed. Each rate's
 * difference is spread over its items, so what is entered line by line is the bases the ITBIS was
 * charged on.
 */
export function readReceivedEcf(
  payload: string,
): ReceivedDocumentReading | null {
  const xml = payload.replace(/^\uFEFF/, '');
  const header = section(xml, 'Encabezado');
  if (!header) return null;
  const idDoc = section(header, 'IdDoc') ?? '';
  const issuer = section(header, 'Emisor') ?? '';
  const totals = section(header, 'Totales');
  const type = text(idDoc, 'TipoeCF');
  const kind = type ? KIND[type] : undefined;
  const number = text(idDoc, 'eNCF');
  if (!kind || !number || !totals) return null;

  const rates: Record<string, number | null> = { '1': rateOf(totals, 1), '2': rateOf(totals, 2), '3': 0, '4': 0 };
  const inclusive = text(idDoc, 'IndicadorMontoGravado') === '1';
  const items = sections(section(xml, 'DetallesItems') ?? '', 'Item')
    .map((item) => ({ item, group: text(item, 'IndicadorFacturacion') ?? '' }))
    .filter(({ group }) => group !== '0')
    .map(({ item, group }) => {
      const taxRate = rates[group] ?? null;
      const net = (value: number | null) => {
        if (value === null || !inclusive) return value;
        return taxRate === null ? null : value / (1 + taxRate);
      };
      const price = net(amount(text(item, 'PrecioUnitarioItem')));
      const billed = net(amount(text(item, 'MontoItem')));
      return {
        group,
        line: {
          description: text(item, 'NombreItem') ?? '',
          code: text(section(item, 'TablaCodigosItem') ?? '', 'CodigoItem'),
          quantity: amount(text(item, 'CantidadItem')),
          unitPrice: price === null ? null : roundUnitPrice(price),
          amount: billed === null ? null : round2(billed),
          nature: NATURE[text(item, 'IndicadorBienoServicio') ?? ''] ?? null,
          taxRate,
        } satisfies ReceivedDocumentLine,
      };
    });
  const adjusted = Boolean(section(xml, 'DescuentosORecargos'));
  const before = sum(items.map(({ line }) => line.amount));
  if (adjusted || inclusive) fitToBases(items, totals);
  const lines = items.map(({ line }) => line);
  const adjustment = round2(sum(lines.map((line) => line.amount)) - before);

  const additional = sections(
    section(totals, 'ImpuestosAdicionales') ?? '',
    'ImpuestoAdicional',
  ).map((tax) => ({
    code: text(tax, 'TipoImpuesto'),
    amount:
      amount(text(tax, 'MontoImpuestoSelectivoConsumoEspecifico')) ??
      amount(text(tax, 'MontoImpuestoSelectivoConsumoAdvalorem')) ??
      amount(text(tax, 'OtrosImpuestosAdicionales')) ??
      0,
  }));
  // Table I's code 001 is the propina legal: the 10 % service charge, not a tax of the State.
  const tip = round2(
    additional
      .filter((tax) => tax.code === PROPINA_LEGAL)
      .reduce((sum, tax) => sum + tax.amount, 0),
  );
  // Codes 006–039 are the selectivo al consumo (specific and ad valorem); the rest are other taxes.
  const isExcise = (code: string | null) =>
    Number(code) >= 6 && Number(code) <= 39;
  const excise = round2(
    additional
      .filter((tax) => isExcise(tax.code))
      .reduce((sum, tax) => sum + tax.amount, 0),
  );
  const otherTaxes = round2(
    additional
      .filter((tax) => tax.code !== PROPINA_LEGAL && !isExcise(tax.code))
      .reduce((sum, tax) => sum + tax.amount, 0),
  );
  const taxed = amount(text(totals, 'MontoGravadoTotal'));
  const exempt = amount(text(totals, 'MontoExento'));

  return {
    documentKind: kind,
    supplierName: text(issuer, 'RazonSocialEmisor'),
    supplierTaxId: text(issuer, 'RNCEmisor'),
    supplierContact: {
      address: text(issuer, 'DireccionEmisor'),
      email: text(issuer, 'CorreoEmisor'),
      phone: text(
        section(issuer, 'TablaTelefonoEmisor') ?? '',
        'TelefonoEmisor',
      ),
    },
    buyerTaxId: text(section(header, 'Comprador') ?? '', 'RNCComprador'),
    supplierFiscalNumber: number,
    modifiedSupplierFiscalNumber: text(
      section(xml, 'InformacionReferencia') ?? '',
      'NCFModificado',
    ),
    issueDate: dateFromDayFirst(text(issuer, 'FechaEmision')),
    dueDate: dateFromDayFirst(text(idDoc, 'FechaLimitePago')),
    currencyCode: 'DOP',
    paymentMethodCode: paymentForm(idDoc),
    lines,
    documentAdjustment: adjusted && adjustment !== 0 ? adjustment : null,
    subtotal:
      taxed === null && exempt === null
        ? null
        : round2((taxed ?? 0) + (exempt ?? 0)),
    taxAmount:
      amount(text(totals, 'TotalITBIS')) ?? (taxed === null ? null : 0),
    serviceCharge: tip > 0 ? tip : null,
    exciseAmount: excise > 0 ? excise : null,
    otherTaxes: otherTaxes > 0 ? otherTaxes : null,
    total: amount(text(totals, 'MontoTotal')),
  };
}

const PROPINA_LEGAL = '001';

/** `IndicadorBienoServicio`: 1 bien, 2 servicio. */
const NATURE: Readonly<Record<string, VendorBillLineNatureValue>> = {
  '1': 'GOODS',
  '2': 'SERVICES',
};

/** The base `Totales` states for the items of each `IndicadorFacturacion`. */
const BASE_OF: Readonly<Record<string, string>> = {
  '1': 'MontoGravadoI1',
  '2': 'MontoGravadoI2',
  '3': 'MontoGravadoI3',
  '4': 'MontoExento',
};

/** Make each rate's items add up to the base the document states for them, in proportion to their amounts. */
function fitToBases(
  items: ReadonlyArray<{ group: string; line: ReceivedDocumentLine }>,
  totals: string,
): void {
  for (const [group, field] of Object.entries(BASE_OF)) {
    const base = amount(text(totals, field));
    const lines = items
      .filter((item) => item.group === group)
      .map(({ line }) => line);
    const weights = lines.map((line) => line.amount ?? 0);
    if (base === null || sum(weights) === 0) continue;
    allocate(base, weights, 'DOP').forEach((share, index) => {
      lines[index].amount = share;
    });
  }
}

function sum(values: ReadonlyArray<number | null>): number {
  return round2(values.reduce<number>((total, value) => total + (value ?? 0), 0));
}

/**
 * The types a supplier issues to the company as a sale: 31 crédito fiscal, 32 consumo, 44 régimen
 * especial, 45 gubernamental, 46 exportación; 33 and 34 modify one. The 41, 43 and 47 are issued by
 * the buyer itself (compras, gastos menores, pagos al exterior): received from someone else, they are
 * not this company's purchase.
 */
const KIND: Readonly<Record<string, ReceivedDocumentReading['documentKind']>> =
  {
    '31': 'invoice',
    '32': 'invoice',
    '44': 'invoice',
    '45': 'invoice',
    '46': 'invoice',
    '33': 'debit_note',
    '34': 'credit_note',
  };

/**
 * The 606's «forma de pago», from the e-CF's: `TipoPago` 2 is a sale on credit (04); otherwise the
 * `FormaPago` of `TablaFormasPago` — 1 efectivo (01), 2 cheque/transferencia/depósito (02), 3 tarjeta
 * (03), 4 venta a crédito (04), 6 permuta (05), 7 nota de crédito (06) — and two different ones are
 * mixed (07). Bonos (5) and «otras formas» (8) have no 606 code: the person chooses.
 */
function paymentForm(idDoc: string): string | null {
  if (text(idDoc, 'TipoPago') === '2') return '04';
  const forms = new Set(
    sections(section(idDoc, 'TablaFormasPago') ?? '', 'FormaDePago')
      .map((form) => text(form, 'FormaPago'))
      .filter((code): code is string => Boolean(code)),
  );
  if (forms.size > 1) return '07';
  const [only] = [...forms];
  return only ? (FORMA_PAGO[only] ?? null) : null;
}

const FORMA_PAGO: Readonly<Record<string, string>> = {
  '1': '01',
  '2': '02',
  '3': '03',
  '4': '04',
  '6': '05',
  '7': '06',
};

/** The content of the first `<name>` element (attributes allowed, no namespace prefix), or null. */
function section(xml: string, name: string): string | null {
  return (
    new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ??
    null
  );
}

function sections(xml: string, name: string): string[] {
  return [
    ...xml.matchAll(
      new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'),
    ),
  ].map((match) => match[1]);
}

/** A leaf element's text, entities decoded; null when absent or empty. */
function text(xml: string, name: string): string | null {
  const raw = section(xml, name);
  if (raw === null || raw.includes('<')) return null;
  const value = raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&amp;/g, '&')
    .trim();
  return value || null;
}

/** A schema decimal, non-negative and below a trillion; null for anything else. */
function amount(value: string | null): number | null {
  if (!value || !/^\d{1,16}(\.\d{1,6})?$/.test(value)) return null;
  const parsed = Number(value);
  return parsed < 1e12 ? parsed : null;
}

/**
 * The rate of a group: what the document states (`ITBIS1` holds a whole percentage, `18`), or else
 * what its own totals say it charged. Null when it says neither: whoever records it chooses, since a
 * rate assumed here would be the one of the day this was written.
 */
function rateOf(totals: string, group: 1 | 2): number | null {
  const stated = amount(text(totals, `ITBIS${group}`));
  if (stated !== null) return toFraction(stated);
  const base = amount(text(totals, `MontoGravadoI${group}`));
  const tax = amount(text(totals, `TotalITBIS${group}`));
  // Two decimals of a fraction: the whole percentage the ITBIS is stated in.
  return base && tax !== null ? roundAmount(tax / base) : null;
}

function round2(value: number): number {
  return roundAmount(value);
}
