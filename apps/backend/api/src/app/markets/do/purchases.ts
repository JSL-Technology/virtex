// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { FiscalFieldSpec, MarketPurchases, MarketReceivedDocument, ReceivedDocumentCheck } from '../contracts';
import { receivedDocumentResult } from '../kit/purchases';
import { DOCUMENT_TYPES } from './documents';
import { dominicanIdentifierOf, isPersonalDominicanIdentifier } from './identity';
import { readReceivedEcf } from './purchases/received-ecf';
import { RENT_REGIMES, TECHNICAL_REGIMES } from './taxes';

/**
 * A comprobante fiscal (NCF or e-CF) as received on a purchase, checked against the DGII's rules.
 *
 * The shape is fixed by the DGII: a series letter, the two-digit document type, then the sequence —
 * eight digits for a traditional `B` comprobante (11 characters), ten for an electronic `E` one
 * (13). The type must be one the DGII defines (`DOCUMENT_TYPES` in `documents.ts`).
 *
 * What is WRONG blocks: a malformed number or an unknown type cannot be filed in the 606. What is
 * merely UNUSUAL warns, because it can be right: a consumer invoice (B02/E32) is a valid purchase
 * document, it just carries no ITBIS credit; a credit note belongs on a debit note, not on a bill.
 */
export interface ReceivedNcf {
  /** Upper-cased, without spaces or dashes. */
  normalized: string;
  /** `B01`, `E31`… */
  type: string;
  electronic: boolean;
  /**
   * Issued by the company itself as the buyer (B11/B13/B17, E41/E43/E47): to an informal supplier,
   * for minor expenses, for a payment abroad. Such a purchase need not name a supplier with an RNC.
   */
  selfIssued: boolean;
  /** True when the 606 needs the supplier's RNC or cédula for this purchase. */
  requiresSupplierTaxId: boolean;
  warnings: ReceivedNcfWarning[];
}

export type ReceivedNcfWarning = 'no_tax_credit' | 'credit_note_on_bill' | 'sales_only_type';

export type ReceivedNcfError = 'format' | 'unknown_type';

export type ReceivedNcfCheck = { ok: true; ncf: ReceivedNcf } | { ok: false; error: ReceivedNcfError; normalized: string };

const SHAPE = /^(?:B(\d{2})\d{8}|E(\d{2})\d{10})$/;

/** Types a supplier issues to the buyer that give the buyer no ITBIS credit. */
const NO_CREDIT = new Set(['B02', 'E32']);
/** Self-issued types for purchases where the counterparty has no Dominican tax id. */
const NO_SUPPLIER_TAX_ID = new Set(['B13', 'E43', 'B17', 'E47']);
/**
 * Types that are not a purchase document: a seller's export or a government invoice issued BY the
 * company. Received from a supplier they are almost certainly misread.
 */
const NOT_RECEIVED = new Set(['B16', 'E46']);

export function normalizeNcf(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[\s-]/g, '');
}

export function checkReceivedNcf(raw: string): ReceivedNcfCheck {
  const normalized = normalizeNcf(raw);
  const match = SHAPE.exec(normalized);
  if (!match) return { ok: false, error: 'format', normalized };
  const type = normalized.slice(0, 3);
  const spec = DOCUMENT_TYPES.find((entry) => entry.code === type);
  if (!spec) return { ok: false, error: 'unknown_type', normalized };

  const warnings: ReceivedNcfWarning[] = [];
  if (NO_CREDIT.has(type)) warnings.push('no_tax_credit');
  if (spec.purpose === 'CREDIT_NOTE') warnings.push('credit_note_on_bill');
  if (NOT_RECEIVED.has(type)) warnings.push('sales_only_type');

  const selfIssued = spec.side === 'purchase';
  return {
    ok: true,
    ncf: {
      normalized,
      type,
      electronic: spec.isElectronic,
      selfIssued,
      requiresSupplierTaxId: !NO_SUPPLIER_TAX_ID.has(type),
      warnings,
    },
  };
}

/** The NCF printed on the supplier's comprobante, checked against the DGII's rules. */
function checkComprobante(raw: string): ReceivedDocumentCheck {
  const text = (raw ?? '').trim();
  if (!text) return receivedDocumentResult('NCF', { status: 'missing' });
  const checked = checkReceivedNcf(text);
  return checked.ok
    ? receivedDocumentResult('NCF', {
        normalized: checked.ncf.normalized,
        type: checked.ncf.type,
        warnings: checked.ncf.warnings,
        requiresSupplierTaxId: checked.ncf.requiresSupplierTaxId,
        electronic: checked.ncf.electronic,
      })
    : receivedDocumentResult('NCF', { status: 'invalid', normalized: checked.normalized ?? normalizeNcf(text), error: checked.error });
}

