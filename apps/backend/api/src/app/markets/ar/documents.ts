// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketDocuments, MarketFiscalDocumentType, MarketNumbering } from '../contracts';
import { CREDIT_NOTE_ONLY } from '../kit/documents';

/**
 * The codes the regime's builder already emits, transcribed as data (C-04). `sequenceFormat` and
 * `expirationRequired` are left unconfirmed: the mask a series takes and whether the authorisation
 * is time-boxed are facts to confirm with the authority, and inventing them is worse than leaving
 * them open.
 */
export const DOCUMENT_TYPES: readonly MarketFiscalDocumentType[] = [
  { code: '1', labelKey: 'fiscal.ar.1', name: 'Factura A', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'INVOICE', requiresBuyerTaxId: true, sortOrder: 10 },
  { code: '2', labelKey: 'fiscal.ar.2', name: 'Nota de Débito A', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'DEBIT_NOTE', requiresBuyerTaxId: true, sortOrder: 15 },
  { code: '3', labelKey: 'fiscal.ar.3', name: 'Nota de Crédito A', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'CREDIT_NOTE', requiresBuyerTaxId: true, sortOrder: 20 },
  { code: '6', labelKey: 'fiscal.ar.6', name: 'Factura B', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'INVOICE', requiresBuyerTaxId: false, sortOrder: 30 },
  { code: '7', labelKey: 'fiscal.ar.7', name: 'Nota de Débito B', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'DEBIT_NOTE', requiresBuyerTaxId: false, sortOrder: 35 },
  { code: '8', labelKey: 'fiscal.ar.8', name: 'Nota de Crédito B', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'CREDIT_NOTE', requiresBuyerTaxId: false, sortOrder: 40 },
  { code: '11', labelKey: 'fiscal.ar.11', name: 'Factura C', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'INVOICE', requiresBuyerTaxId: false, sortOrder: 50 },
  { code: '12', labelKey: 'fiscal.ar.12', name: 'Nota de Débito C', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'DEBIT_NOTE', requiresBuyerTaxId: false, sortOrder: 55 },
  { code: '13', labelKey: 'fiscal.ar.13', name: 'Nota de Crédito C', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', purpose: 'CREDIT_NOTE', requiresBuyerTaxId: false, sortOrder: 60 },
];

/**
 * The issuer's VAT condition, as AFIP codes it and as the signup records it (`condicionIva`): a
 * responsable inscripto issues A or B; an exempt or monotributo taxpayer issues C. A consumidor final
 * issues no invoice, and an unknown code decides nothing.
 */
const ISSUER_CLASS: Readonly<Record<string, 'A_OR_B' | 'C'>> = {
  '1': 'A_OR_B',
  '4': 'C',
  '6': 'C',
  '13': 'C',
  '16': 'C',
};

/**
 * The class a responsable inscripto issues to each receiver VAT condition: the A or the B column of
 * AFIP's table «Condición Frente al IVA del receptor» (`FEParamGetCondicionIvaReceptor`, manual FE
 * v4.8). A monotributista receives an A like a responsable inscripto; an exempt subject, a final
 * consumer, a foreign customer or a subject outside VAT's scope, a B. Every condition is admitted in
 * a C, the only class an exempt or monotributo issuer has.
 */
const RECEIVER_CLASS: Readonly<Record<string, 'A' | 'B'>> = {
  '1': 'A',
  '6': 'A',
  '13': 'A',
  '16': 'A',
  '4': 'B',
  '5': 'B',
  '7': 'B',
  '8': 'B',
  '9': 'B',
  '10': 'B',
  '15': 'B',
};

/** The comprobante codes of each class, by purpose (AFIP `CbteTipo`). */
const CODES: Readonly<Record<'A' | 'B' | 'C', Readonly<Record<'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE', string>>>> = {
  A: { INVOICE: '1', DEBIT_NOTE: '2', CREDIT_NOTE: '3' },
  B: { INVOICE: '6', DEBIT_NOTE: '7', CREDIT_NOTE: '8' },
  C: { INVOICE: '11', DEBIT_NOTE: '12', CREDIT_NOTE: '13' },
};

/**
 * AFIP: the number is AFIP's own (`FECompUltimoAutorizado` + 1), read at transmission, so nothing is
 * stored to drift from it. The class — A, B or C — follows from both parties' VAT condition: from a
 * responsable inscripto, the class AFIP's table gives the buyer's condition (`RECEIVER_CLASS`); from
 * an exempt or monotributo issuer, C. A note takes the class of the document it modifies.
 *
 * A buyer whose condition is not stated decides nothing: the issue is refused before this is read,
 * naming the field (`MarketIdentity.buyerFiscalFields`). It used to be read as «not registered», so
 * every responsable inscripto's invoice to another was issued as a B.
 */
const NUMBERING: MarketNumbering = {
  source: 'AUTHORITY_ON_TRANSMISSION',
  emissionKinds: ['ELECTRONIC'],
  requestedType: 'CONFIRM',
  typeOf(document) {
    const original = document.original?.documentType ?? null;
    const originalClass = original
      ? (Object.entries(CODES).find(([, byPurpose]) => Object.values(byPurpose).includes(original))?.[0] as 'A' | 'B' | 'C' | undefined)
      : undefined;
    const issuer = ISSUER_CLASS[document.issuerFiscalProfile['condicionIva'] ?? ''];
    if (!issuer) return null;
    if (originalClass) return CODES[originalClass][document.purpose];
    if (issuer === 'C') return CODES.C[document.purpose];
    const receiver = RECEIVER_CLASS[document.buyer.fiscalProfile['condicionIva'] ?? ''];
    return receiver ? CODES[receiver][document.purpose] : null;
  },
};

/** Argentina: the sales documents the authority defines, and how an issued one is undone. */
export const documents: MarketDocuments = {
  fiscalNumbering: true,
  types: DOCUMENT_TYPES,
  /**
   * A document AFIP authorised is never annulled: it is reversed with a credit note.
   */
  cancellation: { electronic: CREDIT_NOTE_ONLY, traditional: CREDIT_NOTE_ONLY },
  /**
   * Null on purpose: AFIP publishes no catalogue of correction concepts. It states the class of the
   * note (A, B, C) and asks for the comprobante it is associated with — `CbtesAsoc`, by type, punto
   * de venta and number, which the regime writes — while the concept itself lives in the lines.
   */
  adjustmentCodes: null,
  // The authority asks the receiver of a document for no verdict of its own here.
  counterpartyVerdictCodes: null,
  // Notas de débito 2, 7 and 12, which the regime writes now, each naming what it adds to.
  debitNotes: true,
  defaultCustomer: { nameKey: 'ledger.provisioning.final_consumer', fiscalProfile: { condicionIva: '5' } },
  numbering: NUMBERING,
};
