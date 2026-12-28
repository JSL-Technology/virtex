import * as ipaddr from 'ipaddr.js';
import { processEnvironment } from '../../config/environment';
import { mac } from './digests';
import { keyLabelled } from './keys';

/**
 * How a person is written down in a log or in the audit trail: enough to follow them from one line
 * to the next, and not enough to know who they are.
 *
 * The same e-mail had two of these. Eight places shortened its digest to twelve characters, in
 * small letters; the ones that record each sign-in, to sixteen and as it was typed. After an
 * incident, the attempts of one person could not be put together (audit of 27-dic-2026, FU-38).
 * It was, besides, a plain digest: the addresses of the Internet and the telephones of a country
 * are few enough to digest them all and look each one up. This one needs the key.
 *
 * To find somebody in the logs: `npm run ops:fingerprint`.
 */
const LENGTH = 16;
const LABEL = 'virtex:personal-traces:v1';

let known: { secret: string; key: Buffer } | null = null;

function keyOf(secret: string): Buffer {
  if (known?.secret !== secret) known = { secret, key: keyLabelled(secret, LABEL) };
  return known.key;
}

export function fingerprintUnder(secret: string, value: string): string {
  return mac(keyOf(secret), value.trim().toLowerCase()).toString('hex').slice(0, LENGTH);
}

/** Of an e-mail, an IP address or a browser. Nothing for nothing, so that it does not look like somebody. */
export function fingerprint(value: string | null | undefined): string | undefined {
  return value?.trim() ? fingerprintUnder(processEnvironment().get('ENCRYPTION_SECRET'), value) : undefined;
}

/** Of a telephone, however it was written: only its digits count. */
export function phoneFingerprint(phone: string | null | undefined): string | undefined {
  return fingerprint(phone?.replace(/\D/g, ''));
}

/**
 * An IP address without the part that says which house: the network, as a person recognises it in
 * the list of their sessions («190.80.*.*»). What is not an address shows nothing of itself.
 */
export function maskedAddress(address: string | null | undefined): string | undefined {
  if (!address) return undefined;
  if (!ipaddr.isValid(address)) return '***';
  const parsed = ipaddr.parse(address);
  const network = ({ octets }: ipaddr.IPv4) => `${octets[0]}.${octets[1]}.*.*`;
  if (parsed instanceof ipaddr.IPv4) return network(parsed);
  if (parsed.isIPv4MappedAddress()) return `::ffff:${network(parsed.toIPv4Address())}`;
  return `${parsed.parts.slice(0, 3).map((part) => part.toString(16)).join(':')}:*:*:*:*:*`;
}

/** «m***a@example.com»: whoever knows the address recognises it. */
export function maskedEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  const name = email.slice(0, at);
  return `${name[0]}***${name.length > 2 ? name[name.length - 1] : ''}${email.slice(at)}`;
}