const RECEIVED_DOCUMENT: MarketReceivedDocument = {
  kind: 'NCF',
  labelKey: 'localization.country_pack.supplier_document.ncf',
  description: 'the NCF / e-NCF: B + 2 digits + 8 digits (11 characters) or E + 2 digits + 10 digits (13 characters), often labelled "NCF", "e-NCF" or "Comprobante"',
  example: 'B0100000001',
  check: checkComprobante,
  read: readReceivedEcf,
};

/**
 * What the 606 asks of every purchase besides its figures: what was bought, and what income tax was
 * withheld from the supplier. Without the first the return cannot be produced at all.
 *
 * The two 606 catalogues are the DGII's, code for code: «Tipo de bienes y servicios comprados» 01–11
 * and «Tipo de retención en ISR» 01–09, as the DGII's own tool lists them («Formato de Envío 606»,
 * NG 07-2018 y 05-2019, versión 2025) and its instructivo (julio 2025) describes them. An earlier
 * list of twelve purchase categories of the product's own coded 04–12 differently; migration
 * `1789970000000-Dgii606Catalogues` translated what had been recorded under it.
 */
const FISCAL_ATTRIBUTES: readonly FiscalFieldSpec[] = [
  {
    key: 'purchaseCategory',
    label: 'Tipo de bienes y servicios comprados',
    labelKey: 'localization.country_pack.purchase_attribute.purchase_category',
    required: true,
    type: 'select',
    help: 'Clasifica la compra para el 606. Sin este dato la declaración no se puede generar.',
    helpKey: 'localization.country_pack.purchase_attribute.purchase_category_help',
    options: [
      { code: '01', label: 'Gastos de personal', labelKey: 'accounts_payable.purchase_category.personnel_expenses' },
      { code: '02', label: 'Gastos por trabajos, suministros y servicios', labelKey: 'accounts_payable.purchase_category.work_goods_services' },
      { code: '03', label: 'Arrendamientos', labelKey: 'accounts_payable.purchase_category.leasing' },
      { code: '04', label: 'Gastos de activos fijos', labelKey: 'accounts_payable.purchase_category.fixed_asset_expenses' },
      { code: '05', label: 'Gastos de representación', labelKey: 'accounts_payable.purchase_category.representation_expenses' },
      { code: '06', label: 'Otras deducciones admitidas', labelKey: 'accounts_payable.purchase_category.other_admitted_deductions' },
      { code: '07', label: 'Gastos financieros', labelKey: 'accounts_payable.purchase_category.financial_expenses' },
      { code: '08', label: 'Gastos extraordinarios', labelKey: 'accounts_payable.purchase_category.extraordinary_expenses' },
      { code: '09', label: 'Compras y gastos que formarán parte del costo de venta', labelKey: 'accounts_payable.purchase_category.cost_of_sales' },
      { code: '10', label: 'Adquisiciones de activos', labelKey: 'accounts_payable.purchase_category.asset_acquisitions' },
      { code: '11', label: 'Gastos de seguros', labelKey: 'accounts_payable.purchase_category.insurance_expenses' },
    ],
  },
  {
    key: 'isrRetentionType',
    label: 'Tipo de retención en ISR',
    labelKey: 'localization.country_pack.purchase_attribute.isr_retention_type',
    required: false,
    type: 'select',
    help: 'Solo cuando se le retuvo impuesto sobre la renta al proveedor.',
    helpKey: 'localization.country_pack.purchase_attribute.isr_retention_type_help',
    options: [
      { code: '01', label: 'Alquileres', labelKey: 'accounts_payable.isr_retention_type.rentals' },
      { code: '02', label: 'Honorarios por servicios', labelKey: 'accounts_payable.isr_retention_type.service_fees' },
      { code: '03', label: 'Otras rentas', labelKey: 'accounts_payable.isr_retention_type.other_income' },
      { code: '04', label: 'Otras rentas (rentas presuntas)', labelKey: 'accounts_payable.isr_retention_type.presumed_income' },
      { code: '05', label: 'Intereses pagados a personas jurídicas residentes', labelKey: 'accounts_payable.isr_retention_type.interest_resident_companies' },
      { code: '06', label: 'Intereses pagados a personas físicas residentes', labelKey: 'accounts_payable.isr_retention_type.interest_resident_individuals' },
      { code: '07', label: 'Retención por proveedores del Estado', labelKey: 'accounts_payable.isr_retention_type.state_suppliers' },
      { code: '08', label: 'Juegos telefónicos', labelKey: 'accounts_payable.isr_retention_type.phone_games' },
      { code: '09', label: 'Retenciones subsector de ganadería de carne bovina', labelKey: 'accounts_payable.isr_retention_type.beef_cattle' },
    ],
  },
  // Which kind of service the purchase is, where its withholding depends on it and nothing else says
  // it: the ITBIS between companies (Norma General 02-05: 30 % professional services and rental of
  // movable goods, 100 % security and commissions) and the income tax of a natural person (3 % on
  // technical services, and rent, which the 606 and the IR-17 report apart from fees). Read through
  // `withholdingServiceCategoryOf`; the codes are `taxes.withholding.serviceCategories`.
  {
    key: 'withholdingServiceCategory',
    label: 'Clase de servicio para la retención',
    labelKey: 'localization.country_pack.do.purchase_attribute.withholding_service_category',
    required: false,
    type: 'select',
    help: 'Indícala si el servicio es de una de estas clases: decide cuánto se retiene. Entre sociedades cambia el ITBIS (no se retiene si factura con e-CF, NG 02-2026); a una persona física, el ISR: 3 % en servicios técnicos y 15 % en los demás.',
    helpKey: 'localization.country_pack.do.purchase_attribute.withholding_service_category_help',
    hideCodes: true,
    options: [
      { code: 'PROFESSIONAL', label: 'Servicios profesionales liberales (30 %)', labelKey: 'localization.withholding_service.professional' },
      { code: 'MOVABLE_RENTAL', label: 'Alquiler de bienes muebles (30 %)', labelKey: 'localization.withholding_service.movable_rental' },
      { code: 'SECURITY', label: 'Seguridad y vigilancia (100 %)', labelKey: 'localization.withholding_service.security' },
      { code: 'COMMISSIONS', label: 'Comisiones de líneas aéreas, hoteles y aseguradoras (100 %)', labelKey: 'localization.withholding_service.commissions' },
      { code: 'PROPERTY_RENTAL', label: 'Alquiler de inmuebles', labelKey: 'localization.withholding_service.property_rental' },
      { code: 'TECHNICAL', label: 'Servicios técnicos: limpieza, plomería, pintura, reparaciones', labelKey: 'localization.withholding_service.technical' },
    ],
  },
  // The 609 (pagos al exterior) states, on every line, what was paid for, to whom and whether they
  // are related. Asked only of a supplier established abroad; the 609 is refused without them.
  {
    key: 'foreignServiceDetail',
    label: 'Detalle del servicio adquirido (609)',
    labelKey: 'localization.country_pack.purchase_attribute.foreign_service_detail',
    required: false,
    type: 'select',
    help: 'Solo para proveedores del exterior. Clasifica el pago en el formato 609 de la DGII.',
    helpKey: 'localization.country_pack.do.purchase_attribute.foreign_service_detail_help',
    options: [
      { code: '11', label: 'Sueldos y salarios', labelKey: 'accounts_payable.foreign_service_detail.salaries' },
      { code: '12', label: 'Otros gastos de personal', labelKey: 'accounts_payable.foreign_service_detail.other_personnel' },
      { code: '21', label: 'Honorarios por servicios profesionales (personas morales)', labelKey: 'accounts_payable.foreign_service_detail.fees_companies' },
      { code: '22', label: 'Honorarios por servicios profesionales (personas físicas)', labelKey: 'accounts_payable.foreign_service_detail.fees_individuals' },
      { code: '23', label: 'Seguridad, mensajería, transporte y otros servicios (personas físicas)', labelKey: 'accounts_payable.foreign_service_detail.other_services_individuals' },
      { code: '24', label: 'Seguridad, mensajería, transporte y otros servicios (personas morales)', labelKey: 'accounts_payable.foreign_service_detail.other_services_companies' },
      { code: '31', label: 'Arrendamiento de inmuebles (a personas físicas)', labelKey: 'accounts_payable.foreign_service_detail.real_estate_rent_individuals' },
      { code: '32', label: 'Arrendamiento de inmuebles (a personas morales)', labelKey: 'accounts_payable.foreign_service_detail.real_estate_rent_companies' },
      { code: '33', label: 'Otros arrendamientos', labelKey: 'accounts_payable.foreign_service_detail.other_rentals' },
      { code: '41', label: 'Reparación de activos fijos', labelKey: 'accounts_payable.foreign_service_detail.repairs' },
      { code: '42', label: 'Mantenimiento de activos fijos', labelKey: 'accounts_payable.foreign_service_detail.maintenance' },
      { code: '51', label: 'Relaciones públicas', labelKey: 'accounts_payable.foreign_service_detail.public_relations' },
      { code: '52', label: 'Publicidad', labelKey: 'accounts_payable.foreign_service_detail.advertising' },
      { code: '53', label: 'Promociones', labelKey: 'accounts_payable.foreign_service_detail.promotions' },
      { code: '54', label: 'Otros gastos de representación', labelKey: 'accounts_payable.foreign_service_detail.other_representation' },
      { code: '61', label: 'Préstamos con bancos', labelKey: 'accounts_payable.foreign_service_detail.loans_banks' },
      { code: '62', label: 'Préstamos con financieras', labelKey: 'accounts_payable.foreign_service_detail.loans_finance_companies' },
      { code: '63', label: 'Préstamos con personas físicas', labelKey: 'accounts_payable.foreign_service_detail.loans_individuals' },
      { code: '64', label: 'Préstamos con organismos internacionales', labelKey: 'accounts_payable.foreign_service_detail.loans_international' },
      { code: '65', label: 'Otros gastos financieros', labelKey: 'accounts_payable.foreign_service_detail.other_financial' },
      { code: '71', label: 'Gastos de seguros', labelKey: 'accounts_payable.foreign_service_detail.insurance' },
      { code: '81', label: 'Cesión o uso de marcas', labelKey: 'accounts_payable.foreign_service_detail.trademarks' },
      { code: '82', label: 'Transferencia de know-how', labelKey: 'accounts_payable.foreign_service_detail.know_how' },
      { code: '83', label: 'Cesión o uso de patentes', labelKey: 'accounts_payable.foreign_service_detail.patents' },
      { code: '84', label: 'Otras regalías', labelKey: 'accounts_payable.foreign_service_detail.other_royalties' },
    ],
  },
  // What a payment abroad is for, as its income-tax withholding distinguishes it: the rate the bill
  // is withheld at follows from it (`taxes.withholding.foreignConcepts`). Without it nothing is
  // withheld abroad automatically.
  {
    key: 'foreignWithholdingConcept',
    label: 'Concepto de la retención de ISR al exterior',
    labelKey: 'localization.country_pack.do.purchase_attribute.foreign_withholding_concept',
    required: false,
    type: 'select',
    help: 'Solo para proveedores del exterior. Determina la tasa: 27 % general, 15 % regalías y servicios digitales, 30 % sobre RD$1,000 millones.',
    helpKey: 'localization.country_pack.do.purchase_attribute.foreign_withholding_concept_help',
    hideCodes: true,
    options: [
      { code: 'GENERAL', label: 'Remesas y otros pagos sin tasa especial (27 %)', labelKey: 'localization.do.foreign_concept.general' },
      { code: 'ROYALTIES', label: 'Regalías o derechos (15 %)', labelKey: 'localization.do.foreign_concept.royalties' },
      { code: 'DIGITAL', label: 'Software, publicidad en línea, datos (15 %)', labelKey: 'localization.do.foreign_concept.digital' },
      { code: 'FREIGHT', label: 'Fletes (27 % sobre el 10 %)', labelKey: 'localization.do.foreign_concept.freight' },
      { code: 'DIVIDENDS', label: 'Dividendos (10 %)', labelKey: 'localization.do.foreign_concept.dividends' },
      { code: 'INTEREST', label: 'Intereses (10 %)', labelKey: 'localization.do.foreign_concept.interest' },
      { code: 'NOT_SUBJECT', label: 'No sujeto', labelKey: 'localization.do.foreign_concept.not_subject' },
    ],
  },
  {
    key: 'foreignPayeeKind',
    label: 'Tipo de beneficiario del exterior (609)',
    labelKey: 'localization.country_pack.purchase_attribute.foreign_payee_kind',
    required: false,
    type: 'select',
    help: 'Persona física (se identifica con pasaporte) o jurídica (con su número de identificación tributaria).',
    helpKey: 'localization.country_pack.purchase_attribute.foreign_payee_kind_help',
    options: [
      { code: '1', label: 'Persona física', labelKey: 'accounts_payable.foreign_payee_kind.individual' },
      { code: '2', label: 'Persona jurídica', labelKey: 'accounts_payable.foreign_payee_kind.company' },
    ],
  },
  {
    key: 'foreignRelatedParty',
    label: 'Parte relacionada (609)',
    labelKey: 'localization.country_pack.purchase_attribute.foreign_related_party',
    required: false,
    type: 'select',
    help: 'Si el beneficiario es parte relacionada según el artículo 281 del Código Tributario.',
    helpKey: 'localization.country_pack.purchase_attribute.foreign_related_party_help',
    options: [
      { code: '0', label: 'No', labelKey: 'accounts_payable.foreign_related_party.no' },
      { code: '1', label: 'Sí', labelKey: 'accounts_payable.foreign_related_party.yes' },
    ],
  },
];

