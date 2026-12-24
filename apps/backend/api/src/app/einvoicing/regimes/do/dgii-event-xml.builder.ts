import { Injectable } from '@nestjs/common';
import * as xmlbuilder from 'xmlbuilder';
import { roundAmount } from '../../../common/money';

export interface CommercialApprovalContext {
  /** RNC of the supplier that issued the comprobante being answered. */
  rncEmisor: string;
  /** RNC of the tenant answering it — the buyer named on the comprobante. */
  rncComprador: string;
  /** The supplier's e-NCF. */
  eNCF: string;
  /** Issue date of the answered comprobante, DD-MM-YYYY. */
  fechaEmision: string;
  /** Total of the answered comprobante. Must equal the supplier's to the cent. */
  montoTotal: number;
  /** '1' aprobado, '2' rechazado. */
  estado: string;
  /** Mandatory when `estado` is '2'. */
  detalleMotivoRechazo?: string;
  /** DD-MM-YYYY HH:mm:ss. */
  fechaHoraAprobacion: string;
}

/** One contiguous stretch of an authorized range that will never be used. */
export interface VoidedSequenceRange {
  /** DGII document type code carried by the e-NCF (`31`, `32`, …). */
  tipoECF: string;
  /** First e-NCF of the stretch, in full (`E310000000042`). */
  desde: string;
  /** Last e-NCF of the stretch, in full. */
  hasta: string;
}

/** Acuse de recibo: the receptor's answer to an e-CF a supplier sent it. */
export interface ReceiptAcknowledgementContext {
  /** RNC of the supplier that issued the e-CF. */
  rncEmisor: string;
  /** RNC of the receptor answering: the tenant. */
  rncComprador: string;
  eNCF: string;
  /** 0 e-CF recibido, 1 e-CF no recibido. */
  estado: 0 | 1;
  /** With estado 1: 1 especificación, 2 firma digital, 3 envío duplicado, 4 RNC comprador no corresponde. */
  codigoMotivoNoRecibido?: 1 | 2 | 3 | 4;
  /** DD-MM-YYYY HH:mm:ss. */
  fechaHoraAcuseRecibo: string;
}

export interface SequenceVoidContext {
  /** RNC of the taxpayer voiding the numbers. */
  rnc: string;
  /** DD-MM-YYYY HH:mm:ss. */
  fechaHoraAnulacion: string;
  ranges: VoidedSequenceRange[];
}

/**
 * Builds the DGII messages that are part of the e-CF cycle but are not comprobantes: the
 * commercial approval (ACECF), the annulment of numbers (ANECF) and the acuse de recibo (ARECF).
 *
 * ## Why these are separate from {@link EcfXmlBuilderService}
 *
 * They share nothing with a comprobante beyond the signature: different root element, different
 * schema, different endpoint, no totals, no lines. Folding them into the comprobante builder would
 * have meant a context object where most fields are meaningless for most callers.
 *
 * ## On the element names
 *
 * They follow `ACECF v.1.0.xsd` and `ANECF v.1.0.xsd`, the official schemas kept in
 * `docs/fiscal/do-republica-dominicana/05-xsd`. `DgiiRangeVoidService` and `DgiiReceivedAnswersService` validate every
 * message against its schema before signing it, and `dgii-event-xml.spec.ts` does the same in the test
 * suite, so a drift from the layout fails here and not at the DGII. Certification (TesteCF/CerteCF)
 * remains the authority's own check and has to be run by the taxpayer.
 *
 * The signature is applied afterwards by {@link EcfSignerService} with the root local name — `ACECF`
 * or `ANECF` — so the enveloped reference resolves the same way it does for a comprobante.
 */
@Injectable()
export class DgiiEventXmlBuilder {
  private static readonly XSI = 'http://www.w3.org/2001/XMLSchema-instance';

  /** Aprobación Comercial: the buyer's verdict on a comprobante received from a supplier. */
  buildCommercialApproval(ctx: CommercialApprovalContext): string {
    const root = xmlbuilder
      .create('ACECF', { encoding: 'UTF-8' })
      .att('xmlns:xsi', DgiiEventXmlBuilder.XSI);

    const detalle = root.ele('DetalleAprobacionComercial');
    detalle.ele('Version', '1.0');
    detalle.ele('RNCEmisor', ctx.rncEmisor);
    detalle.ele('eNCF', ctx.eNCF);
    detalle.ele('FechaEmision', ctx.fechaEmision);
    detalle.ele('MontoTotal', this.money(ctx.montoTotal));
    detalle.ele('RNCComprador', ctx.rncComprador);
    detalle.ele('Estado', ctx.estado);

    // Only present on a rejection. An empty element here is itself a schema violation, which is why
    // it is conditional rather than always written with a blank value.
    if (ctx.estado === '2' && ctx.detalleMotivoRechazo) {
      detalle.ele('DetalleMotivoRechazo', ctx.detalleMotivoRechazo);
    }

    detalle.ele('FechaHoraAprobacionComercial', ctx.fechaHoraAprobacion);

    return root.end({ pretty: false });
  }

