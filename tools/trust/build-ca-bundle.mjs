#!/usr/bin/env node
/**
 * Builds the trust store of a market's signing certificates from its authority's Trusted List
 * (audit 2026-12-12, N-05).
 *
 * `SIGNING_TRUSTED_CA_BUNDLE_<CC>` must name a PEM file with the certification authorities the
 * market accepts; without it no tenant can load a signing certificate and no received document's
 * signature is accepted (fail closed, `certificate-trust.ts`). The product did not say which
 * authorities those are, where to get them or how to keep them current. For the Dominican Republic
 * the answer is INDOTEL's Trusted List — the «Lista Electrónica de Confianza», ETSI TS 119 612,
 * signed by INDOTEL and published at https://tsl.indotel.gob.do/ — and this script turns it into
 * the bundle:
 *
 *   1. Reads the list (a file, or the published URL).
 *   2. Verifies its XML signature, and — with `--signer-sha256` — that INDOTEL's own certificate
 *      signed it. A list whose signature does not verify is never used.
 *   3. Refuses a list past its `NextUpdate` (stale) unless `--allow-stale`.
 *   4. Takes the certificate of every qualified certificate-issuing service (`Svctype/CA/QC`) whose
 *      status is granted, keeps those that are CA certificates in force, and drops duplicates.
 *   5. Writes the PEM bundle — each certificate preceded by who it is — and a JSON manifest with
 *      the list's sequence number, dates, signer and each certificate's SHA-256, which is what a
 *      reviewer compares between two runs.
 *
 *   node tools/trust/build-ca-bundle.mjs --out /etc/virtex/trust/do-ca-bundle.pem \
 *        [--tsl https://applin.indotel.gob.do/tsl/tsl.xml | --tsl ./tsl.xml] \
 *        [--signer-sha256 <hex>] [--extra ./more-roots.pem] [--allow-stale]
 *
 * Run it on every deployment and at least monthly (the list announces its next update); the
 * application reports at boot the bundle it loaded and refuses production without one
 * (`config/signing-trust-store.ts`). Procedure: docs/operacion/almacen-ca-firma-RD.md.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import forge from 'node-forge';
import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';

const TSL_NS = 'http://uri.etsi.org/02231/v2#';
const DSIG_NS = 'http://www.w3.org/2000/09/xmldsig#';
const DEFAULT_TSL = 'https://applin.indotel.gob.do/tsl/tsl.xml';
const CA_QC = 'http://uri.etsi.org/TrstSvc/Svctype/CA/QC';

export function parseArgs(argv) {
  const args = { tsl: DEFAULT_TSL, out: null, manifest: null, signerSha256: null, extra: [], allowStale: false, now: new Date() };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} needs a value`);
      return next;
    };
    if (flag === '--tsl') args.tsl = value();
    else if (flag === '--out') args.out = value();
    else if (flag === '--manifest') args.manifest = value();
    else if (flag === '--signer-sha256') args.signerSha256 = value().replace(/[^0-9a-f]/gi, '').toLowerCase();
    else if (flag === '--extra') args.extra.push(value());
    else if (flag === '--allow-stale') args.allowStale = true;
    else if (flag === '--now') args.now = new Date(value());
    else throw new Error(`unknown option ${flag}`);
  }
  if (!args.out) throw new Error('--out <bundle.pem> is required');
  args.manifest ??= `${args.out.replace(/\.pem$/i, '')}.manifest.json`;
  return args;
}

async function readSource(source) {
  if (/^https:\/\//i.test(source)) {
    const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
    return response.text();
  }
  if (/^http:\/\//i.test(source)) throw new Error('the Trusted List is read over HTTPS only');
  return readFileSync(source, 'utf8');
}

const text = (node) => (node?.textContent ?? '').trim();
const children = (node, local, ns = TSL_NS) => (node ? Array.from(node.getElementsByTagNameNS(ns, local)) : []);
const first = (node, local, ns = TSL_NS) => children(node, local, ns)[0] ?? null;

export function sha256(der) {
  return createHash('sha256').update(Buffer.from(der, 'binary')).digest('hex');
}

function certificateOf(base64) {
  const der = forge.util.decode64(base64.replace(/\s+/g, ''));
  const cert = forge.pki.certificateFromAsn1(forge.asn1.fromDer(der));
  return { cert, der, pem: forge.pki.certificateToPem(cert) };
}

/** forge hands attribute values back as the raw UTF-8 bytes of the certificate: decode them. */
function utf8(value) {
  try {
    return forge.util.decodeUtf8(String(value));
  } catch {
    return String(value);
  }
}

