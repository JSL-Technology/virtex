import { siiRut } from './sii-rut';

/**
 * The SII's own RUT: the receptor of every envío made to the SII, as opposed to one made to a buyer
 * (Instructivo Técnico, A.3.3, `RutReceptor`).
 */
export const SII_RUT = '60803000-K';

/** The `ID` of the envío's `SetDTE`, the element its signature covers. */
export const SII_ENVELOPE_ID = 'SetDoc';

/** What the SII authorised the company with: `FchResol` and `NroResol` of the carátula. */
export interface SiiIssuerResolution {
  /** `NroResol`: up to six digits (`NroResolType`). */
  number: number;
  /** `FchResol`: `YYYY-MM-DD`. */
  date: string;
}

export interface SiiEnvelopeInput {
  /** `RutEmisor`: the company whose DTE these are. */
  issuerRut: string;
  /** `RutEnvia`: the person whose certificate signs the envío, which the SII authenticates. */
  senderRut: string;
  resolution: SiiIssuerResolution;
  /** `TmstFirmaEnv`: when the envío is signed, on the company's clock, `YYYY-MM-DDTHH:MM:SS`. */
  signedAt: string;
  /** Each DTE, signed, as its builder and `XmlSignatureService.signSha1ById` wrote it. */
  documents: readonly { documentType: string; dte: string }[];
}

/** What the DTE builder writes first: the encoding on line 1, the DTE from line 2. */
const DTE_DECLARATION = '<?xml version="1.0" encoding="ISO-8859-1"?>\n';
/** `SubTotDTE` and `DTE` as `EnvioDTE_v10.xsd` bounds them. */
const MAX_TYPES = 20;
const MAX_DOCUMENTS = 2000;

/**
 * The `EnvioDTE` that carries DTE to the SII, unsigned (F-48): its signature covers `SetDTE` by its
 * `ID` and is added by `XmlSignatureService.signSha1ById`, appended to the root.
 *
 * Its first two lines are the ones the SII checks before anything else (Instructivo, A.3.1): the
 * encoding, and the root with its `schemaLocation`. The rest is one tag per line, like the DTE.
 *
 * Each DTE is written as it was signed, less its XML declaration — character for character,
 * because its signature and its timbre cover those characters; it is never parsed and written
 * again. The DTE declares the envío's namespaces itself (`SiiBuilder.build`), so its signature
 * verifies here as it did alone.
 *
 * The carátula's subtotals are counted from the documents, by type, in the order they first appear.
 * What would make an envío the SII cannot receive is refused here rather than sent: a RUT that is
 * not one, a DTE of another company or not of the type it is counted as, a document that is not a
 * DTE as the builder writes one, more types or documents than the schema takes.
 */
export function siiEnvelope(input: SiiEnvelopeInput): string {
  const issuerRut = requiredRut(input.issuerRut, 'RutEmisor');
  const senderRut = requiredRut(input.senderRut, 'RutEnvia');
  const { number, date } = input.resolution;
  if (!Number.isSafeInteger(number) || number < 0 || number > 999_999) {
    throw new Error(
      `NroResol must be a whole number of up to six digits; got ${number}.`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error(`FchResol must be YYYY-MM-DD; got "${date}".`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(input.signedAt)) {
    throw new Error(
      `TmstFirmaEnv must be YYYY-MM-DDTHH:MM:SS; got "${input.signedAt}".`,
    );
  }
  if (input.documents.length === 0 || input.documents.length > MAX_DOCUMENTS) {
    throw new Error(
      `An envío carries from 1 to ${MAX_DOCUMENTS} DTE; got ${input.documents.length}.`,
    );
  }

  const counts = new Map<string, number>();
  const bodies = input.documents.map(({ documentType, dte }, index) => {
    if (!/^\d{2,3}$/.test(documentType))
      throw new Error(`DTE ${index + 1} has no SII document type.`);
    if (
      !dte.startsWith(`${DTE_DECLARATION}<DTE `) ||
      dte.indexOf('<?xml', 1) !== -1
    ) {
      throw new Error(
        `DTE ${index + 1} is not a DTE as the SII builder writes one.`,
      );
    }
    if (!dte.includes(`<TipoDTE>${documentType}</TipoDTE>`))
      throw new Error(`DTE ${index + 1} is not of type ${documentType}.`);
    if (!dte.includes(`<RUTEmisor>${issuerRut}</RUTEmisor>`))
      throw new Error(`DTE ${index + 1} is not issued by ${issuerRut}.`);
    counts.set(documentType, (counts.get(documentType) ?? 0) + 1);
    return dte.slice(DTE_DECLARATION.length).trimEnd();
  });
  if (counts.size > MAX_TYPES)
    throw new Error(
      `An envío carries at most ${MAX_TYPES} document types; got ${counts.size}.`,
    );

  return [
    '<?xml version="1.0" encoding="ISO-8859-1"?>',
    '<EnvioDTE xmlns="http://www.sii.cl/SiiDte" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.sii.cl/SiiDte EnvioDTE_v10.xsd" version="1.0">',
    `<SetDTE ID="${SII_ENVELOPE_ID}">`,
    '<Caratula version="1.0">',
    `<RutEmisor>${issuerRut}</RutEmisor>`,
    `<RutEnvia>${senderRut}</RutEnvia>`,
    `<RutReceptor>${SII_RUT}</RutReceptor>`,
    `<FchResol>${date}</FchResol>`,
    `<NroResol>${number}</NroResol>`,
    `<TmstFirmaEnv>${input.signedAt}</TmstFirmaEnv>`,
    ...[...counts].flatMap(([type, count]) => [
      '<SubTotDTE>',
      `<TpoDTE>${type}</TpoDTE>`,
      `<NroDTE>${count}</NroDTE>`,
      '</SubTotDTE>',
    ]),
    '</Caratula>',
    ...bodies,
    '</SetDTE>',
    '</EnvioDTE>',
  ].join('\n');
}

function requiredRut(value: string, field: string): string {
  const rut = siiRut(value);
  if (!rut) throw new Error(`${field} is not a RUT: "${value}".`);
  return rut;
}
