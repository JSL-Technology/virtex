/**
 * Party and line inputs for building an e-CF, decoupled from persistence entities so the builder is
 * pure and unit-testable.
 */
export interface EcfEmisor {
  rnc: string;
  razonSocial: string;
  nombreComercial?: string;
  /** Mandatory in every e-CF schema. */
  direccion?: string;
  /** DGII six-digit territorial code of the municipality (`PPMM00`), from `municipalityCode`. */
  municipio?: string;
  /** DGII six-digit territorial code of the province (`PP0000`), from `provinceCode`. */
  provincia?: string;
  /** Any phone; sent only when it has the ten digits the schema's `999-999-9999` expects. */
  telefono?: string;
  correo?: string;
  webSite?: string;
  /** Economic activity as registered with the DGII. */
  actividadEconomica?: string;
  /** Internal document number, for the issuer's own reconciliation. */
  numeroFacturaInterna?: string;
}

export interface EcfComprador {
  rnc?: string;
  /** Identifier of a non-resident buyer, when they hold no RNC. */
  identificadorExtranjero?: string;
  razonSocial?: string;
  /** Free-text contact: name and phone. */
  contacto?: string;
  correo?: string;
  direccion?: string;
  /** Six-digit DGII territorial codes, as for the issuer. */
  municipio?: string;
  provincia?: string;
  /** The buyer's country by name (`PaisComprador`, Alfa60); only the 46's schema has it. */
  pais?: string;
}

/**
 * A tax other than ITBIS charged on a line, by its code in Table I of the *Formato e-CF*: `001`
 * propina legal, `002`–`005` other taxes, `006`–`022` ISC específico, `023`–`039` ISC ad valorem.
 */
export interface EcfImpuestoAdicional {
  tipo: string;
  /** The rate as Table I publishes it: a percentage (`10`) or, for ISC específico, an amount. */
  tasa: number;
  /** The tax charged on this line, in the document's currency. */
  monto: number;
}

export interface EcfItemReferencia {
  cantidadReferencia: number;
  /** Table IV code. */
  unidadReferencia?: string;
  subcantidad?: number;
  /** Table IV code of the subquantity. */
  codigoSubcantidad?: string;
  gradosAlcohol?: number;
  /** The retail price (PVP) per reference unit, with ITBIS, in pesos. */
  precioUnitarioReferencia?: number;
}

/**
 * Whether Table I's code is part of the ITBIS base (Formato e-CF, field 101): the ISC, codes
 * 006–039, are; propina legal and the other additional taxes, 001–005, are not.
 */
export function isInItbisBase(code: string): boolean {
  const n = Number(code);
  return n >= 6 && n <= 39;
}

export interface EcfItemInput {
  nombre: string;
  descripcion?: string;
  /** 1 = bien, 2 = servicio. */
  indicadorBienoServicio: '1' | '2';
  cantidad: number;
  /** DGII unit-of-measure code, when the unit maps to one. */
  unidadMedida?: string | null;
  precioUnitario: number;
  /** Discount granted on the line, in currency. */
  descuentoMonto?: number;
  /** ITBIS rate as a fraction: one of {@link EcfItbisRates}, or zero. */
  itbisTasa: number;
  /** True when the line is exempt (no right to deduct), as opposed to zero-rated. */
  exento?: boolean;
  /**
   * The ITBIS this line was charged, in the document's currency, as the sale recorded it.
   *
   * The comprobante declares what was charged: the ITBIS of a bucket is the sum of its lines'
   * (audit 2026-12-13, I-01). Omitted, it is worked out by the same rule the sale uses —
   * `round((MontoItem + ISC in its base) × tasa)` on each line — and, given, it is checked against
   * that rule to the cent, so an amount that does not follow from the line is refused, not sent.
   */
  itbisMonto?: number;
  /** Taxes other than ITBIS (ISC, CDT…), each with its Table I code. At most two per line. */
  impuestosAdicionales?: EcfImpuestoAdicional[];
  /**
   * The fields an item bearing ISC (codes 006–039) states for the DGII to recompute it from
   * (Formato e-CF, item fields 13–18), in pesos where they are amounts.
   */
  referencia?: EcfItemReferencia;
  /** ITBIS the buyer withholds on this line. When no line carries one, the document's is apportioned. */
  itbisRetenido?: number;
  /** ISR the buyer withholds on this line. When no line carries one, the document's is apportioned. */
  isrRetenido?: number;
}

export interface EcfModifica {
  eNCFModificado: string;
  fechaEmisionModificado: string; // DD-MM-YYYY
  /** 1 = anula, 2 = corrige texto, 3 = corrige montos, 4 = reemplaza contingencia, 5 = referencia FC. */
  codigoModificacion: string;
  /** RNC of the other taxpayer when the modified comprobante is not our own. */
  rncOtroContribuyente?: string;
  /** Free-text reason; only the notes (33, 34) carry it. */
  razonModificacion?: string;
}