function nameOf(attributes) {
  return attributes.map((a) => `${a.shortName ?? a.name ?? a.type}=${utf8(a.value)}`).join(', ');
}

function describe(cert) {
  return nameOf(cert.subject.attributes);
}

function isCa(cert) {
  const constraints = cert.getExtension('basicConstraints');
  return Boolean(constraints && constraints.cA);
}

/**
 * The list's signature, verified with the certificate it carries; and that certificate's SHA-256,
 * so the caller can hold it to the one INDOTEL publishes.
 */
export function verifyListSignature(xml, document) {
  const signature = first(document.documentElement, 'Signature', DSIG_NS);
  if (!signature) throw new Error('the Trusted List is not signed');
  const embedded = first(signature, 'X509Certificate', DSIG_NS);
  if (!embedded) throw new Error('the Trusted List signature carries no certificate');
  const signer = certificateOf(text(embedded));
  const verifier = new SignedXml({ publicCert: signer.pem });
  verifier.loadSignature(signature);
  let valid = false;
  try {
    valid = verifier.checkSignature(xml);
  } catch (error) {
    throw new Error(`the Trusted List signature does not verify: ${error.message}`);
  }
  if (!valid) throw new Error('the Trusted List signature does not verify');
  // The signature must cover the whole list, not a fragment of it.
  const rootId = document.documentElement.getAttribute('Id');
  const references = children(signature, 'Reference', DSIG_NS).map((ref) => ref.getAttribute('URI') ?? '');
  if (!references.some((uri) => uri === '' || (rootId && uri === `#${rootId}`))) {
    throw new Error('the Trusted List signature does not cover the list itself');
  }
  return { signerSha256: sha256(signer.der), signerSubject: describe(signer.cert), signerNotAfter: signer.cert.validity.notAfter };
}

/** Every granted qualified CA service's certificates, with who operates it. */
export function grantedAuthorities(document) {
  const found = [];
  for (const provider of children(document.documentElement, 'TrustServiceProvider')) {
    const tsp = text(first(first(provider, 'TSPName'), 'Name'));
    for (const service of children(provider, 'TSPService')) {
      const info = first(service, 'ServiceInformation');
      const type = text(first(info, 'ServiceTypeIdentifier'));
      const status = text(first(info, 'ServiceStatus'));
      if (type !== CA_QC) continue;
      // INDOTEL writes the bare word; ETSI writes a URI ending in /granted.
      if (!/(^|\/)granted$/i.test(status)) continue;
      const name = text(first(first(info, 'ServiceName'), 'Name'));
      for (const node of children(first(info, 'ServiceDigitalIdentity'), 'X509Certificate')) {
        found.push({ tsp, service: name, base64: text(node) });
      }
    }
  }
  return found;
}

