import { createHash, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { API_KEY_PREFIX } from '../../security/ports/api-key-authenticator.port';

/**
 * The text of an API key: `vtxk_` + company (22) + secret (43) + checksum (6), in base62.
 *
 * - The prefix says whose key it is wherever it leaks, which is what a secret scanner matches on.
 * - The company travels in it so that a key is looked up inside its own company's row-level
 *   context. Without it the table would have to be readable across companies, one more exception to
 *   the isolation every other table keeps. It is an identifier, not a secret, and it grants nothing:
 *   a key forged for another company finds no row there.
 * - The secret is 256 random bits, so a plain SHA-256 is what the database keeps: there is no
 *   dictionary to try, and a slow hash would only slow down every request.
 * - The checksum refuses a mistyped or truncated key without asking the database.
 */
const COMPANY_LENGTH = 22;
const SECRET_LENGTH = 43;
const CHECKSUM_LENGTH = 6;
const SHAPE = new RegExp(`^${API_KEY_PREFIX}([0-9A-Za-z]{${COMPANY_LENGTH}})([0-9A-Za-z]{${SECRET_LENGTH}})([0-9A-Za-z]{${CHECKSUM_LENGTH}})$`);
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export interface MintedApiKey {
  /** Shown once, never stored. */
  token: string;
  hash: string;
  /** Its last four characters, to tell one key from another on screen. */
  hint: string;
}

export function mintApiKey(organizationId: string): MintedApiKey {
  const body =
    encode(BigInt(`0x${organizationId.replace(/-/g, '')}`), COMPANY_LENGTH) +
    encode(BigInt(`0x${randomBytes(32).toString('hex')}`), SECRET_LENGTH);
  const token = API_KEY_PREFIX + body + checksum(body);
  return { token, hash: hashOf(token), hint: token.slice(-4) };
}

/** The company a well-formed key names and the hash to look it up by; null for anything else. */
export function readApiKey(token: string): { organizationId: string; hash: string } | null {
  const [, company, secret, sum] = SHAPE.exec(token) ?? [];
  if (!company || checksum(company + secret) !== sum) return null;
  const hex = decode(company).toString(16).padStart(32, '0');
  if (hex.length !== 32) return null;
  return { organizationId: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), hash: hashOf(token) };
}

function hashOf(token: string): string {
  // codeql[js/insufficient-password-hash] 256 random bits, not a password: see above.
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function checksum(body: string): string {
  return encode(BigInt(crc32(body)), CHECKSUM_LENGTH);
}

function encode(value: bigint, length: number): string {
  let text = '';
  for (let rest = value; text.length < length; rest /= 62n) text = ALPHABET[Number(rest % 62n)] + text;
  return text;
}

function decode(text: string): bigint {
  return [...text].reduce((value, character) => value * 62n + BigInt(ALPHABET.indexOf(character)), 0n);
}
