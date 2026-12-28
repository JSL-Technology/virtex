import type {
  AdjustmentReason,
  CancellationRoute,
  CounterpartyVerdictValue,
  DrawnSequence,
  FiscalDocumentTypeSpec,
  TillReceiptPolicy,
  MarketGratuitousTransfer,
} from '../contracts';
import { CREDIT_NOTE_ONLY, VOID } from '../kit/documents';
import { allMarkets, knownMarket, marketFor, normalizeMarketCode } from '../registry';

/**
 * The sales documents across the catalogue, and what may be done with one once issued.
 */

/** Every document type every market declares, as `fiscal_document_type_definitions` is seeded. */
export const FISCAL_DOCUMENT_TYPES: readonly FiscalDocumentTypeSpec[] = Object.freeze(
  allMarkets().flatMap((market) =>
    market.documents.types.map(
      (type): FiscalDocumentTypeSpec => ({ countryCode: market.code, ...type, isCreditNote: type.purpose === 'CREDIT_NOTE' }),
    ),
  ),
);

/** Every declared type for a country, in the order a form should offer them. */
export function fiscalDocumentTypesFor(countryCode: string): FiscalDocumentTypeSpec[] {
  const country = normalizeMarketCode(countryCode);
  return FISCAL_DOCUMENT_TYPES.filter((spec) => spec.countryCode === country).sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * A number drawn from a range, written as its market writes it (`E31` + ten digits, `F001-00000123`)
 * — or bare, where the market gives it no form of its own.
 */
export function fiscalNumberText(countryCode: string | null | undefined, drawn: DrawnSequence): string {
  const format = knownMarket(countryCode)?.documents.numbering.format;
  return format ? format(drawn, { establishment: null, emissionPoint: null }) : String(drawn.sequence);
}

/**
 * The type a number belongs to, by the mask it is written in (`E310000000101` → `E31`). For a number
 * someone else gave, whose document names its type as the authority's file does (`31`). Null where no
 * type of the market is written that way.
 */
export function typeOfFiscalNumber(countryCode: string | null | undefined, fiscalNumber: string | null | undefined): string | null {
  return fiscalDocumentTypesFor(countryCode ?? '').find(({ code }) => sequenceOfFiscalNumber(countryCode, code, fiscalNumber) !== null)?.code ?? null;
}

/**
 * The consecutive of a number written by its type's mask (`E410000000012` → `12`): the inverse of
 * {@link fiscalNumberText}, for a number held only as it was printed. Null where the market gives the
 * type no mask, or the number is not written by it.
 */
export function sequenceOfFiscalNumber(
  countryCode: string | null | undefined,
  documentType: string | null | undefined,
  fiscalNumber: string | null | undefined,
): number | null {
  const mask = fiscalDocumentTypesFor(countryCode ?? '').find((spec) => spec.code === (documentType ?? '').toUpperCase())?.sequenceFormat;
  if (!mask || !fiscalNumber) return null;
  const prefix = mask.replace(/#+$/, '');
  const digits = fiscalNumber.trim().toUpperCase().slice(prefix.length);
  if (!fiscalNumber.trim().toUpperCase().startsWith(prefix) || digits.length !== mask.length - prefix.length || !/^\d+$/.test(digits)) {
    return null;
  }
  return Number(digits);
}

/** A document whose cancellation is asked about: whether it carries the authority's number, and its type. */
export interface CancellableDocument {
  fiscalNumber?: string | null;
  fiscalDocumentType?: string | null;
}

/**
 * Whether the market's catalogue marks the document's type as signed and transmitted. A document
 * whose type was not recorded is recognised by its number, against the mask the catalogue gives each
 * type: the market's data, not a pattern written for one country. A document neither identifies is
 * treated as electronic — the safer reading, since an electronic document is only ever reversed.
 */
export function isElectronicDocumentType(
  countryCode: string | null | undefined,
  documentType: string | null | undefined,
  fiscalNumber?: string | null,
): boolean {
  if (!countryCode) return false;
  const types = fiscalDocumentTypesFor(countryCode);
  const byCode = documentType ? types.find((spec) => spec.code === documentType.toUpperCase()) : undefined;
  if (byCode) return byCode.isElectronic;
  const number = (fiscalNumber ?? '').toUpperCase();
  const byMask = number
    ? types.find((spec) => {
        const prefix = spec.sequenceFormat?.replace(/#+$/, '') ?? '';
        return prefix.length > 0 && number.startsWith(prefix) && number.length === (spec.sequenceFormat?.length ?? 0);
      })
    : undefined;
  if (byMask) return byMask.isElectronic;
  return Boolean(documentType || number);
}

/**
 * How an issued document is cancelled in its market. A document with no fiscal number is a
 * commercial document the authority never saw: voided. One that carries the authority's number
 * follows the market's policy; a market whose policy is not stated never voids a fiscal document —
 * a credit note is always a lawful way back, an annulment the authority does not recognise is not.
 */
export function cancellationRouteFor(countryCode: string | null | undefined, document: CancellableDocument): CancellationRoute {
  if (!document.fiscalNumber) return VOID;
  const policy = marketFor(countryCode).documents.cancellation;
  if (!policy) return CREDIT_NOTE_ONLY;
  return isElectronicDocumentType(countryCode, document.fiscalDocumentType, document.fiscalNumber)
    ? policy.electronic
    : policy.traditional;
}

/** The electronic type that takes the place of a paper one where both exist (`B11` → `E41`); null where none does. */
export function electronicEquivalentOf(countryCode: string | null | undefined, documentType: string | null | undefined): string | null {
  return knownMarket(countryCode)?.documents.contingency?.electronicEquivalent[(documentType ?? '').trim().toUpperCase()] ?? null;
}

/**
 * Whether cancelling the market's fiscal documents is something the product can do there, for
 * coverage. The most demanding of the market's routes counts. `detail` is read by a person choosing
 * the product: how it is done, in the market's own words, or nothing — never the name of a route.
 */
export function cancellationCoverageFor(countryCode: string | null | undefined): { implemented: boolean; detail?: string } {
  const policy = marketFor(countryCode).documents.cancellation;
  if (!policy) return { implemented: true };
  if ([policy.traditional, policy.electronic].some((route) => route.kind === 'AUTHORITY_EVENT')) {
    return { implemented: false, detail: fiscalAuthorityOf(countryCode) };
  }
  return { implemented: true, detail: policy.howItIsDone };
}

/**
 * The authority's code for the reason a note carries — the DGII's `CodigoModificacion`, and each
 * other authority's own — or null where the market writes none on a note. The document stores the
 * canonical reason; this is the only place it becomes one market's code.
 */
export function adjustmentCodeFor(
  countryCode: string | null | undefined,
  reason: AdjustmentReason | null | undefined,
  purpose: 'CREDIT_NOTE' | 'DEBIT_NOTE',
): string | null {
  if (!reason) return null;
  const codes = marketFor(countryCode).documents.adjustmentCodes;
  const catalogue = purpose === 'CREDIT_NOTE' ? codes?.creditNote : codes?.debitNote;
  // Indexed as a plain record because the reason is canonical and the catalogue is per kind: a
  // reason that belongs to the other kind of note has no code here, and answering null is how the
  // regime comes to refuse it rather than write a code from the wrong catalogue.
  return (catalogue as Readonly<Record<string, string | undefined>> | null | undefined)?.[reason] ?? null;
}

/**
 * The authority's code for what the receiver of a document answered about it, or null where this
 * market's authority asks the receiver nothing.
 */
export function counterpartyVerdictCodeFor(
  countryCode: string | null | undefined,
  verdict: CounterpartyVerdictValue | null | undefined,
): string | null {
  if (!verdict) return null;
  return marketFor(countryCode).documents.counterpartyVerdictCodes?.[verdict] ?? null;
}

/**
 * What the market asks of a till's receipt (`MarketNumbering.tillReceiptRequired`), and the types
 * each receipt is drawn as, the electronic one first. A market whose till hands out no receipt
 * requires none.
 */
export function tillReceiptPolicyOf(countryCode: string | null | undefined): TillReceiptPolicy {
  const numbering = marketFor(countryCode).documents.numbering;
  const declared = (...types: Array<string | undefined>) => types.filter((type): type is string => Boolean(type));
  const types = declared(numbering.electronicTillReceiptType, numbering.tillReceiptType);
  return {
    required: numbering.tillReceiptRequired === true && types.length > 0,
    types,
    taxpayerTypes: declared(numbering.electronicTaxpayerTillReceiptType, numbering.taxpayerTillReceiptType),
  };
}

/** The authority's name, for messages: the market's own (`fiscalAuthority`), or the code itself. */
export function fiscalAuthorityOf(countryCode: string | null | undefined): string {
  return knownMarket(countryCode)?.profile.fiscalAuthority ?? normalizeMarketCode(countryCode);
}

/**
 * How the market treats a delivery free of charge, where the product has examined it; null where
 * it has not, and the product offers none (audit 2026-12-13, F-07).
 */
export function gratuitousTransferOf(countryCode: string | null | undefined): MarketGratuitousTransfer | null {
  return knownMarket(countryCode)?.documents.gratuitousTransfer ?? null;
}
