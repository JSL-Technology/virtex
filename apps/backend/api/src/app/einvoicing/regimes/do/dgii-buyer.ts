/**
 * The buyer's identifier as the document froze it: the number and the document it is, together
 * (`CK_invoices_customer_tax_id_document`, `CK_pos_sales_customer_tax_id_document`), or null for a
 * buyer the document names by no number.
 */
export type BuyerIdentity = {
  taxId: string;
  /** The identity-document catalogue's code (`RNC`, `CEDULA`, `PASSPORT`, `FOREIGN_TAX_ID`). */
  documentType: string;
  /** The country that issued it, `XX` for a document no single state issues. */
  documentCountry: string;
} | null;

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
 * Which element is the document's: a Dominican one is an RNC or a cédula, any other is foreign.
 * The number is never judged by its shape (L-8b): a foreign identifier made only of digits is not an
 * RNC, and every number a document stores says which document it is.
 */
export function dgiiBuyerIdentification(buyer: BuyerIdentity): DgiiBuyerIdentification {
  if (!buyer) return {};
  if (buyer.documentCountry.trim().toUpperCase() === DOMINICAN) {
    return { rnc: buyer.taxId.replace(/\D/g, '') };
  }
  // In the letters and digits the element is written in: the catalogue's canonical form of these
  // documents is already that, and `&` (kept by it for Mexico's RFC) is no part of a foreign one.
  return { identificadorExtranjero: buyer.taxId.toUpperCase().replace(/[^0-9A-ZÑ]/g, '') };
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
