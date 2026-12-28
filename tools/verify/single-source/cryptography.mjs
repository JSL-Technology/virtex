/**
 * How the server digests, compares, seals and derives keys.
 *
 * Node's primitives were called in forty files, and each one decided alone what they leave open. One
 * column was written in two forms that could not read each other. A stored value did not say which
 * secret had sealed it, so changing the secret as the guide said left every identity document and bank
 * account unreadable. A comparison in constant time was written twelve times, and what a log said of
 * an address was a plain digest that anybody can compute for every address there is (audit of
 * 27-dic-2026, FU-38 and FU-40).
 *
 * The folder that answers it is `common/security`: `digests` (what something is, and whether it is the
 * secret), `tokens`, `aead` and `keys` (what a protocol of ours seals with a key of its own), and
 * `sealed-values`, which is what the database keeps. What a person looks like in a log is
 * `personal-traces`.
 *
 * Caught, outside it: Node's primitives. A protocol that demands another one says which with
 * `cryptography-allow`. The browser and the till have WebCrypto instead, and no secret of the server.
 */
const ACCOUNTING = 'in the Accounting work';

export const rule = {
  id: 'cryptography',
  owner: 'the pieces of `common/security` (`digests`, `tokens`, `aead`, `keys`, `sealed-values`, `personal-traces`)',
  roots: ['apps/backend/api/src'],
  extensions: ['.ts'],
  outside: [/\/common\/security\//, /\/database\/migrations\//],
  pending: {
    'apps/backend/api/src/app/journal-entries/entry-request-key.ts': ACCOUNTING,
    'apps/backend/api/src/app/journal-entries/opening-balances-data-transfer.provider.ts': ACCOUNTING,
    'apps/backend/api/src/app/reconciliation/reconciliation.service.ts': ACCOUNTING,
  },
  patterns: [
    { pattern: /\bcreateHash\(/g, what: 'digests by hand', use: '`contentDigest`; `tokenDigest` for a token; `fingerprint` for what a log says of a person' },
    { pattern: /\bcreateHmac\(/g, what: 'signs with a key by hand', use: '`mac(key, …parts)`' },
    { pattern: /\btimingSafeEqual\(/g, what: 'compares a secret by hand', use: '`sameSecret(presented, secret)`' },
    { pattern: /\b(?:scrypt|hkdf|pbkdf2)(?:Sync)?\(/g, what: 'derives a key by hand', use: '`keyLabelled` or `stretchedKey`; `SealedValues` for what the database keeps' },
    { pattern: /\bcreate(?:C|Dec)ipheriv\(/g, what: 'encrypts by hand', use: '`SealedValues` for what the database keeps; `encryptWith` for a protocol with a key of its own' },
  ],
};
