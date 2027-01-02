import { randomInt } from 'node:crypto';
import { InternalServerError } from '../../../i18n/localized.exception';

/**
 * The `cNF` of an NF-e: eight digits, part of the chave de acesso, which the issuer draws for each
 * document so that nobody can compute the key of an NF-e from its number (MOC 7.0, Anexo I, B03).
 *
 * It was a setting: one eight-digit code the company typed once, in every NF-e it ever issued. So the
 * key of the next NF-e was the key of the last one with its number moved on, and the code in the
 * product's own tests (`12345678`) is one the SEFAZ refuses outright.
 *
 * ## The rule (B03-10, rejeição 897)
 *
 * `cNF` is not a digit repeated eight times (`00000000` … `99999999`). It is not one of the ten runs
 * of consecutive digits the rule lists (`12345678`, `23456789` … `01234567`). And it is not the
 * document's own number, `nNF` (NT 2019.001).
 *
 * ## Drawn once
 *
 * The code is drawn when the document is built, and the document sealed with it is the one stored
 * and sent again on every retry (`NfeRegimeAdapter.restoreSealed`). A document built again would
 * carry another key, and the SEFAZ holds the first (rejeição 539, duplicidade com diferença na chave).
 */

/** The ten runs B03-10 lists by name, each eight consecutive digits, wrapping from 9 to 0. */
const RUNS: ReadonlySet<string> = new Set(
  Array.from({ length: 10 }, (_, start) =>
    Array.from({ length: 8 }, (_, offset) =>
      String((start + offset) % 10),
    ).join(''),
  ),
);

/**
 * Why `code` cannot be the `cNF` of the NF-e numbered `documentNumber`, by the rule's own terms, or
 * null when it can.
 */
export function nfeNumericCodeProblem(
  code: string,
  documentNumber: number,
):
  | 'format'
  | 'repeated-digit'
  | 'consecutive-digits'
  | 'document-number'
  | null {
  if (!/^\d{8}$/.test(code)) return 'format';
  if (/^(\d)\1{7}$/.test(code)) return 'repeated-digit';
  if (RUNS.has(code)) return 'consecutive-digits';
  if (Number(code) === documentNumber) return 'document-number';
  return null;
}

/**
 * A uniform generator refuses 21 values of 10⁸: drawing this many in a row is a generator that is
 * not random, and a fault to report rather than a loop that never ends.
 */
const DRAWS = 16;

/**
 * A `cNF` for the NF-e numbered `documentNumber`: eight digits from the operating system's
 * cryptographic generator, drawn again in the rare case the rule refuses them (20 values of 10⁸
 * and the number itself).
 *
 * @param draw a uniform integer in `[0, bound)`; the cryptographic generator unless a test fixes it.
 * @throws InternalServerError when `DRAWS` draws in a row are all refused.
 */
export function drawNfeNumericCode(
  documentNumber: number,
  draw: (bound: number) => number = randomInt,
): string {
  for (let attempt = 0; attempt < DRAWS; attempt++) {
    const code = String(draw(100_000_000)).padStart(8, '0');
    if (nfeNumericCodeProblem(code, documentNumber) === null) return code;
  }
  throw new InternalServerError('einvoicing.br.numeric_code_not_drawn', {
    draws: DRAWS,
  });
}
