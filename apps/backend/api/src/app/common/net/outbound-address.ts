import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup, LookupAddress } from 'node:dns';
import { Agent as HttpsAgent } from 'node:https';

/**
 * Outbound requests to an address a tenant chose, without reaching inside the deployment.
 *
 * Moved here from the workflow engine's webhook guard so every feature that calls a
 * tenant-configured URL — a workflow webhook, a fiscal authority or PAC endpoint — refuses the same
 * addresses (loopback, private, link-local and cloud metadata, CGNAT, multicast, reserved) with one
 * implementation instead of one per feature.
 */

const REFUSED_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT, and one cloud's metadata service
  ['127.0.0.0', 8],
  ['168.63.129.16', 32], // a public address one cloud answers from inside every machine
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relays, withdrawn
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 3], // multicast, reserved, broadcast
] as const;

/** Within the public range, those that carry an IPv4 address inside, or lead nowhere. */
const REFUSED_V6 = [
  ['2001::', 23], // Teredo and other protocol assignments
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['3fff::', 20], // documentation
] as const;

const refused = new BlockList();
for (const [net, prefix] of REFUSED_V4) refused.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of REFUSED_V6) refused.addSubnet(net, prefix, 'ipv6');

/** The only IPv6 range assigned for public use; everything outside it is refused unnamed. */
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const mappedV4 = new BlockList();
mappedV4.addSubnet('::ffff:0:0', 96, 'ipv6');

/**
 * True for any address a tenant must never reach from the server.
 *
 * Compared as numbers, never as text: an address has many spellings, and a URL rewrites the one it
 * is given. `[::ffff:169.254.169.254]` becomes `[::ffff:a9fe:a9fe]`, which the pattern that stood
 * here did not recognise as the metadata service it is (audit 2026-12-18, R-16).
 */
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return refused.check(address, 'ipv4');
  // An IPv4 address written as IPv6 is checked by the IPv4 rules, which Node applies to it.
  if (version === 6) return refused.check(address, 'ipv6') || !(publicV6.check(address, 'ipv6') || mappedV4.check(address, 'ipv6'));
  return true;
}

/** The host of an address, as it is looked up or compared: an IPv6 one comes in brackets, and a name may end in a dot. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
}

/** Names that lead somewhere only from inside: this machine and the network it is in (RFC 6761, RFC 6762, RFC 9476). */
const INTERNAL_NAME = /(?:^|\.)(?:localhost|local|internal)$/;

/**
 * Whether an address, as written, leads inside the deployment: what can be told while somebody
 * types it, without asking for the name. Of any other name nothing is known until the connection
 * asks for it, and there {@link guardedLookup} decides.
 */
export function leadsInside(url: URL): boolean {
  const host = hostOf(url);
  return isIP(host) ? isBlockedAddress(host) : INTERNAL_NAME.test(host);
}

/**
 * A DNS lookup that refuses blocked addresses at CONNECT time.
 *
 * Checking the name once when a URL is saved is not enough: the name can be re-pointed afterwards,
 * or answer differently on the next lookup (DNS rebinding). Using this as the agent's `lookup`
 * means the address actually connected to is the address that was checked.
 */
export function guardedLookup(
  hostname: string,
  options: object,
  callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  dnsLookup(hostname, { ...(options as object), all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const list = addresses as LookupAddress[];
    const blocked = list.find((entry) => isBlockedAddress(entry.address));
    if (!list.length || blocked) {
      const refusal = Object.assign(new Error(`Refused to connect to ${hostname}: not a public address`), { code: 'EADDRNOTPUBLIC' });
      return callback(refusal, []);
    }
    const wantsAll = Boolean((options as { all?: boolean }).all);
    return wantsAll ? callback(null, list) : callback(null, list[0].address, list[0].family);
  });
}

/** An HTTPS agent whose every connection goes through {@link guardedLookup}. */
export function publicOnlyHttpsAgent(): HttpsAgent {
  return new HttpsAgent({ lookup: guardedLookup as never, keepAlive: true, maxSockets: 16 });
}

export type EndpointRejection = 'invalid_url' | 'scheme_not_allowed' | 'credentials_in_url' | 'port_not_allowed' | 'too_long' | 'host_unresolvable' | 'private_address';

/**
 * A URL the server may POST a tenant's documents to: HTTPS, on 443 or 8443, no credentials in the
 * URL, at most 512 characters, and resolving only to public addresses. `null` when acceptable.
 */
export async function checkPublicHttpsEndpoint(raw: string): Promise<EndpointRejection | null> {
  if (raw.length > 512) return 'too_long';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'invalid_url';
  }
  if (url.protocol !== 'https:') return 'scheme_not_allowed';
  if (url.username || url.password) return 'credentials_in_url';
  if (!['', '443', '8443'].includes(url.port)) return 'port_not_allowed';
  const host = hostOf(url);
  if (isIP(host)) return isBlockedAddress(host) ? 'private_address' : null;
  const addresses = await new Promise<LookupAddress[] | null>((resolve) =>
    dnsLookup(host, { all: true, verbatim: true }, (error, list) => resolve(error ? null : (list as LookupAddress[]))),
  );
  if (!addresses || addresses.length === 0) return 'host_unresolvable';
  return addresses.some((entry) => isBlockedAddress(entry.address)) ? 'private_address' : null;
}
