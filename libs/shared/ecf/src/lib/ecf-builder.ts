import { dateFromDayFirst, daysBetween } from '@virtex/shared/formats';
import { roundAmount, toCents, toPercent } from '@virtex/shared/money';
import {
  EcfBuildContext,
  EcfBuildError,
  EcfDeclaredAmounts,
  EcfFormaPago,
  EcfImpuestoAdicional,
  EcfItbisRates,
  EcfItemInput,
  EcfItemReferencia,
  EcfModifica,
  EcfOtraMoneda,
  isInItbisBase,
} from './ecf-context';
import { EcfSchemaName, EcfType, SchemaLayout, ecfSchemaName, isEcfType } from './ecf-schema';
import { XmlCharacterError, serializeXml, xmlText } from './xml';

/**
 * How far a line's recorded ITBIS may sit from its base × rate, in centavos: one (see `lineItbis`).
 * Compared as integers, so no binary residue decides which side of the limit a cent falls on.
 */
const LINE_ITBIS_TOLERANCE_CENTS = 1;

/** ITBIS bucket of a line: 1 = the general rate, 2 = the reduced one, 3 = 0 % with right to deduct, 4 = exento. */
type Indicador = 1 | 2 | 3 | 4;

/** A line with every amount the document will quote, in pesos and, when foreign, in its currency. */
interface PricedLine {
  input: EcfItemInput;
  indicador: Indicador;
  cantidad: number;
  /** Price per unit as transmitted (up to four decimals). */
  precio: number;
  descuento: number;
  monto: number;
  /** The line's ITBIS in pesos: its own, rounded on the line, never re-derived from a bucket. */
  itbis: number;
  foreign: { precio: number; descuento: number; monto: number; itbis: number } | null;
  impuestos: Array<EcfImpuestoAdicional & { montoDop: number }>;
  itbisRetenido: number;
  isrRetenido: number;
}

interface Totals {
  base: Record<Indicador, number>;
  itbis: Record<1 | 2 | 3, number>;
  gravadoTotal: number;
  totalItbis: number;
  /** Additional taxes summed by code. */
  adicionales: Map<string, { tasa: number; monto: number; foreign: number }>;
  montoAdicional: number;
  montoTotal: number;
  itbisRetenido: number;
  isrRetenido: number;
  foreign: {
    base: Record<Indicador, number>;
    itbis: Record<1 | 2 | 3, number>;
    gravadoTotal: number;
    totalItbis: number;
    montoAdicional: number;
    montoTotal: number;
  } | null;
}

const PROPINA_LEGAL = '001';

/**
 * An E32 below this total, in pesos, is declared to the DGII as a summary (RFCE) through the
 * consumo reception service; at or above it, in full through ordinary reception
 * (*Descripción Técnica Servicios DGII*, «Recepción de resumen factura de consumo electrónica»).
 */
export const RFCE_THRESHOLD_DOP = 250_000;

/**
 * The indicator a document type imposes on every line, where it imposes one (*Formato e-CF* notes
 * 50 and 51): gastos menores, regímenes especiales and pagos al exterior are exempt by definition,
 * and an export is zero-rated.
 */
const FORCED_INDICADOR: Partial<Record<EcfType, Indicador>> = { '43': 4, '44': 4, '47': 4, '46': 3 };

/**
 * Builds the e-CF XML of each of the ten document types, in the element order of the DGII's own XSD.
 *
 * ## How it is organised
 *
 * The values are worked out once — line amounts, ITBIS buckets, additional taxes, retentions,
 * currency conversion — and then laid out per type by {@link layOut}, which takes the ORDER of the
 * elements and which ones a type may carry from the type's XSD ({@link SchemaLayout}). An element
 * the type does not have is either not produced (optional, conditional data) or refused with an
 * {@link EcfBuildError} (data that would otherwise be lost); a required element that is missing is
 * refused too. What comes out is therefore in the right place for its type by construction, and
 * the server checks the values against the same XSD before it signs, or before it accepts what a till
 * signed.
 *
 * ## One builder for the server and for a till without a connection (R-05)
 *
 * It was the API's own. A till that signs by itself has to produce the document the server would
 * have produced, down to the byte: the server rebuilds it from the sale and compares before sending
 * it. Two implementations of the DGII's format would drift apart exactly where nobody can fix it —
 * on a comprobante the customer already holds. So there is one, free of Node and of any framework.
 *
 * ## What changed (audit 2026-12-10, C-01)
 *
 * One builder emitted the e-CF 31 shape for all ten types, and none of them validated:
 * `IndicadorEnvioDiferido` was `0` (the schema admits only `1`); `CorreoEmisor` was repeated
 * inside `InformacionesAdicionales`; `Paginacion` had no `Pagina`; the 32 and 34 carried a
 * `FechaVencimientoSecuencia` their schemas forbid and the 34 lacked `IndicadorNotaCredito`; the 41
 * and 47 had no `Retencion`; the 43 had a `Comprador`; ISC was written into an item element no
 * schema has; propina legal and the document discount were written into totals that do not exist or
 * mean something else; `IndicadorMontoGravado` said prices included ITBIS when they never did; and a
 * document in dollars declared its dollar amounts as pesos.
 */
export class EcfBuilder {
  /** @param layoutOf the element order of a schema: read from the XSD on the server, delivered with its kit to a till. */
  constructor(private readonly layoutOf: (schema: EcfSchemaName) => SchemaLayout) {}

  /** The e-CF schema version this builder targets. */
  static readonly VERSION = '1.0';

