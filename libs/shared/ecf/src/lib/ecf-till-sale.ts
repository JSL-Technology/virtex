import { zonedDate, zonedDayFirstTimestamp } from '@virtex/shared/types';
import { isValidDominicanTaxId } from './dominican-tax-id';
import { EcfBuilder } from './ecf-builder';
import { EcfBuildContext, EcfBuildError, EcfEmisor } from './ecf-context';
import { EcfSchemaName, EcfType, SchemaChild, SchemaLayout } from './ecf-schema';
import { EcfSigningKey, securityCodeOf, signEcfXml } from './ecf-signature';
import { EcfStampEndpoints, ecfStampUrl } from './ecf-stamp';
import { tagOf } from './xml';

/**
 * A till sale issued as an e-CF without the server (R-05): what the till needs to know of the
 * company beforehand, and the document it makes of a sale.
 *
 * The DGII allows it: an issuer without connectivity generates its e-CF, keeps them, and sends them
 * within 72 hours of recovering it (*Instructivo de Contingencia de FE*; Decreto 587-24, art. 40.1).
 * The server rebuilds the document from the sale it receives and compares it byte for byte with the
 * one the till signed, so nothing here may depend on anything but the profile and the sale.
 */

/** Names this format and its version: a till that does not know it signs nothing. */
export const ECF_OFFLINE_FORMAT = 'do.ecf.1';

/** The types a till issues: consumo, and crédito fiscal for a buyer who gives an RNC or cédula. */
export const ECF_CONSUMER_TYPE = '32';
export const ECF_TAXPAYER_TYPE = '31';

/** From this total, in pesos, a consumo names its buyer (*Formato e-CF* v1.0, field 38). */
export const CONSUMO_BUYER_THRESHOLD_DOP = 250_000;

/** A schema's layout as it travels: a `Map` does not survive JSON. */
export type EcfLayoutEntries = ReadonlyArray<readonly [path: string, children: readonly SchemaChild[]]>;

/** What the server states of the company when it authorises a till to sign for a while. */
export interface EcfOfflineProfile {
  emisor: Omit<EcfEmisor, 'numeroFacturaInterna'>;
  /** `TipoIngresos` of the company's till sales. */
  tipoIngresos: string;
  timeZone: string;
  stamp: EcfStampEndpoints;
  /** The layouts of the types a till issues, read from the DGII's own XSD. */
  layouts: Partial<Record<EcfSchemaName, EcfLayoutEntries>>;
  /** The ITBIS rates in force, as fractions: a line at any other is refused before it is signed. */
  itbisRates: readonly number[];
}

export type TillTender = 'cash' | 'card' | 'transfer' | 'other';

/** `FormaPago` of each way a till takes money (*Formato e-CF*, Tabla de formas de pago). */
const FORMA_PAGO: Readonly<Record<TillTender, string>> = { cash: '01', card: '03', transfer: '02', other: '08' };

export interface EcfTillLine {
  name: string;
  quantity: number;
  /** Net of ITBIS, as the ticket shows it. */
  price: number;
  /** As a fraction. Zero is exempt: the Dominican catalogue's «ITBIS Exento 0 %». */
  taxRate: number;
  /** What the till charged on the line: declared, not worked out again. */
  tax: number;
  isService: boolean;
}

export interface EcfTillSale {
  /** `NumeroFacturaInterna`: alphanumeric, at most 20 characters. */
  internalNumber: string;
  fiscalNumber: string;
  /** `YYYY-MM-DD`: when the number's authorisation ends. The 32 does not state it. */
  numberExpiresOn: string | null;
  issuedAt: Date;
  buyerTaxId: string | null;
  buyerName: string | null;
  lines: readonly EcfTillLine[];
  /** What each way of paying contributed, net of change. */
  settlement: ReadonlyArray<{ method: TillTender; amount: number }>;
}

/** The sale as the builder takes it. */
export function ecfOfTillSale(profile: EcfOfflineProfile, sale: EcfTillSale): EcfBuildContext {
  const tipoECF = sale.fiscalNumber.slice(1, 3);
  const buyerTaxId = sale.buyerTaxId?.replace(/\D/g, '') || undefined;
  return {
    tipoECF,
    eNCF: sale.fiscalNumber,
    fechaVencimientoSecuencia: sale.numberExpiresOn ? dayFirst(sale.numberExpiresOn) : undefined,
    tipoIngresos: profile.tipoIngresos,
    // A till sale is paid on the spot: it has no term and no delivery free of charge.
    tipoPago: '1',
    formasPago: sale.settlement.map((part) => ({ forma: FORMA_PAGO[part.method], monto: part.amount })),
    fechaEmision: dayFirst(zonedDate(profile.timeZone, sale.issuedAt)),
    fechaHoraFirma: zonedDayFirstTimestamp(profile.timeZone, sale.issuedAt),
    emisor: { ...profile.emisor, numeroFacturaInterna: sale.internalNumber },
    comprador: { rnc: buyerTaxId, razonSocial: sale.buyerName?.trim() || undefined },
    items: sale.lines.map((line) => ({
      nombre: line.name,
      indicadorBienoServicio: line.isService ? '2' : '1',
      cantidad: line.quantity,
      precioUnitario: line.price,
      descuentoMonto: 0,
      itbisTasa: line.taxRate,
      exento: !(line.taxRate > 0),
      itbisMonto: line.tax,
    })),
    montoPropinaLegal: 0,
    itbisRetenido: 0,
    isrRetenido: 0,
  };
}

