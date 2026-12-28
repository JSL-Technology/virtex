/**
 * Which addresses the server never connects to when somebody else chose them.
 *
 * Four places had their own answer: the one that connects, the editor of workflows, the extensions and
 * the geolocation. The editor's took as good an address of the cloud's metadata service that was
 * refused, without a word in the editor, when the workflow ran; the extensions looked the name up and
 * pinned the connection their own way (audit of 27-dic-2026, FU-46).
 *
 * Caught: a list of special ranges, or the classification of an address, outside `common/net`; and a
 * connection opened with Node's own client, which is one that nobody checks.
 */
export const rule = {
  id: 'outbound-addresses',
  owner: '`isBlockedAddress` and `leadsInside` (`common/net/outbound-address.ts`), and `requestPublicAddress` to connect',
  roots: ['apps/backend/api/src'],
  extensions: ['.ts'],
  // What an operator may write in a variable is explained with examples of private networks.
  outside: [/\/common\/net\//, /\/config\/variables\//, /\/database\/migrations\//],
  pending: {},
  patterns: [
    { pattern: /\b(?:169\\*\.254|192\\*\.168|172\\*\.(?:1[67]|31)|100\\*\.64)\b/g, what: 'names a private range', use: '`isBlockedAddress(address)`, or `leadsInside(url)`' },
    { pattern: /=== (?:169 && \w+ === 254|192 && \w+ === 168|172 && \w+ >= 16)\b/g, what: 'recognises a private range', use: '`isBlockedAddress(address)`, or `leadsInside(url)`' },
    { pattern: /\bnew BlockList\(/g, what: 'keeps a list of addresses', use: '`isBlockedAddress(address)`' },
    { pattern: /\.range\(\)/g, what: 'classifies an address', use: '`isBlockedAddress(address)`' },
    { pattern: /\bimport (?:\* as \w+|\w+|\{[^}]*\b(?:get|request|lookup)\b[^}]*\}) from '(?:node:)?(?:https?|dns|dns\/promises)'/g, what: 'connects, or looks a name up, on its own', use: '`requestPublicAddress(url, …)`' },
  ],
};