  build(ctx: EcfBuildContext): string {
    const tipo = this.tipoOf(ctx);
    const layout = this.layoutOf(ecfSchemaName(tipo));
    const lines = this.priceLines(ctx, tipo);
    const totals = this.totals(ctx, lines);

    const encabezado: Record<string, unknown> = {
      Version: EcfBuilder.VERSION,
      IdDoc: this.buildIdDoc(ctx, tipo, layout, totals),
      Emisor: this.buildEmisor(ctx),
    };
    const comprador = this.buildComprador(ctx, layout);
    if (comprador) encabezado['Comprador'] = comprador;
    encabezado['Totales'] = this.buildTotales(ctx, layout, totals);
    if (totals.foreign && ctx.otraMoneda) {
      encabezado['OtraMoneda'] = this.buildOtraMoneda(ctx.otraMoneda, layout, totals);
    }

    const ecf: Record<string, unknown> = {
      Encabezado: encabezado,
      DetallesItems: { Item: lines.map((line, index) => this.buildItem(line, index, tipo, layout)) },
    };

    const descuentos = this.buildDescuentosGlobales(ctx, totals);
    if (descuentos) ecf['DescuentosORecargos'] = descuentos;

    if (ctx.modifica) ecf['InformacionReferencia'] = this.buildReferencia(ctx.modifica, layout);

    if (!ctx.fechaHoraFirma) throw new EcfBuildError('FechaHoraFirma', 'einvoicing.do.signing_time_required');
    ecf['FechaHoraFirma'] = ctx.fechaHoraFirma;

    const ordered = this.layOut(ecf, 'ECF', layout, tipo);
    return this.write('ECF', ordered);
  }

  /**
   * Resumen de Factura de Consumo Electrónica (RFCE), for an E32 below {@link RFCE_THRESHOLD_DOP}.
   *
   * The summary is a projection of the same E32 `build` produces: the same values, computed by the
   * same code, keeping only what `RFCE 32 v.1.0.xsd` has a place for, in its order. The
   * `CodigoSeguridadeCF` ties it to the full e-CF: the security code of that e-CF once signed,
   * which the taxpayer keeps and must be able to produce (*Descripción Técnica Servicios DGII*).
   */
  buildRfce(ctx: EcfBuildContext, codigoSeguridad: string): string {
    const tipo = this.tipoOf(ctx);
    if (tipo !== '32') {
      throw new EcfBuildError('TipoeCF', 'einvoicing.do.summary_only_for_consumo_invoice', { type: tipo });
    }
    if (!/^.{6}$/.test(codigoSeguridad)) {
      throw new EcfBuildError('CodigoSeguridadeCF', 'einvoicing.do.required_element_missing', { type: tipo, path: 'RFCE/Encabezado' });
    }
    const ecfLayout = this.layoutOf(ecfSchemaName(tipo));
    const layout = this.layoutOf('RFCE 32 v.1.0.xsd');
    const lines = this.priceLines(ctx, tipo);
    const totals = this.totals(ctx, lines);
    if (totals.montoTotal >= RFCE_THRESHOLD_DOP) {
      throw new EcfBuildError('MontoTotal', 'einvoicing.do.consumo_invoice_too_large_for_summary', {
        total: totals.montoTotal,
        threshold: RFCE_THRESHOLD_DOP,
      });
    }

    const at = (path: string, node: Record<string, unknown>) => this.prune(node, `RFCE/Encabezado/${path}`, layout);
    const encabezado: Record<string, unknown> = {
      Version: EcfBuilder.VERSION,
      IdDoc: at('IdDoc', this.buildIdDoc(ctx, tipo, ecfLayout, totals)),
      Emisor: at('Emisor', this.buildEmisor(ctx)),
      // Required by the summary's schema even when the buyer is anonymous; all its children are not.
      Comprador: at('Comprador', this.buildComprador(ctx, ecfLayout) ?? {}),
      Totales: at('Totales', this.buildTotales(ctx, ecfLayout, totals)),
      CodigoSeguridadeCF: codigoSeguridad,
    };
    const ordered = this.layOut({ Encabezado: encabezado }, 'RFCE', layout, tipo);
    return this.write('RFCE', ordered);
  }

  /**
   * The document total this builder will emit, in pesos, computed the same way `build` computes it.
   *
   * Exposed so the QR URL, the printed representation and the payment check quote ONE number.
   */
  montoTotal(ctx: EcfBuildContext): number {
    return this.declaredAmounts(ctx).dop.montoTotal;
  }

  /**
   * The total and the ITBIS the comprobante will declare, in pesos and — for a document in another
   * currency — in that currency, the one the sale was recorded in.
   *
   * What the issuer checks against its own books before signing (audit 2026-12-13, I-01): a
   * comprobante must declare what was charged, to the cent.
   */
  declaredAmounts(ctx: EcfBuildContext): EcfDeclaredAmounts {
    const tipo = this.tipoOf(ctx);
    const t = this.totals(ctx, this.priceLines(ctx, tipo));
    return {
      dop: { montoTotal: t.montoTotal, totalItbis: t.totalItbis },
      documentCurrency: t.foreign
        ? { montoTotal: t.foreign.montoTotal, totalItbis: t.foreign.totalItbis }
        : { montoTotal: t.montoTotal, totalItbis: t.totalItbis },
    };
  }

  // ── Lines and totals ───────────────────────────────────────────────────────

  private tipoOf(ctx: EcfBuildContext): EcfType {
    if (!isEcfType(ctx.tipoECF)) {
      throw new EcfBuildError('TipoeCF', 'einvoicing.do.document_type_has_no_dgii_schema', { type: ctx.tipoECF });
    }
    return ctx.tipoECF;
  }