/** A builder for the types this profile brought, by the layouts the server read from the XSD. */
export function builderOf(profile: Pick<EcfOfflineProfile, 'layouts'>): EcfBuilder {
  const layouts = new Map<string, SchemaLayout>(
    Object.entries(profile.layouts).map(([name, entries]) => [name, new Map(entries) as SchemaLayout]),
  );
  return new EcfBuilder((schema) => {
    const layout = layouts.get(schema);
    if (!layout) throw new EcfBuildError('TipoeCF', 'einvoicing.do.document_type_has_no_dgii_schema', { type: schema });
    return layout;
  });
}

/**
 * The document of a till sale, unsigned; throws {@link EcfBuildError} for one the DGII would refuse.
 *
 * With the server out of reach its rules are checked here, before a number is spent and a customer
 * is handed a comprobante that will not stand: who the buyer is, on what the DGII makes that
 * depend, and rates in force. The builder checks the rest as it lays the document out.
 *
 * @param isTaxId what passes for a taxpayer's number: its check digit, or what whoever calls knows
 * besides — the DGII lists a few dozen whose digit is wrong (ADR-0034).
 */
export function buildTillEcf(profile: EcfOfflineProfile, sale: EcfTillSale, isTaxId: (taxId: string) => boolean = isValidDominicanTaxId): string {
  const ctx = ecfOfTillSale(profile, sale);
  const builder = builderOf(profile);
  const taxId = ctx.comprador?.rnc ?? '';
  if (taxId && !isTaxId(taxId)) {
    throw new EcfBuildError('RNCComprador', 'einvoicing.do.buyer_rnc_national_id_must_have');
  }
  if ((ctx.tipoECF as EcfType) === ECF_TAXPAYER_TYPE) {
    if (!taxId) throw new EcfBuildError('RNCComprador', 'einvoicing.do.buyer_tax_id_required_for_type', { type: ctx.tipoECF });
    if (!ctx.comprador?.razonSocial) {
      throw new EcfBuildError('RazonSocialComprador', 'einvoicing.do.buyer_legal_name_required_for_type', { type: ctx.tipoECF });
    }
  }
  ctx.items.forEach((item, index) => {
    if (!profile.itbisRates.some((rate) => Math.abs(rate - item.itbisTasa) < 1e-6)) {
      throw new EcfBuildError('IndicadorFacturacion', 'einvoicing.do.item_tax_rate_not_in_force', { line: index + 1, rate: item.itbisTasa });
    }
  });
  const total = builder.montoTotal(ctx);
  if (!(total > 0)) throw new EcfBuildError('MontoTotal', 'einvoicing.do.document_total_must_greater_than_zero');
  if (ctx.tipoECF === ECF_CONSUMER_TYPE && total >= CONSUMO_BUYER_THRESHOLD_DOP && !taxId) {
    throw new EcfBuildError('RNCComprador', 'einvoicing.do.consumo_above_threshold_requires_buyer', {
      amount: total,
      threshold: CONSUMO_BUYER_THRESHOLD_DOP,
      currency: 'DOP',
    });
  }
  return builder.build(ctx);
}

/** What the till prints of a signed document, and hands over with the sale. */
export interface SignedTillEcf {
  xml: string;
  securityCode: string;
  /** As the document states it: `DD-MM-YYYY HH:mm:ss`. */
  signedAt: string;
  verificationUrl: string;
}

export async function signTillEcf(
  profile: EcfOfflineProfile,
  sale: EcfTillSale,
  key: EcfSigningKey,
  isTaxId?: (taxId: string) => boolean,
): Promise<SignedTillEcf> {
  const xml = await signEcfXml(buildTillEcf(profile, sale, isTaxId), key);
  const securityCode = securityCodeOf(xml);
  const signedAt = tagOf(xml, 'FechaHoraFirma');
  if (!securityCode || !signedAt) throw new Error('The signed document has no security code or no signing time');
  return { xml, securityCode, signedAt, verificationUrl: ecfStampUrl(xml, securityCode, profile.stamp) };
}

/** `YYYY-MM-DD` as the DGII writes it. */
function dayFirst(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-');
  return `${day}-${month}-${year}`;
}
