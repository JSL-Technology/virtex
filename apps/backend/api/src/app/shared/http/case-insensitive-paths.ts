/**
 * Request paths whose spelling the product does not own.
 *
 * An authority that standardises the services a taxpayer exposes to its counterparties can also
 * require them to be matched without regard to case — the DGII's *Descripción Técnica Emisores
 * Electrónicos* does: «No ser sensibles a mayúsculas o minúsculas». The counterparty builds the URL
 * from the standard and its own habits (`/FE/Recepcion/api/ECF`), and a 404 there is a document
 * refused for a capital letter.
 *
 * Fastify matches case-sensitively, and switching that off for the whole API would make every
 * route ambiguous for no gain; this rewrites only an electronic receptor's paths, before routing,
 * to the lower case its routes are declared in. The query string is left as it came.
 */
const RECEPTOR_PATH = /\/einvoicing\/[a-z]{2}\/receptor\/[^/?#]+\/fe(?:\/|$)/i;

export function caseInsensitiveRoutePaths(url: string): string {
  const cut = url.search(/[?#]/);
  const path = cut < 0 ? url : url.slice(0, cut);
  if (!RECEPTOR_PATH.test(path)) return url;
  return path.toLowerCase() + (cut < 0 ? '' : url.slice(cut));
}