  private priceLines(ctx: EcfBuildContext, tipo: EcfType): PricedLine[] {
    const rate = ctx.otraMoneda?.tipoCambio ?? 1;
    const dop = (amount: number): number => this.round(amount * rate);

    const lines = ctx.items.map((item, index): PricedLine => {
      const indicador = this.indicadorOf(ctx, item, tipo, index + 1);

      // The schema allows two decimals in the quantity and four in the price. A quantity with more
      // (0.375 kg) is sent rounded, and the price is restated so quantity × price still gives the
      // amount actually charged.
      const bruto = this.round(item.cantidad * item.precioUnitario);
      const cantidad = roundAmount(item.cantidad, 2);
      const precio = cantidad === item.cantidad ? roundAmount(item.precioUnitario, 4) : roundAmount(bruto / cantidad, 4);
      const descuento = this.round(item.descuentoMonto ?? 0);
      const monto = this.round(bruto - descuento);

      const impuestos = (item.impuestosAdicionales ?? [])
        .filter((tax) => tax.monto > 0)
        .map((tax) => ({ ...tax, montoDop: dop(tax.monto) }));

      const itbis = this.lineItbis(item, this.rateOf(ctx, indicador), monto, impuestos, index + 1);

      return {
        input: item,
        indicador,
        cantidad,
        precio: rate === 1 ? precio : roundAmount(precio * rate, 4),
        descuento: dop(descuento),
        monto: dop(monto),
        itbis: dop(itbis),
        foreign: rate === 1 ? null : { precio, descuento, monto, itbis },
        impuestos,
        itbisRetenido: this.round(item.itbisRetenido ?? 0),
        isrRetenido: this.round(item.isrRetenido ?? 0),
      };
    });

    this.applyPropina(ctx, lines, dop);
    this.apportionRetentions(ctx, lines);
    return lines;
  }

  /**
   * The ITBIS of one line, in the document's currency: `round((MontoItem + ISC in its base) × tasa)`.
   *
   * The same rule the sale applies (`computeDocument`), so the comprobante declares, line by line,
   * what the buyer was charged. The DGII recomputes each bucket as `MontoGravadoIn × tasa` and
   * accepts a difference of up to one unit per line (*Informe Técnico e-CF* §12); summing lines
   * rounded on their own stays inside that by construction (at most half a cent per line).
   */
  private lineItbis(
    item: EcfItemInput,
    rate: number,
    monto: number,
    impuestos: ReadonlyArray<EcfImpuestoAdicional>,
    line: number,
  ): number {
    const iscInBase = this.round(impuestos.filter((tax) => isInItbisBase(tax.tipo)).reduce((s, tax) => s + tax.monto, 0));
    const expected = this.round((monto + iscInBase) * rate);
    if (item.itbisMonto === undefined || item.itbisMonto === null) return expected;
    const recorded = this.round(item.itbisMonto);
    // One cent either way is a rounding the line legitimately carries: the last partial return of
    // a line refunds whatever ITBIS is left of it (pos-returns.service), which can be a cent off
    // its own base × rate. Anything more is a line whose tax does not belong to it.
    if (Math.abs(toCents(recorded) - toCents(expected)) > LINE_ITBIS_TOLERANCE_CENTS) {
      throw new EcfBuildError('TotalITBIS', 'einvoicing.do.line_itbis_does_not_follow_from_line', {
        line,
        recorded: recorded.toFixed(2),
        expected: expected.toFixed(2),
      });
    }
    return recorded;
  }

  /** The ITBIS a group charges, as a fraction. */
  private rateOf(ctx: EcfBuildContext, indicador: Indicador): number {
    if (indicador === 1) return ctx.itbis.general;
    return indicador === 2 ? (ctx.itbis.reduced ?? 0) : 0;
  }

  /** 1 = the general rate, 2 = the reduced one, 3 = gravado 0 % (tasa cero), 4 = exento. */
  private indicadorOf(ctx: EcfBuildContext, item: EcfItemInput, tipo: EcfType, line: number): Indicador {
    const own = this.groupOf(ctx.itbis, item);
    if (!own) {
      throw new EcfBuildError('IndicadorFacturacion', 'einvoicing.do.item_tax_rate_not_in_force', { line, rate: item.itbisTasa });
    }
    const forced = FORCED_INDICADOR[tipo];
    if (!forced || forced === own) return own;
    // A line with ITBIS on a document type that cannot carry it is a contradiction to resolve at the
    // source, not something to drop silently.
    if (own === 1 || own === 2) {
      throw new EcfBuildError('IndicadorFacturacion', 'einvoicing.do.document_type_cannot_carry_itbis', {
        type: tipo,
        line,
      });
    }
    return forced;
  }

  /** Null when the line's rate is none of those the ITBIS had that day. */
  private groupOf(itbis: EcfItbisRates, item: EcfItemInput): Indicador | null {
    if (this.approx(item.itbisTasa, 0)) return item.exento ? 4 : 3;
    if (this.approx(item.itbisTasa, itbis.general)) return 1;
    return itbis.reduced !== null && this.approx(item.itbisTasa, itbis.reduced) ? 2 : null;
  }

  /**
   * Propina legal is Table I's code 001 — an additional tax, not a total of its own. The document
   * charges it once; it is attached to the lines (so each line's `TablaImpuestoAdicional` names it)
   * and apportioned across them by amount.
   */
  private applyPropina(ctx: EcfBuildContext, lines: PricedLine[], dop: (n: number) => number): void {
    const propina = this.round(ctx.montoPropinaLegal ?? 0);
    if (propina <= 0 || lines.length === 0) return;
    const shares = this.apportion(propina, lines.map((line) => line.monto));
    lines.forEach((line, index) => {
      line.impuestos.push({ tipo: PROPINA_LEGAL, tasa: 10, monto: shares[index], montoDop: dop(shares[index]) });
    });
  }

  /**
   * The schema records retentions per line, and the 41 and 47 require them there. When the lines
   * carry none of their own, the document's amounts are apportioned: ITBIS over the taxed lines by
   * their tax, ISR over the services (or every line, if none is a service) by amount.
   */
  private apportionRetentions(ctx: EcfBuildContext, lines: PricedLine[]): void {
    const ownItbis = lines.some((line) => line.itbisRetenido > 0);
    const ownIsr = lines.some((line) => line.isrRetenido > 0);

    const itbisTotal = this.round(ctx.itbisRetenido ?? 0);
    if (!ownItbis && itbisTotal > 0) {
      const weights = lines.map((line) => line.monto * this.rateOf(ctx, line.indicador));
      const shares = this.apportion(itbisTotal, weights.some((w) => w > 0) ? weights : lines.map((l) => l.monto));
      lines.forEach((line, index) => (line.itbisRetenido = shares[index]));
    }

    const isrTotal = this.round(ctx.isrRetenido ?? 0);
    if (!ownIsr && isrTotal > 0) {
      const services = lines.map((line) => (line.input.indicadorBienoServicio === '2' ? line.monto : 0));
      const shares = this.apportion(isrTotal, services.some((w) => w > 0) ? services : lines.map((l) => l.monto));
      lines.forEach((line, index) => (line.isrRetenido = shares[index]));
    }
  }