/**
 * The e-CF the buyer issues for a purchase, as the DGII's «Formato Comprobante Fiscal Electrónico»
 * v1.0 defines them: the 41 to someone who issues no comprobante, the 43 for minor expenses, the 47
 * for a payment abroad. Their paper equivalents (B11, B13, B17) are typed in as the supplier's document;
 * these the company issues from its own ranges (QA-01).
 */
const SELF_ISSUED_DOCUMENTS: MarketPurchases['selfIssuedDocuments'] = [
  {
    code: 'E41',
    labelKey: 'fiscal.do.E41',
    counterparty: 'UNREGISTERED',
    // A cédula, or the RNC of a foreign person, as the supplier's record states the document.
    acceptsCounterpartyDocument: (document) =>
      isPersonalDominicanIdentifier(dominicanIdentifierOf(document.taxId, document.type, document.country)),
    carriesConsumptionTax: true,
  },
  { code: 'E43', labelKey: 'fiscal.do.E43', counterparty: 'NONE', carriesConsumptionTax: false },
  { code: 'E47', labelKey: 'fiscal.do.E47', counterparty: 'FOREIGN', carriesConsumptionTax: false },
];

/** The 606's «Tipo de bienes y servicios comprados» for rent (column 3). */
const RENT_PURCHASE = '03';