  /**
   * Anulación de e-NCF: authorized numbers the taxpayer declares it will never use.
   *
   * Laid out as `ANECF v.1.0.xsd` defines it: an `Encabezado` with the total, then one `Anulacion`
   * per document type (at most ten, one per e-CF type), each listing its stretches under
   * `TablaRangoSecuenciasAnuladaseNCF` and its own count. A single number is a stretch whose ends
   * coincide.
   */
  buildSequenceVoid(ctx: SequenceVoidContext): string {
    if (ctx.ranges.length === 0) {
      throw new Error('An ANECF must declare at least one stretch of numbers.');
    }
    const byType = new Map<string, VoidedSequenceRange[]>();
    for (const range of ctx.ranges) {
      const type = range.tipoECF.replace(/^E/, '');
      byType.set(type, [...(byType.get(type) ?? []), range]);
    }

    const root = xmlbuilder.create('ANECF', { encoding: 'UTF-8' });

    const encabezado = root.ele('Encabezado');
    encabezado.ele('Version', '1.0');
    encabezado.ele('RncEmisor', ctx.rnc);
    encabezado.ele('CantidadeNCFAnulados', String(this.countVoided(ctx.ranges)));
    encabezado.ele('FechaHoraAnulacioneNCF', ctx.fechaHoraAnulacion);

    const detalle = root.ele('DetalleAnulacion');
    let line = 0;
    for (const [type, ranges] of byType) {
      const anulacion = detalle.ele('Anulacion');
      anulacion.ele('NoLinea', String(++line));
      anulacion.ele('TipoeCF', type);
      const tabla = anulacion.ele('TablaRangoSecuenciasAnuladaseNCF');
      for (const range of ranges) {
        const secuencias = tabla.ele('Secuencias');
        secuencias.ele('SecuenciaeNCFDesde', range.desde);
        secuencias.ele('SecuenciaeNCFHasta', range.hasta);
      }
      anulacion.ele('CantidadeNCFAnulados', String(this.countVoided(ranges)));
    }

    return root.end({ pretty: false });
  }

  /** Acuse de recibo (ARECF), laid out as `ARECF v1.0.xsd` defines it. */
  buildReceiptAcknowledgement(ctx: ReceiptAcknowledgementContext): string {
    if ((ctx.estado === 1) !== Boolean(ctx.codigoMotivoNoRecibido)) {
      throw new Error('An ARECF states a motive exactly when the e-CF was not received.');
    }
    const root = xmlbuilder.create('ARECF', { encoding: 'UTF-8' });
    const detalle = root.ele('DetalleAcusedeRecibo');
    detalle.ele('Version', '1.0');
    detalle.ele('RNCEmisor', ctx.rncEmisor);
    detalle.ele('RNCComprador', ctx.rncComprador);
    detalle.ele('eNCF', ctx.eNCF);
    detalle.ele('Estado', String(ctx.estado));
    if (ctx.codigoMotivoNoRecibido) detalle.ele('CodigoMotivoNoRecibido', String(ctx.codigoMotivoNoRecibido));
    detalle.ele('FechaHoraAcuseRecibo', ctx.fechaHoraAcuseRecibo);
    return root.end({ pretty: false });
  }

  /** Numbers covered by a stretch, inclusive of both ends. */
  countRange(range: VoidedSequenceRange): number {
    const from = this.sequenceNumber(range.desde);
    const to = this.sequenceNumber(range.hasta);
    return Math.max(0, to - from + 1);
  }

  private countVoided(ranges: VoidedSequenceRange[]): number {
    return ranges.reduce((total, range) => total + this.countRange(range), 0);
  }

  /**
   * The numeric part of an e-NCF.
   *
   * `E310000000042` → 42. Parsed rather than assumed, because a range whose ends were entered with
   * different prefixes would otherwise produce a nonsensical count that the DGII rejects with a
   * message naming the total, not the ends.
   */
  private sequenceNumber(eNcf: string): number {
    const digits = eNcf.replace(/^E?\d{2}/, '');
    const parsed = Number.parseInt(digits, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private money(n: number): string {
    return roundAmount(n).toFixed(2);
  }
}