  private totals(ctx: EcfBuildContext, lines: PricedLine[]): Totals {
    const foreignRate = ctx.otraMoneda ? ctx.otraMoneda.tipoCambio : null;
    const zero = (): Record<Indicador, number> => ({ 1: 0, 2: 0, 3: 0, 4: 0 });
    const base = zero();
    const foreignBase = zero();
    for (const line of lines) {
      base[line.indicador] = this.round(base[line.indicador] + line.monto);
      if (line.foreign) foreignBase[line.indicador] = this.round(foreignBase[line.indicador] + line.foreign.monto);
    }
    // Each bucket's ITBIS is the sum of its lines' — what the buyer was charged (audit 2026-12-13,
    // I-01). Recomputing it from the bucket's base rounds once instead of once per line, and the
    // comprobante then declared a total a few cents off the sale it describes.
    const itbisOfLines = (pick: (line: PricedLine) => number): Record<1 | 2 | 3, number> => {
      const sum: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };
      for (const line of lines) {
        if (line.indicador === 1 || line.indicador === 2) sum[line.indicador] = this.round(sum[line.indicador] + pick(line));
      }
      return sum;
    };
    const itbis = itbisOfLines((line) => line.itbis);
    const foreignItbis = itbisOfLines((line) => line.foreign?.itbis ?? 0);

    // A discount on the whole document reduces its bucket's base and, by the bucket's rate, its tax.
    for (const discount of ctx.descuentosGlobales ?? []) {
      const ind = discount.indicadorFacturacion;
      const amount = this.round(discount.monto);
      const amountDop = foreignRate ? this.round(amount * foreignRate) : amount;
      base[ind] = this.round(base[ind] - amountDop);
      foreignBase[ind] = this.round(foreignBase[ind] - amount);
      if (ind === 1 || ind === 2) {
        itbis[ind] = this.round(itbis[ind] - this.round(amountDop * this.rateOf(ctx, ind)));
        foreignItbis[ind] = this.round(foreignItbis[ind] - this.round(amount * this.rateOf(ctx, ind)));
      }
    }
    const gravadoTotal = this.round(base[1] + base[2] + base[3]);
    const totalItbis = this.round(itbis[1] + itbis[2] + itbis[3]);

    const adicionales = new Map<string, { tasa: number; monto: number; foreign: number }>();
    for (const line of lines) {
      for (const tax of line.impuestos) {
        const sum = adicionales.get(tax.tipo) ?? { tasa: tax.tasa, monto: 0, foreign: 0 };
        sum.monto = this.round(sum.monto + tax.montoDop);
        sum.foreign = this.round(sum.foreign + tax.monto);
        adicionales.set(tax.tipo, sum);
      }
    }
    const montoAdicional = this.round([...adicionales.values()].reduce((s, t) => s + t.monto, 0));
    const montoTotal = this.round(gravadoTotal + base[4] + totalItbis + montoAdicional);

    let foreign: Totals['foreign'] = null;
    if (foreignRate) {
      const fItbis = foreignItbis;
      const fGravado = this.round(foreignBase[1] + foreignBase[2] + foreignBase[3]);
      const fTotalItbis = this.round(fItbis[1] + fItbis[2] + fItbis[3]);
      const fAdicional = this.round([...adicionales.values()].reduce((s, t) => s + t.foreign, 0));
      foreign = {
        base: foreignBase,
        itbis: fItbis,
        gravadoTotal: fGravado,
        totalItbis: fTotalItbis,
        montoAdicional: fAdicional,
        montoTotal: this.round(fGravado + foreignBase[4] + fTotalItbis + fAdicional),
      };
    }

