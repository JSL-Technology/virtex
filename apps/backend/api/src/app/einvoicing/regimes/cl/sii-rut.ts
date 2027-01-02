/**
 * `12345678-9`: a RUT as the SII writes it in a DTE, in its timbre and in a CAF — the body, a
 * hyphen and the check character, without thousands dots (Instructivo Emisión DTE: «en formato
 * XXXXXXXX-X»). Null when the value holds no RUT at all.
 *
 * The company and its buyers keep a RUT in the market's canonical form, digits and `K`
 * (`markets/cl/identity.ts`); this is only how the SII's documents print it. One function, so the
 * DTE, the timbre and the check of a CAF against the company cannot write the same RUT two ways.
 */
export function siiRut(value: string | null | undefined): string | null {
  const characters = (value ?? '').toUpperCase().replace(/[^0-9K]/g, '');
  return characters.length >= 2
    ? `${characters.slice(0, -1)}-${characters.slice(-1)}`
    : null;
}

/**
 * A RUT's body, as a number without leading zeros, and its check character: how the SII's web
 * services and its upload form take a RUT, in two fields (`RutCompania` and `DvCompania`,
 * `rutSender` and `dvSender`). Refused when the value holds no RUT.
 */
export function siiRutParts(
  value: string | null | undefined,
): [string, string] {
  const rut = siiRut(value);
  if (!rut) throw new Error('A RUT is needed here, and the value holds none.');
  const [body, check] = rut.split('-');
  return [String(Number(body)), check];
}
