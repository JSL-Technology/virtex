import { siiRut } from './sii-rut';
import { strictDocument } from './sii-soap';

/**
 * What the SII is asked about one DTE by (`QueryEstDte`): its type and folio, the day it was issued,
 * its total and its buyer — read from the DTE as it was sealed and sent, never rebuilt from the
 * invoice. The SII answers «the data match» (`DOK`) against what it received, so the question must be
 * asked with exactly that.
 */
export interface SiiDteFacts {
  documentType: string;
  folio: number;
  /** `FchEmis`, `YYYY-MM-DD`. */
  issueDate: string;
  /** `RUTEmisor`, `12345678-9`. */
  issuerRut: string;
  /** `RUTRecep`, `12345678-9`. */
  buyerRut: string;
  /** `MntTotal`, whole pesos. */
  total: number;
}

/** The facts of a DTE this product wrote; refused when it is not one, or lacks one of them. */
export function dteFacts(dte: string): SiiDteFacts {
  const root = strictDocument(dte).documentElement;
  if (root.localName !== 'DTE')
    throw new Error(`Not a DTE: its root is ${root.localName}.`);
  const header = Array.from(root.getElementsByTagName('Encabezado'))[0];
  if (!header) throw new Error('The DTE has no Encabezado.');
  const text = (name: string): string => {
    const value = Array.from(
      header.getElementsByTagName(name),
    )[0]?.textContent?.trim();
    if (!value) throw new Error(`The DTE has no ${name}.`);
    return value;
  };
  const documentType = text('TipoDTE');
  const folio = Number(text('Folio'));
  const issueDate = text('FchEmis');
  const total = Number(text('MntTotal'));
  const issuerRut = siiRut(text('RUTEmisor'));
  const buyerRut = siiRut(text('RUTRecep'));
  if (!/^\d{2,3}$/.test(documentType))
    throw new Error(`Not a DTE type: ${documentType}.`);
  if (!Number.isSafeInteger(folio) || folio < 1)
    throw new Error('The DTE has no folio.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate))
    throw new Error(`Not an issue date: ${issueDate}.`);
  if (!Number.isSafeInteger(total) || total < 0)
    throw new Error('The DTE has no whole-peso total.');
  if (!issuerRut || !buyerRut)
    throw new Error('The DTE has no issuer or buyer RUT.');
  return { documentType, folio, issueDate, issuerRut, buyerRut, total };
}
