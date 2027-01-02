/**
 * The ISO-8859-1 bytes of a text: one byte per character, for a document that declares that
 * encoding.
 *
 * `Buffer.from(text, 'latin1')` alone is not that. A character above U+00FF has no byte in
 * ISO-8859-1, and Node writes the low byte of its code instead, without a word: a «€» (U+20AC)
 * becomes «¬» (0xAC). What was signed, validated or sent would not be the text. So a character
 * ISO-8859-1 does not have is refused, and its code point is named.
 */
export function latin1Bytes(text: string): Buffer {
  for (const character of text) {
    const code = character.codePointAt(0) as number;
    if (code > 0xff) {
      throw new Error(
        `The text has a character ISO-8859-1 does not have (U+${code.toString(16).toUpperCase().padStart(4, '0')}).`,
      );
    }
  }
  return Buffer.from(text, 'latin1');
}
