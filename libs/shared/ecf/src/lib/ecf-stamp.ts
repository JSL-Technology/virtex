import { isConsumoSummary } from './ecf-builder';
import { tagOf } from './xml';

/**
 * *Descripción Técnica Servicios DGII*: «se utilizará la versión 8 de código QR para la
 * representación impresa», for ConsultaTimbre and ConsultaTimbreFC alike (audit 2026-12-13, F-05).
 */
export const ECF_QR_VERSION = 8;

/**
 * The words a printed e-CF carries until the DGII has received it, as a catalogue key: one issued
 * without connection can be looked up only once it has been sent (Decreto 587-24, art. 40.1).
 */
export const ECF_CONTINGENCY_LEGEND_KEY = 'invoice.pdf.contingency_legend_do';

/** Where the DGII resolves the QR of a printed e-CF, for the environment the company issues in. */
export interface EcfStampEndpoints {
  timbre: string;
  /** The consumo host, for an E32 below the summary threshold. */
  timbreConsumo: string;
}

/**
 * The QR of the representación impresa, from the SIGNED document's own fields: what the DGII's
 * portal resolves has to be what was transmitted, down to the total and the signing timestamp.
 *
 * Built by hand rather than with URLSearchParams: that encodes a space as `+`, and the DGII's
 * timbre lookup expects the percent-encoded form in `FechaFirma`.
 */
export function ecfStampUrl(signedXml: string, securityCode: string, endpoints: EcfStampEndpoints): string {
  const field = (name: string): string => tagOf(signedXml, name) ?? '';
  const url = (base: string, params: Array<[string, string]>) =>
    `${base}?${params.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')}`;

  // An E32 below RD$250,000 is looked up on the consumo host, by four parameters only
  // (*Informe Técnico e-CF* §18.2.3). Every other document, an E32 at or above it included,
  // by the seven of ConsultaTimbre.
  if (isConsumoSummary(field('TipoeCF'), Number(field('MontoTotal')))) {
    return url(endpoints.timbreConsumo, [
      ['RncEmisor', field('RNCEmisor')],
      ['ENCF', field('eNCF')],
      ['MontoTotal', field('MontoTotal')],
      ['CodigoSeguridad', securityCode],
    ]);
  }
  const buyer = field('RNCComprador');
  return url(endpoints.timbre, [
    ['RncEmisor', field('RNCEmisor')],
    ...(buyer ? [['RncComprador', buyer] as [string, string]] : []),
    ['ENCF', field('eNCF')],
    ['FechaEmision', field('FechaEmision')],
    ['MontoTotal', field('MontoTotal')],
    ['FechaFirma', field('FechaHoraFirma')],
    ['CodigoSeguridad', securityCode],
  ]);
}