    return {
      base,
      itbis,
      gravadoTotal,
      totalItbis,
      adicionales,
      montoAdicional,
      montoTotal,
      itbisRetenido: this.round(lines.reduce((s, l) => s + l.itbisRetenido, 0)),
      isrRetenido: this.round(lines.reduce((s, l) => s + l.isrRetenido, 0)),
      foreign,
    };
  }

  // ── Sections ───────────────────────────────────────────────────────────────

  private buildIdDoc(ctx: EcfBuildContext, tipo: EcfType, layout: SchemaLayout, totals: Totals): Record<string, unknown> {
    const allows = (name: string) => this.allows(layout, 'ECF/Encabezado/IdDoc', name);
    const idDoc: Record<string, unknown> = { TipoeCF: tipo, eNCF: ctx.eNCF };

    if (allows('FechaVencimientoSecuencia') && ctx.fechaVencimientoSecuencia) {
      idDoc['FechaVencimientoSecuencia'] = ctx.fechaVencimientoSecuencia;
    }
    if (allows('IndicadorNotaCredito')) {
      idDoc['IndicadorNotaCredito'] = this.indicadorNotaCredito(ctx);
    }
    if (ctx.envioDiferido) idDoc['IndicadorEnvioDiferido'] = 1;
    // 0 = the line amounts carry no ITBIS (R-21). It holds by construction, not by habit: every
    // amount this product sends is net (the sale computes the tax on top of it), and `lineItbis`
    // refuses a line whose recorded ITBIS shows its price already included it. Conditional on a
    // gravado line (Formato e-CF, IdDoc 7), so it is left out where nothing is gravado.
    if (allows('IndicadorMontoGravado') && totals.gravadoTotal > 0) idDoc['IndicadorMontoGravado'] = 0;
    if (allows('TipoIngresos')) {
      if (!ctx.tipoIngresos) throw new EcfBuildError('TipoIngresos', 'einvoicing.do.income_type_required', { type: tipo });
      idDoc['TipoIngresos'] = ctx.tipoIngresos;
    }
    if (allows('TipoPago')) idDoc['TipoPago'] = Number(ctx.tipoPago);
    if (allows('FechaLimitePago') && ctx.fechaLimitePago) idDoc['FechaLimitePago'] = ctx.fechaLimitePago;
    if (allows('TerminoPago') && ctx.terminoPago) idDoc['TerminoPago'] = this.clip(ctx.terminoPago, 15);
    if (allows('TablaFormasPago') && ctx.formasPago && ctx.formasPago.length > 0) {
      idDoc['TablaFormasPago'] = {
        FormaDePago: this.formasPagoDop(ctx, totals).map((pago) => ({
          FormaPago: Number(pago.forma),
          MontoPago: this.money(pago.monto),
        })),
      };
    }
    return idDoc;
  }

  /** 1 when the note is issued more than 30 calendar days after the comprobante it modifies. */
  private indicadorNotaCredito(ctx: EcfBuildContext): number {
    const issued = dateFromDayFirst(ctx.fechaEmision);
    const modified = dateFromDayFirst(ctx.modifica?.fechaEmisionModificado);
    return issued && modified && daysBetween(modified, issued) > 30 ? 1 : 0;
  }

  /** The payments in pesos, adding up to the total to the cent. */
  private formasPagoDop(ctx: EcfBuildContext, totals: Totals): EcfFormaPago[] {
    const pagos = (ctx.formasPago ?? []).slice(0, 7);
    const rate = ctx.otraMoneda?.tipoCambio;
    if (!rate) return pagos.map((pago) => ({ forma: pago.forma, monto: this.round(pago.monto) }));
    const converted = pagos.map((pago) => ({ forma: pago.forma, monto: this.round(pago.monto * rate) }));
    // Each conversion rounds on its own; the difference to the converted total lands on the largest.
    const declaredForeign = this.round(pagos.reduce((s, p) => s + p.monto, 0));
    if (totals.foreign && toCents(declaredForeign) === toCents(totals.foreign.montoTotal) && converted.length > 0) {
      const drift = this.round(totals.montoTotal - converted.reduce((s, p) => s + p.monto, 0));
      const largest = converted.reduce((best, p, i, all) => (p.monto > all[best].monto ? i : best), 0);
      converted[largest].monto = this.round(converted[largest].monto + drift);
    }
    return converted;
  }

  private buildEmisor(ctx: EcfBuildContext): Record<string, unknown> {
    const e = ctx.emisor;
    const emisor: Record<string, unknown> = {
      RNCEmisor: e.rnc,
      RazonSocialEmisor: this.clip(e.razonSocial, 150),
    };
    if (e.nombreComercial) emisor['NombreComercial'] = this.clip(e.nombreComercial, 150);
    if (e.direccion) emisor['DireccionEmisor'] = this.clip(e.direccion, 100);
    if (e.municipio) emisor['Municipio'] = e.municipio;
    if (e.provincia) emisor['Provincia'] = e.provincia;
    const telefono = this.phone(e.telefono);
    if (telefono) emisor['TablaTelefonoEmisor'] = { TelefonoEmisor: [telefono] };
    if (this.isEcfEmail(e.correo)) emisor['CorreoEmisor'] = e.correo;
    // A URL cut short is a different, wrong URL: one longer than the schema's 50 is left out.
    const webSite = xmlText(e.webSite ?? '').trim();
    if (webSite && Array.from(webSite).length <= 50) emisor['WebSite'] = webSite;
    if (e.actividadEconomica) emisor['ActividadEconomica'] = this.clip(e.actividadEconomica, 100);
    // An internal reference: a long one is cut rather than allowed to block the comprobante.
    if (e.numeroFacturaInterna) emisor['NumeroFacturaInterna'] = this.clip(e.numeroFacturaInterna, 20);
    emisor['FechaEmision'] = ctx.fechaEmision;
    return emisor;
  }

  private buildComprador(ctx: EcfBuildContext, layout: SchemaLayout): Record<string, unknown> | null {
    const path = 'ECF/Encabezado/Comprador';
    const children = layout.get(path);
    // The 43 has no buyer at all.
    if (!children) return null;
    const required = (layout.get('ECF/Encabezado') ?? []).find((c) => c.name === 'Comprador')?.required ?? false;
    const allows = (name: string) => this.allows(layout, path, name);

    const c = ctx.comprador ?? {};
    const comprador: Record<string, unknown> = {};
    if (c.rnc && allows('RNCComprador')) comprador['RNCComprador'] = c.rnc;
    // The schema's rule: a foreign identifier only where there is no RNC.
    if (!comprador['RNCComprador'] && c.identificadorExtranjero && allows('IdentificadorExtranjero')) {
      // Never cut: a shortened identifier names somebody else. The validator refuses one longer than
      // the schema's twenty characters, and the XSD check would refuse it after that.
      comprador['IdentificadorExtranjero'] = c.identificadorExtranjero;
    }
    if (c.razonSocial && allows('RazonSocialComprador')) comprador['RazonSocialComprador'] = this.clip(c.razonSocial, 150);
    if (c.contacto && allows('ContactoComprador')) comprador['ContactoComprador'] = this.clip(c.contacto, 80);
    if (this.isEcfEmail(c.correo) && allows('CorreoComprador')) comprador['CorreoComprador'] = c.correo;
    if (c.direccion && allows('DireccionComprador')) comprador['DireccionComprador'] = this.clip(c.direccion, 100);
    if (c.municipio && allows('MunicipioComprador')) comprador['MunicipioComprador'] = c.municipio;
    if (c.provincia && allows('ProvinciaComprador')) comprador['ProvinciaComprador'] = c.provincia;
    if (c.pais && allows('PaisComprador')) comprador['PaisComprador'] = c.pais;

    // The 32's schema requires the element even for an anonymous consumer, who leaves it empty; on
    // the types that need the buyer identified, an empty one is refused by the layout.
    if (Object.keys(comprador).length === 0) return required ? comprador : null;
    return comprador;
  }

  private buildTotales(ctx: EcfBuildContext, layout: SchemaLayout, t: Totals): Record<string, unknown> {
    const allows = (name: string) => this.allows(layout, 'ECF/Encabezado/Totales', name);
    const totales: Record<string, unknown> = {};

    if (t.gravadoTotal > 0) totales['MontoGravadoTotal'] = this.money(t.gravadoTotal);
    if (t.base[1] > 0) totales['MontoGravadoI1'] = this.money(t.base[1]);
    if (t.base[2] > 0) totales['MontoGravadoI2'] = this.money(t.base[2]);
    if (t.base[3] > 0) totales['MontoGravadoI3'] = this.money(t.base[3]);
    if (t.base[4] > 0) totales['MontoExento'] = this.money(t.base[4]);
    if (t.base[1] > 0) totales['ITBIS1'] = toPercent(this.rateOf(ctx, 1));
    if (t.base[2] > 0) totales['ITBIS2'] = toPercent(this.rateOf(ctx, 2));
    if (t.base[3] > 0) totales['ITBIS3'] = 0;
    if (t.gravadoTotal > 0) {
      totales['TotalITBIS'] = this.money(t.totalItbis);
      if (t.base[1] > 0) totales['TotalITBIS1'] = this.money(t.itbis[1]);
      if (t.base[2] > 0) totales['TotalITBIS2'] = this.money(t.itbis[2]);
      if (t.base[3] > 0) totales['TotalITBIS3'] = this.money(t.itbis[3]);
    }
    if (t.montoAdicional > 0) {
      totales['MontoImpuestoAdicional'] = this.money(t.montoAdicional);
      totales['ImpuestosAdicionales'] = {
        ImpuestoAdicional: [...t.adicionales.entries()].map(([tipo, tax]) =>
          this.impuestoAdicional(tipo, tax.tasa, tax.monto, ''),
        ),
      };
    }
    totales['MontoTotal'] = this.money(t.montoTotal);
    // Retentions are only declared where the type has a place for them; the 32, 43–46 have none.
    if (t.itbisRetenido > 0 && allows('TotalITBISRetenido')) totales['TotalITBISRetenido'] = this.money(t.itbisRetenido);
    if (t.isrRetenido > 0 && allows('TotalISRRetencion')) totales['TotalISRRetencion'] = this.money(t.isrRetenido);
    if ((t.itbisRetenido > 0 && !allows('TotalITBISRetenido')) || (t.isrRetenido > 0 && !allows('TotalISRRetencion'))) {
      throw new EcfBuildError('Retencion', 'einvoicing.do.document_type_cannot_carry_retention', { type: ctx.tipoECF });
    }
    return totales;
  }

  /** One additional tax, with its amount in the element Table I's code range calls for. */
  private impuestoAdicional(tipo: string, tasa: number, monto: number, suffix: '' | 'OtraMoneda'): Record<string, unknown> {
    const code = Number(tipo);
    const amountElement =
      code >= 6 && code <= 22
        ? 'MontoImpuestoSelectivoConsumoEspecifico'
        : code >= 23 && code <= 39
          ? 'MontoImpuestoSelectivoConsumoAdvalorem'
          : 'OtrosImpuestosAdicionales';
    return {
      [`TipoImpuesto${suffix}`]: tipo,
      [`TasaImpuestoAdicional${suffix}`]: this.decimal(tasa, 2),
      [`${amountElement}${suffix}`]: this.money(monto),
    };
  }

  private buildOtraMoneda(otra: EcfOtraMoneda, layout: SchemaLayout, t: Totals): Record<string, unknown> {
    const f = t.foreign;
    if (!f) return {};
    const allows = (name: string) => this.allows(layout, 'ECF/Encabezado/OtraMoneda', name);
    const block: Record<string, unknown> = {
      TipoMoneda: otra.tipoMoneda,
      TipoCambio: this.decimal(otra.tipoCambio, 4),
    };
    const put = (name: string, value: number, when: boolean) => {
      if (when && allows(name)) block[name] = this.money(value);
    };
    put('MontoGravadoTotalOtraMoneda', f.gravadoTotal, f.gravadoTotal > 0);
    put('MontoGravado1OtraMoneda', f.base[1], f.base[1] > 0);
    put('MontoGravado2OtraMoneda', f.base[2], f.base[2] > 0);
    put('MontoGravado3OtraMoneda', f.base[3], f.base[3] > 0);
    put('MontoExentoOtraMoneda', f.base[4], f.base[4] > 0);
    put('TotalITBISOtraMoneda', f.totalItbis, f.gravadoTotal > 0);
    put('TotalITBIS1OtraMoneda', f.itbis[1], f.base[1] > 0);
    put('TotalITBIS2OtraMoneda', f.itbis[2], f.base[2] > 0);
    put('TotalITBIS3OtraMoneda', f.itbis[3], f.base[3] > 0);
    if (f.montoAdicional > 0 && allows('MontoImpuestoAdicionalOtraMoneda')) {
      block['MontoImpuestoAdicionalOtraMoneda'] = this.money(f.montoAdicional);
      block['ImpuestosAdicionalesOtraMoneda'] = {
        ImpuestoAdicionalOtraMoneda: [...t.adicionales.entries()].map(([tipo, tax]) =>
          this.impuestoAdicional(tipo, tax.tasa, tax.foreign, 'OtraMoneda'),
        ),
      };
    }
    block['MontoTotalOtraMoneda'] = this.money(f.montoTotal);
    return block;
  }

  private buildItem(line: PricedLine, index: number, tipo: EcfType, layout: SchemaLayout): Record<string, unknown> {
    const path = 'ECF/DetallesItems/Item';
    const allows = (name: string) => this.allows(layout, path, name);
    const retencionRequired = (layout.get(path) ?? []).find((c) => c.name === 'Retencion')?.required ?? false;
    const item = line.input;

    const out: Record<string, unknown> = {
      NumeroLinea: index + 1,
      IndicadorFacturacion: line.indicador,
    };

    if (retencionRequired || line.itbisRetenido > 0 || line.isrRetenido > 0) {
      if (!allows('Retencion')) {
        throw new EcfBuildError('Retencion', 'einvoicing.do.document_type_cannot_carry_retention', { type: tipo });
      }
      const retencion: Record<string, unknown> = { IndicadorAgenteRetencionoPercepcion: 1 };
      const children = layout.get(`${path}/Retencion`) ?? [];
      const has = (name: string) => children.some((c) => c.name === name);
      const required = (name: string) => children.some((c) => c.name === name && c.required);
      // An exempt line withheld on still states its ITBIS retention, as zero (Formato e-CF, note 53).
      if (has('MontoITBISRetenido') && (line.itbisRetenido > 0 || tipo === '41')) {
        retencion['MontoITBISRetenido'] = this.money(line.itbisRetenido);
      }
      if (has('MontoISRRetenido') && (line.isrRetenido > 0 || required('MontoISRRetenido'))) {
        retencion['MontoISRRetenido'] = this.money(line.isrRetenido);
      }
      out['Retencion'] = retencion;
    }

    out['NombreItem'] = this.clip(item.nombre, 80);
    out['IndicadorBienoServicio'] = Number(item.indicadorBienoServicio);
    // A name longer than the 80 characters the schema allows keeps its full text in the description.
    const descripcion = item.descripcion && item.descripcion !== item.nombre ? item.descripcion : item.nombre.length > 80 ? item.nombre : null;
    if (descripcion) out['DescripcionItem'] = this.clip(descripcion, 1000);
    out['CantidadItem'] = this.decimal(line.cantidad, 2);
    if (item.unidadMedida) out['UnidadMedida'] = Number(item.unidadMedida);
    if (item.referencia) Object.assign(out, this.referencia(item.referencia, layout, path));
    out['PrecioUnitarioItem'] = this.decimal(line.precio, 4);

    if (line.descuento > 0) {
      if (!allows('DescuentoMonto')) {
        throw new EcfBuildError('DescuentoMonto', 'einvoicing.do.document_type_cannot_carry_discount', { type: tipo, line: index + 1 });
      }
      out['DescuentoMonto'] = this.money(line.descuento);
      out['TablaSubDescuento'] = { SubDescuento: [{ TipoSubDescuento: '$', MontoSubDescuento: this.money(line.descuento) }] };
    }

    if (line.impuestos.length > 0) {
      const codes = [...new Set(line.impuestos.map((tax) => tax.tipo))];
      if (!allows('TablaImpuestoAdicional') || codes.length > 2) {
        throw new EcfBuildError('TablaImpuestoAdicional', 'einvoicing.do.document_type_cannot_carry_additional_tax', {
          type: tipo,
          line: index + 1,
        });
      }
      out['TablaImpuestoAdicional'] = { ImpuestoAdicional: codes.map((code) => ({ TipoImpuesto: code })) };
    }

    if (line.foreign && allows('OtraMonedaDetalle')) {
      const detalle: Record<string, unknown> = { PrecioOtraMoneda: this.decimal(line.foreign.precio, 4) };
      if (line.foreign.descuento > 0) detalle['DescuentoOtraMoneda'] = this.money(line.foreign.descuento);
      detalle['MontoItemOtraMoneda'] = this.money(line.foreign.monto);
      out['OtraMonedaDetalle'] = detalle;
    }

    out['MontoItem'] = this.money(line.monto);
    return out;
  }

  /** Item fields 13–18, in the schema's order, where the type has a place for them. */
  private referencia(ref: EcfItemReferencia, layout: SchemaLayout, path: string): Record<string, unknown> {
    const allows = (name: string) => this.allows(layout, path, name);
    const out: Record<string, unknown> = {};
    if (allows('CantidadReferencia')) out['CantidadReferencia'] = this.decimal(ref.cantidadReferencia, 2);
    if (ref.unidadReferencia && allows('UnidadReferencia')) out['UnidadReferencia'] = Number(ref.unidadReferencia);
    if (ref.subcantidad && allows('TablaSubcantidad')) {
      const sub: Record<string, unknown> = { Subcantidad: this.decimal(ref.subcantidad, 3) };
      if (ref.codigoSubcantidad) sub['CodigoSubcantidad'] = Number(ref.codigoSubcantidad);
      out['TablaSubcantidad'] = { SubcantidadItem: [sub] };
    }
    if (ref.gradosAlcohol && allows('GradosAlcohol')) out['GradosAlcohol'] = this.decimal(ref.gradosAlcohol, 2);
    if (ref.precioUnitarioReferencia && allows('PrecioUnitarioReferencia')) {
      out['PrecioUnitarioReferencia'] = this.decimal(ref.precioUnitarioReferencia, 2);
    }
    return out;
  }

  private buildDescuentosGlobales(ctx: EcfBuildContext, totals: Totals): Record<string, unknown> | null {
    const descuentos = (ctx.descuentosGlobales ?? []).filter((d) => d.monto > 0);
    if (descuentos.length === 0) return null;
    const rate = ctx.otraMoneda?.tipoCambio;
    return {
      DescuentoORecargo: descuentos.slice(0, 20).map((d, index) => {
        const entry: Record<string, unknown> = {
          NumeroLinea: index + 1,
          TipoAjuste: 'D',
          DescripcionDescuentooRecargo: this.clip(d.descripcion || 'Descuento', 45),
          TipoValor: '$',
          MontoDescuentooRecargo: this.money(rate ? d.monto * rate : d.monto),
        };
        if (rate && totals.foreign) entry['MontoDescuentooRecargoOtraMoneda'] = this.money(d.monto);
        entry['IndicadorFacturacionDescuentooRecargo'] = d.indicadorFacturacion;
        return entry;
      }),
    };
  }

  private buildReferencia(modifica: EcfModifica, layout: SchemaLayout): Record<string, unknown> {
    const referencia: Record<string, unknown> = { NCFModificado: modifica.eNCFModificado };
    if (modifica.rncOtroContribuyente) referencia['RNCOtroContribuyente'] = modifica.rncOtroContribuyente;
    referencia['FechaNCFModificado'] = modifica.fechaEmisionModificado;
    referencia['CodigoModificacion'] = Number(modifica.codigoModificacion);
    if (modifica.razonModificacion && this.allows(layout, 'ECF/InformacionReferencia', 'RazonModificacion')) {
      referencia['RazonModificacion'] = this.clip(modifica.razonModificacion, 90);
    }
    return referencia;
  }

  // ── Layout ─────────────────────────────────────────────────────────────────

  /** Keep only the children the schema has at `path`, recursively: a projection, never a refusal. */
  private prune(node: Record<string, unknown>, path: string, layout: SchemaLayout): Record<string, unknown> {
    const kept: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (!this.allows(layout, path, key)) continue;
      const childPath = `${path}/${key}`;
      const project = (entry: unknown) =>
        entry !== null && typeof entry === 'object' ? this.prune(entry as Record<string, unknown>, childPath, layout) : entry;
      kept[key] = Array.isArray(value) ? value.map(project) : project(value);
    }
    return kept;
  }

  private allows(layout: SchemaLayout, path: string, name: string): boolean {
    return (layout.get(path) ?? []).some((child) => child.name === name);
  }

  /**
   * Put `node`'s children in the order the type's schema lists them, recursively.
   *
   * An element the schema does not allow at that place is a builder defect, not a document defect,
   * and fails loudly; so does a required element that was not produced.
   */
  private layOut(node: Record<string, unknown>, path: string, layout: SchemaLayout, tipo: EcfType): Record<string, unknown> {
    const allowed = layout.get(path) ?? [];
    for (const key of Object.keys(node)) {
      if (!allowed.some((child) => child.name === key)) {
        throw new EcfBuildError(key, 'einvoicing.do.element_not_in_document_type_schema', { type: tipo, path });
      }
    }
    const ordered: Record<string, unknown> = {};
    for (const child of allowed) {
      const value = node[child.name];
      if (value === undefined || value === null) {
        if (child.required) {
          throw new EcfBuildError(child.name, 'einvoicing.do.required_element_missing', { type: tipo, path });
        }
        continue;
      }
      const childPath = `${path}/${child.name}`;
      ordered[child.name] = Array.isArray(value)
        ? value.map((entry) => this.layOutValue(entry, childPath, layout, tipo))
        : this.layOutValue(value, childPath, layout, tipo);
    }
    return ordered;
  }

  private layOutValue(value: unknown, path: string, layout: SchemaLayout, tipo: EcfType): unknown {
    return value !== null && typeof value === 'object' ? this.layOut(value as Record<string, unknown>, path, layout, tipo) : value;
  }

  /** The document's text. Free text was already cleaned (`clip`); an identifier is refused, not altered. */
  private write(root: 'ECF' | 'RFCE', tree: Record<string, unknown>): string {
    try {
      return serializeXml(root, tree);
    } catch (error) {
      if (error instanceof XmlCharacterError) {
        throw new EcfBuildError(error.element, 'einvoicing.do.value_has_unwritable_character', { element: error.element });
      }
      throw error;
    }
  }

  // ── Formatting ─────────────────────────────────────────────────────────────

  /** Split `total` in proportion to `weights`, to the cent, the remainder on the last share. */
  private apportion(total: number, weights: number[]): number[] {
    const sum = weights.reduce((s, w) => s + w, 0);
    if (sum <= 0) return weights.map((_, i) => (i === weights.length - 1 ? total : 0));
    let assigned = 0;
    return weights.map((weight, index) => {
      if (index === weights.length - 1) return this.round(total - assigned);
      const share = this.round((total * weight) / sum);
      assigned = this.round(assigned + share);
      return share;
    });
  }

  private approx(a: number, b: number): boolean {
    return Math.abs(a - b) < 1e-6;
  }

  private round(n: number): number {
    return roundAmount(n);
  }

  private money(n: number): string {
    return this.round(n).toFixed(2);
  }

  /** At most `places` decimals, at least two, no trailing zeros beyond those. */
  private decimal(n: number, places: number): string {
    const fixed = roundAmount(n, places).toFixed(places);
    return places <= 2 ? fixed : fixed.replace(/(\.\d\d\d*?)0+$/, '$1');
  }

  /**
   * At most `max` characters, as the XSD counts them: code points. Cutting UTF-16 units split an
   * emoji or any astral character into a lone surrogate, which is not a character XML can carry.
   */
  private clip(value: string, max: number): string {
    const text = xmlText(value).trim();
    const chars = Array.from(text);
    return chars.length > max ? chars.slice(0, max).join('').trimEnd() : text;
  }

  /** The schema takes `999-999-9999`; anything else is left out rather than rejected. */
  private phone(value: string | undefined): string | null {
    const digits = (value ?? '').replace(/\D/g, '');
    const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    return local.length === 10 ? `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}` : null;
  }

  /** formats-allow: the address as the schema of the DGII writes one, which is narrower than what an address may be. */
  private isEcfEmail(value: string | undefined): value is string {
    return !!value && value.length <= 80 && /^\w+([-+.]\w+)*@\w+([-.]\w+)*\.\w+([-.]\w+)*$/.test(value);
  }
}

/** Whether a document of this type states its `TipoIngresos`: whether its schema has the element. */
export function declaresIncomeType(tipoECF: string, layoutOf: (schema: EcfSchemaName) => SchemaLayout): boolean {
  if (!isEcfType(tipoECF)) return false;
  return (layoutOf(ecfSchemaName(tipoECF)).get('ECF/Encabezado/IdDoc') ?? []).some((child) => child.name === 'TipoIngresos');
}

/** True when an E32 of this total is declared through the summary service rather than reception. */
export function isConsumoSummary(tipoECF: string, montoTotalDop: number): boolean {
  return tipoECF === '32' && montoTotalDop < RFCE_THRESHOLD_DOP;
}
