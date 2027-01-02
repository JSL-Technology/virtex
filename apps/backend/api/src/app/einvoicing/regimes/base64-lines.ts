/** The longest line a base64 value is written in (RFC 2045, §6.8). */
export const BASE64_LINE_LENGTH = 76;

/**
 * A base64 value in lines of at most 76 characters, joined by a line feed.
 *
 * The SII asks for it in every base64 field of what it receives — the timbre's `FRMT`, the
 * signature's value, the key's modulus and the certificate (Instructivo Técnico, A.2.4: «se
 * imprimen a lo más 76 caracteres por línea»; A.3.1: «de acuerdo al estándar estas líneas deben
 * tener un máximo de 76 caracteres»). A base64 value means the same whatever line feeds it carries:
 * RFC 2045 decoding and XML Schema's `base64Binary` both ignore them, so the lines change how it is
 * written, never what it says.
 *
 * Refuses anything that is not unbroken base64 to begin with: a value already wrapped, or not
 * base64 at all, is a bug upstream, and wrapping it again would hide it.
 */
export function base64Lines(value: string): string {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error('base64Lines expects one unbroken base64 value.');
  }
  return (
    value.match(new RegExp(`.{1,${BASE64_LINE_LENGTH}}`, 'g')) as string[]
  ).join('\n');
}