/** A single settlement of the document, as `TablaFormasPago` expects it. */
export interface EcfFormaPago {
  /** DGII code 1–8: 1 efectivo, 2 cheque/transferencia, 3 tarjeta, 4 crédito, 5 bonos, 6 permuta… */
  forma: string;
  /** In the document's currency; converted to pesos with {@link EcfOtraMoneda.tipoCambio}. */
  monto: number;
}

/** A document issued in a currency other than the Dominican peso. */
export interface EcfOtraMoneda {
  /** ISO 4217 code, from the schema's `TipoMonedaType` list. */
  tipoMoneda: string;
  /** Pesos per one unit of `tipoMoneda`. */
  tipoCambio: number;
}

/** A discount on the whole document, against the ITBIS bucket it reduces. */
export interface EcfDescuentoGlobal {
  monto: number;
  /** The bucket it reduces: 1 = the general ITBIS, 2 = the reduced one, 3 = 0 %, 4 = exento. */
  indicadorFacturacion: 1 | 2 | 3 | 4;
  descripcion?: string;
}

/**
 * The ITBIS in force on the date the document taxes, as fractions. They decide each line's group
 * (`IndicadorFacturacion`), so a rate that is neither is refused: a builder that knew them by heart
 * would have sent the first sale after a change of rate as «tasa cero».
 */
export interface EcfItbisRates {
  /** Group 1 (`MontoGravadoI1`, `ITBIS1`). */
  general: number;
  /** Group 2; null on a date with no reduced rate. */
  reduced: number | null;
}

export interface EcfBuildContext {
  /** DGII document type: '31', '32', '33', '34', '41', '43', '44', '45', '46', '47'. */
  tipoECF: string;
  eNCF: string;
  /** Expiry of the authorized range, DD-MM-YYYY. Mandatory except in the 32 and the 34. */
  fechaVencimientoSecuencia?: string;
  /**
   * Tipo de ingresos (DGII catalogue: 01, 02, …): what the ISSUER earns by the document. Only the
   * types whose schema has the field carry it — a sale's; the 41, 43 and 47 the buyer issues for a
   * purchase earn it nothing and have no such element (Formato e-CF, IdDoc 8).
   */
  tipoIngresos?: string;
  /** 1 = contado, 2 = crédito, 3 = gratuito. */
  tipoPago: string;
  formasPago?: EcfFormaPago[];
  /** Payment deadline for a credit sale, DD-MM-YYYY. */
  fechaLimitePago?: string;
  /** Payment terms as free text, at most 15 characters (`30 dias`). */
  terminoPago?: string;
  fechaEmision: string; // DD-MM-YYYY
  emisor: EcfEmisor;
  comprador?: EcfComprador;
  items: EcfItemInput[];
  /** For a note or a replacement, those of the sale it corrects or replaces: it returns what that one charged. */
  itbis: EcfItbisRates;
  /**
   * Only for a taxpayer the DGII has AUTHORIZED to transmit late (handheld sales offline). The
   * schema accepts no other value than 1, so it is either declared or absent — never `0`.
   */
  envioDiferido?: boolean;
  /** Discounts on the whole document, each against the ITBIS bucket it reduces. */
  descuentosGlobales?: EcfDescuentoGlobal[];
  /** Legally mandated service charge (propina legal, Table I code 001, 10 %). */
  montoPropinaLegal?: number;
  /** ITBIS withheld at source by the buyer, for the whole document. */
  itbisRetenido?: number;
  /** ISR withheld at source by the buyer, for the whole document. */
  isrRetenido?: number;
  /** When set, the line amounts are in this currency and the totals are converted to pesos. */
  otraMoneda?: EcfOtraMoneda;
  modifica?: EcfModifica;
  /**
   * The sale a note corrects, with its total in pesos: what decides whether the note must name the
   * buyer (Formato e-CF v1.0, campos 38 y 40). Not written on the document, and not always what it
   * cites: the e-CF that replaces a paper note cites that note, which corrected the sale.
   */
  corrige?: { numero: string; montoTotal: number };
  /**
   * DD-MM-YYYY HH:mm:ss: the moment the issuer signs, in its own time zone. Required, and never
   * invented: it is printed for the buyer and in the QR, so a default would print a signing time
   * nobody signed at. The emission date at midnight used to stand in for it (R-21).
   */
  fechaHoraFirma: string;
}

/** The amounts a comprobante declares, in pesos and in the currency the sale was recorded in. */
export interface EcfDeclaredAmounts {
  dop: { montoTotal: number; totalItbis: number };
  /** Same as `dop` for a document in pesos. */
  documentCurrency: { montoTotal: number; totalItbis: number };
}

/**
 * A document this builder refuses to produce, because no XML would describe it truthfully.
 *
 * Distinct from the validator's rule failures: these are inputs the schema has no place for — a
 * taxed line on a document type that is exempt by definition, an element a type does not have.
 */
export class EcfBuildError extends Error {
  constructor(
    public readonly field: string,
    public readonly messageKey: string,
    public readonly params: Record<string, unknown> = {},
  ) {
    super(`e-CF cannot be built: ${field} (${messageKey}) ${JSON.stringify(params)}`);
    this.name = 'EcfBuildError';
  }
}
