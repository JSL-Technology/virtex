import { TaxpayerType } from '@virtex/shared/types';

/** The buyer's identifier as a document froze it, with the kind of document it is where known. */
export interface BuyerIdentity {
  taxId: string | null | undefined;
  /** The identity-document catalogue's code (`RNC`, `CEDULA`, `PASSPORT`, `FOREIGN_TAX_ID`). */
  documentType: string | null | undefined;
  /** The country that issued it, `XX` for a document no single state issues. */
  documentCountry: string | null | undefined;
  /** The customer's fiscal classification, for a document drafted before the kind was frozen. */
  taxpayerType?: TaxpayerType | string | null;
}

/** How the e-CF names the buyer: exactly one of the two, or neither. */
export interface DgiiBuyerIdentification {
  rnc?: string;
  identificadorExtranjero?: string;
}

/** The country whose RNC and cédula `RNCComprador` holds. */
const DOMINICAN = 'DO';

/**
 * `RNCComprador` for a Dominican RNC or cédula, `IdentificadorExtranjero` for anything else (QA-04).
 *
 * *Formato e-CF* v1.0, notas 5, 7 y 8: a buyer without RNC or cédula, because they are foreign, is
 * identified in `IdentificadorExtranjero`, and `RNCComprador` then stays empty. The adapter used to
 * strip every identifier to its digits and send it as an RNC, so a passport `X1234567` travelled as
 * `RNCComprador` `1234567`, which the schema refuses (`[0-9]{11}|[0-9]{9}`): no export to a foreign
 * buyer could be issued.
 *
 * The kind is the one the document froze beside the number. A document drafted before it was has
 * only the number, and is judged as the number reads: a foreign customer, or an identifier with a
 * letter in it, is not an RNC.
 */
export function dgiiBuyerIdentification(buyer: BuyerIdentity): DgiiBuyerIdentification {
  const raw = (buyer.taxId ?? '').trim();
  if (!raw) return {};
  if (isDominican(buyer, raw)) {
    const digits = raw.replace(/\D/g, '');
    return digits ? { rnc: digits } : {};
  }
  // As stored: the catalogue's canonical form already removed what is not part of the number. A
  // legacy value keeps its letters and digits, the only characters an identifier is made of.
  const identifier = raw.toUpperCase().replace(/[^0-9A-ZÑ]/g, '');
  return identifier ? { identificadorExtranjero: identifier } : {};
}

function isDominican(buyer: BuyerIdentity, raw: string): boolean {
  const country = buyer.documentCountry?.trim().toUpperCase();
  if (buyer.documentType && country) return country === DOMINICAN;
  if (buyer.taxpayerType === TaxpayerType.FOREIGN) return false;
  return !/[A-Za-z]/.test(raw);
}

/**
 * The buyer's country by the name `PaisComprador` takes (Alfa60: letters only), in Spanish as the
 * DGII writes. Null for a code no name is known for, or a name the schema's pattern would refuse
 * (`RAE de Hong Kong (China)`): the element is optional, and a wrong one is worse than none.
 */
export function dgiiCountryName(code: string | null | undefined): string | null {
  const iso = (code ?? '').trim().toUpperCase();
  // ISO 3166-1 leaves AA, QM–QZ, XA–XZ and ZZ to private use (`XX` is the catalogue's own): they
  // name no country.
  if (!/^[A-Z]{2}$/.test(iso) || /^(?:AA|Q[M-Z]|X[A-Z]|ZZ)$/.test(iso)) return null;
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames(['es'], { type: 'region', fallback: 'none' }).of(iso);
  } catch {
    return null;
  }
  if (!name || Array.from(name).length > 60) return null;
  return COUNTRY_NAME.test(name) ? name : null;
}

/** The schema's `Alfa60Type` pattern, anchored as XSD patterns are. */
const COUNTRY_NAME = /^(?:\D[^0-9]+[a-zA-ZñÑáéíóúÁÉÍÓÚ])$/;