export function buildBundle(xml, { now = new Date(), allowStale = false, signerSha256 = null, extraPem = [] } = {}) {
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  if (!document?.documentElement || document.documentElement.localName !== 'TrustServiceStatusList') {
    throw new Error('not an ETSI Trusted List (TrustServiceStatusList)');
  }
  const signature = verifyListSignature(xml, document);
  if (signerSha256 && signature.signerSha256 !== signerSha256) {
    throw new Error(`the Trusted List was signed by ${signature.signerSha256}, not the pinned ${signerSha256}`);
  }
  const scheme = first(document.documentElement, 'SchemeInformation');
  const sequence = text(first(scheme, 'TSLSequenceNumber'));
  const issued = text(first(scheme, 'ListIssueDateTime'));
  const nextUpdate = text(first(first(scheme, 'NextUpdate'), 'dateTime'));
  if (nextUpdate && Date.parse(nextUpdate) < now.getTime() && !allowStale) {
    throw new Error(`the Trusted List expired on ${nextUpdate}; get the current one (or pass --allow-stale)`);
  }

  const warnings = [];
  const seen = new Set();
  const entries = [];
  const consider = (source, base64OrPem) => {
    let parsed;
    try {
      parsed = base64OrPem.includes('BEGIN CERTIFICATE')
        ? (() => {
            const cert = forge.pki.certificateFromPem(base64OrPem);
            return { cert, der: forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), pem: forge.pki.certificateToPem(cert) };
          })()
        : certificateOf(base64OrPem);
    } catch (error) {
      warnings.push(`${source.tsp} / ${source.service}: unreadable certificate (${error.message})`);
      return;
    }
    const { cert, der, pem } = parsed;
    const fingerprint = sha256(der);
    if (seen.has(fingerprint)) return;
    if (!isCa(cert)) {
      warnings.push(`${source.tsp} / ${source.service}: not a CA certificate, left out (${describe(cert)})`);
      return;
    }
    if (cert.validity.notAfter.getTime() < now.getTime()) {
      warnings.push(`${source.tsp} / ${source.service}: expired on ${cert.validity.notAfter.toISOString()}, left out`);
      return;
    }
    seen.add(fingerprint);
    entries.push({
      tsp: source.tsp,
      service: source.service,
      subject: describe(cert),
      issuer: nameOf(cert.issuer.attributes),
      selfSigned: cert.isIssuer(cert),
      sha256: fingerprint,
      notBefore: cert.validity.notBefore.toISOString(),
      notAfter: cert.validity.notAfter.toISOString(),
      pem,
    });
  };
  for (const authority of grantedAuthorities(document)) consider(authority, authority.base64);
  for (const pem of extraPem) {
    for (const block of pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []) {
      consider({ tsp: 'extra', service: 'added with --extra' }, block);
    }
  }
  if (entries.length === 0) throw new Error('the Trusted List grants no qualified certificate authority in force');

  const header = [
    `# Trust store for signing certificates — generated by tools/trust/build-ca-bundle.mjs`,
    `# Source: ${scheme ? text(first(first(scheme, 'SchemeName'), 'Name')) : 'Trusted List'} — sequence ${sequence}, issued ${issued}, next update ${nextUpdate}`,
    `# Signed by: ${signature.signerSubject} (SHA-256 ${signature.signerSha256})`,
    `# ${entries.length} certificate authorities. Do not edit by hand: regenerate.`,
    '',
  ].join('\n');
  const body = entries
    .map((e) => [`# ${e.tsp} — ${e.service}`, `# ${e.subject}`, `# SHA-256 ${e.sha256} · until ${e.notAfter}`, e.pem.trim(), ''].join('\n'))
    .join('\n');
  const manifest = {
    generatedAt: now.toISOString(),
    source: { sequence, issued, nextUpdate, signerSha256: signature.signerSha256, signerSubject: signature.signerSubject },
    certificates: entries.map(({ pem: _pem, ...rest }) => rest),
    warnings,
  };
  return { pem: `${header}\n${body}`, manifest, warnings };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const xml = await readSource(args.tsl);
  const extraPem = args.extra.map((path) => readFileSync(path, 'utf8'));
  const { pem, manifest, warnings } = buildBundle(xml, { now: args.now, allowStale: args.allowStale, signerSha256: args.signerSha256, extraPem });
  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, pem, { mode: 0o644 });
  writeFileSync(args.manifest, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
  for (const warning of warnings) console.warn(`  ! ${warning}`);
  console.log(`✓ ${manifest.certificates.length} certificate authorities → ${args.out}`);
  console.log(`  list sequence ${manifest.source.sequence}, next update ${manifest.source.nextUpdate}`);
  console.log(`  signed by ${manifest.source.signerSubject}`);
  console.log(`  signer SHA-256 ${manifest.source.signerSha256}${args.signerSha256 ? ' (pinned ✓)' : ' — compare it with INDOTEL’s and pass --signer-sha256 next time'}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  });
}