/**
 * The kind of service, for the withholding: the one stated, else rent when the purchase was
 * classified as rent. The 606's code covers the rent of movable and of immovable goods; read as
 * immovable, because the ITBIS withheld between companies is only on movable ones (Norma General
 * 02-05, art. 3) and is not withheld on a guess. The income tax of a natural person is the same.
 */
const withholdingServiceCategoryOf = (answers: Readonly<Record<string, string>>): string | null =>
  answers['withholdingServiceCategory'] || (answers['purchaseCategory'] === RENT_PURCHASE ? 'PROPERTY_RENTAL' : null);

/**
 * The «Tipo de retención en ISR» of the 606 (column 17), and with it the box of the IR-17, that each
 * income-tax regime is about. What the State withholds from an unregistered person can be fees or
 * any other income (art. 309, lits. b and f), so it is not here: it is asked.
 */
const RETENTION_TYPE_BY_REGIME: Readonly<Record<string, string>> = {
  ...Object.fromEntries(RENT_REGIMES.map((regime) => [regime.code, '01'])),
  'DO-ISR-10-SERV-PF': '02',
  'DO-ISR-15-SERV-PF': '02',
  ...Object.fromEntries(TECHNICAL_REGIMES.map((regime) => [regime.code, '04'])),
  'DO-ISR-5-ESTADO': '07',
};

/** The kind of income withheld from, where the regime settles it. */
const answersFromWithholding: MarketPurchases['answersFromWithholding'] = (regimeCodes): Record<string, string> => {
  const type = regimeCodes.map((code) => RETENTION_TYPE_BY_REGIME[code]).find((known) => known !== undefined);
  return type ? { isrRetentionType: type } : {};
};

/** Dominican Republic: what a supplier's document carries, and how a purchase is recorded. */
export const purchases: MarketPurchases = {
  supplierFiscalNumber: true,
  purchaseClassification: true,
  receivedDocument: RECEIVED_DOCUMENT,
  fiscalAttributes: FISCAL_ATTRIBUTES,
  selfIssuedDocuments: SELF_ISSUED_DOCUMENTS,
  // «Comprobantes de compras»: goods or services from someone not registered (NG 05-19, art. 7).
  unregisteredSupplierDocuments: ['B11', 'E41'],
  answersFromWithholding,
  withholdingServiceCategoryOf,
};
