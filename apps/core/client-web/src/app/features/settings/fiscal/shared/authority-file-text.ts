/**
 * The text of an XML file an authority delivered, decoded by the encoding it is in (F-47).
 *
 * The SII's authorisation of folios carries the company's name, with its `Ñ` and its accents, in
 * ISO-8859-1, and the timbre carries that CAF byte for byte: a CAF read in the wrong encoding is a
 * CAF whose digest is not the SII's. The browser's `File.text()` always decodes UTF-8, and turns
 * every Latin-1 accent into U+FFFD — which the server refuses, but only after the person has
 * chosen the right file.
 *
 * The rule is XML's (Extensible Markup Language 1.0, §4.3.3): the encoding the prolog declares; with
 * none declared, UTF-8. A file that declares none and is not UTF-8 is read as ISO-8859-1, which is
 * how the SII delivers its files; every byte is a character there, so nothing is replaced. An
 * encoding other than those two is refused by name, not guessed at.
 */
export function authorityFileText(bytes: Uint8Array): string {
  const declared = declaredEncoding(bytes);
  if (declared === null) {
    const utf8 = strictUtf8(bytes);
    return utf8 ?? latin1(bytes);
  }
  if (declared === 'UTF-8') {
    const utf8 = strictUtf8(bytes);
    if (utf8 === null) throw new AuthorityFileEncodingError(declared);
    return utf8;
  }
  if (declared === 'ISO-8859-1' || declared === 'LATIN1') return latin1(bytes);
  throw new AuthorityFileEncodingError(declared);
}

/** The file declares an encoding this reader does not decode, or is not in the one it declares. */
export class AuthorityFileEncodingError extends Error {
  constructor(readonly encoding: string) {
    super(`The file is not readable as ${encoding}.`);
    this.name = 'AuthorityFileEncodingError';
  }
}

/** `encoding="…"` of the XML declaration, upper-cased, or null when there is none. */
function declaredEncoding(bytes: Uint8Array): string | null {
  // The declaration is ASCII in every encoding this reads, and at the very start of the file.
  const head = latin1(bytes.subarray(0, 200)).replace(/^\uFEFF|^ï»¿/, '');
  if (!head.startsWith('<?xml')) return null;
  const end = head.indexOf('?>');
  const declaration = end === -1 ? head : head.slice(0, end);
  const match = /encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(declaration);
  return match ? match[1].toUpperCase() : null;
}

function strictUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
      bytes,
    );
  } catch {
    // Not UTF-8: the caller decides what that means for this file.
    return null;
  }
}

/**
 * ISO-8859-1 exactly: each byte the code point of its value. Not `TextDecoder('iso-8859-1')`, which
 * the Encoding Standard maps to windows-1252 and which reads 0x80–0x9F as other characters.
 */
function latin1(bytes: Uint8Array): string {
  let text = '';
  for (let start = 0; start < bytes.length; start += 8192) {
    text += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return text;
}
