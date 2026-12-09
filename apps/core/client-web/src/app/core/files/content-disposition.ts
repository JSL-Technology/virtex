/**
 * The file name a `Content-Disposition` header carries (RFC 6266), or `null` when it names none.
 *
 * `filename*` (RFC 8187) wins over `filename`, wherever each stands in the header. Only
 * `filename*` can carry an exact name, with accents, `ñ` or quotes. `filename` holds only ASCII,
 * and the API sends both forms: `attachment; filename="Declaracion_2026.txt";
 * filename*=UTF-8''Declaraci%C3%B3n%202026.txt`. As RFC 6266 §4.3 asks, `filename` is used instead
 * when `filename*` is in a charset this reader does not know or does not decode.
 *
 * The name comes back exactly as the header sent it. Making it safe to save under is
 * `safeFileName`'s job.
 */
export function fileNameFromContentDisposition(header: string | null | undefined): string | null {
  const parameters = dispositionParameters(header ?? '');
  const extended = parameters.get('filename*');
  const exact = extended === undefined ? null : decodeExtendedValue(extended);
  if (exact) return exact;
  return parameters.get('filename') || null;
}

/**
 * The header's parameters by lower-case name. Each value is a token, or a quoted string with its
 * escapes undone, so a `;` or `"` inside the quotes stays part of the name. When a name repeats,
 * the first value counts.
 */
function dispositionParameters(header: string): Map<string, string> {
  const parameters = new Map<string, string>();
  // The disposition type (`attachment`, `inline`) comes before the first `;`. A header that
  // starts straight with a parameter has no type, and is read from the beginning.
  const firstSemicolon = header.indexOf(';');
  let position = firstSemicolon >= 0 && !header.slice(0, firstSemicolon).includes('=') ? firstSemicolon : 0;
  while (position < header.length) {
    while (position < header.length && (header[position] === ';' || isWhitespace(header[position]))) position++;
    const nameStart = position;
    while (position < header.length && header[position] !== '=' && header[position] !== ';') position++;
    const name = header.slice(nameStart, position).trim().toLowerCase();
    if (header[position] !== '=') continue; // A parameter without a value names nothing.
    position++;
    while (position < header.length && isWhitespace(header[position])) position++;

    let value = '';
    if (header[position] === '"') {
      position++;
      while (position < header.length && header[position] !== '"') {
        if (header[position] === '\\' && position + 1 < header.length) position++;
        value += header[position];
        position++;
      }
      // After the closing quote, anything up to the next `;` is malformed and ignored.
      while (position < header.length && header[position] !== ';') position++;
    } else {
      const valueStart = position;
      while (position < header.length && header[position] !== ';') position++;
      value = header.slice(valueStart, position).trim();
    }
    if (name && !parameters.has(name)) parameters.set(name, value);
  }
  return parameters;
}

function isWhitespace(char: string): boolean {
  return char === ' ' || char === '\t';
}

/**
 * The value of `filename*`, `charset'language'percent-encoded` (RFC 8187 §3.2.1), decoded.
 * Gives `null` for a charset other than UTF-8 or ISO-8859-1, which are the only two the RFC
 * requires a reader to know. Also `null` for an escape that does not decode, or a value that
 * decodes to nothing.
 */
function decodeExtendedValue(value: string): string | null {
  const parts = /^([A-Za-z0-9!#$%&+^_`{}~-]+)'[^']*'(.*)$/.exec(value.trim());
  if (!parts) return null;
  const [, charset, encoded] = parts;
  try {
    switch (charset.toLowerCase()) {
      case 'utf-8':
        return decodeURIComponent(encoded) || null;
      case 'iso-8859-1':
        // Each `%XX` is one byte, and in ISO-8859-1 a byte is the code point of the same number.
        if (/%(?![0-9A-Fa-f]{2})/.test(encoded)) return null;
        return encoded.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) || null;
      default:
        return null;
    }
  } catch {
    return null; // A malformed UTF-8 escape: the plain `filename` stands.
  }
}
