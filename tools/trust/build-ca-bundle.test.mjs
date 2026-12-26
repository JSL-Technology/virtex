/**
 * The trust-store builder against a Trusted List made and signed here (audit 2026-12-12, N-05):
 * which services it takes, and every reason it refuses a list.
 *
 *     node --test tools/trust/build-ca-bundle.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import forge from 'node-forge';
import { SignedXml } from 'xml-crypto';
import { buildBundle, parseArgs, sha256 } from './build-ca-bundle.mjs';

const NOW = new Date('2026-12-12T00:00:00Z');

function certificate({ cn, ca, keys = forge.pki.rsa.generateKeyPair(1024), issuer, notAfter = '2040-01-01T00:00:00Z' }) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = String(Math.floor(Math.random() * 1e9));
  cert.validity.notBefore = new Date('2025-01-01T00:00:00Z');
  cert.validity.notAfter = new Date(notAfter);
  cert.setSubject([{ name: 'commonName', value: cn }, { name: 'countryName', value: 'DO' }]);
  cert.setIssuer((issuer?.cert ?? cert).subject.attributes);
  cert.setExtensions([{ name: 'basicConstraints', cA: ca }]);
  cert.sign((issuer?.keys ?? keys).privateKey, forge.md.sha256.create());
  return { cert, keys, pem: forge.pki.certificateToPem(cert), b64: forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()) };
}

const root = certificate({ cn: 'Raíz Acreditada', ca: true });
const sub = certificate({ cn: 'Subordinada Acreditada', ca: true, issuer: root });
const withdrawn = certificate({ cn: 'Retirada', ca: true });
const expired = certificate({ cn: 'Vencida', ca: true, notAfter: '2026-01-01T00:00:00Z' });
const leaf = certificate({ cn: 'Sello de algo', ca: false });
const tsa = certificate({ cn: 'Sellado de tiempo', ca: true });
const operator = certificate({ cn: 'INDOTEL - FIRMA DIGITAL', ca: false });

const service = (type, status, cert, name = cert.cert.subject.getField('CN').value) => `
  <tsl:TSPService><tsl:ServiceInformation>
    <tsl:ServiceTypeIdentifier>http://uri.etsi.org/TrstSvc/Svctype/${type}</tsl:ServiceTypeIdentifier>
    <tsl:ServiceName><tsl:Name xml:lang="es">${name}</tsl:Name></tsl:ServiceName>
    <tsl:ServiceDigitalIdentity><tsl:DigitalId><tsl:X509Certificate>${cert.b64}</tsl:X509Certificate></tsl:DigitalId></tsl:ServiceDigitalIdentity>
    <tsl:ServiceStatus>${status}</tsl:ServiceStatus>
  </tsl:ServiceInformation></tsl:TSPService>`;

function list({ nextUpdate = '2027-06-01T00:00:00Z', services = null } = {}) {
  const body =
    services ??
    [
      service('CA/QC', 'Granted', root),
      service('CA/QC', 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/granted', sub),
      service('CA/QC', 'Granted', root, 'el mismo, otra vez'),
      service('CA/QC', 'Withdrawn', withdrawn),
      service('CA/QC', 'Granted', expired),
      service('CA/QC', 'Granted', leaf),
      service('TSA/QTST', 'Granted', tsa),
    ].join('');
  return `<?xml version="1.0" encoding="utf-8"?><tsl:TrustServiceStatusList xmlns:tsl="http://uri.etsi.org/02231/v2#" Id="tsl"><tsl:SchemeInformation><tsl:TSLSequenceNumber>42</tsl:TSLSequenceNumber><tsl:SchemeName><tsl:Name xml:lang="es">LISTA DE PRUEBA</tsl:Name></tsl:SchemeName><tsl:ListIssueDateTime>2026-12-01T00:00:00Z</tsl:ListIssueDateTime><tsl:NextUpdate><tsl:dateTime>${nextUpdate}</tsl:dateTime></tsl:NextUpdate></tsl:SchemeInformation><tsl:TrustServiceProviderList><tsl:TrustServiceProvider><tsl:TSPInformation><tsl:TSPName><tsl:Name xml:lang="es">Prestador Uno</tsl:Name></tsl:TSPName></tsl:TSPInformation><tsl:TSPServices>${body}</tsl:TSPServices></tsl:TrustServiceProvider></tsl:TrustServiceProviderList></tsl:TrustServiceStatusList>`;
}

function signed(xml, signer = operator) {
  const sig = new SignedXml({
    privateKey: forge.pki.privateKeyToPem(signer.keys.privateKey),
    publicCert: signer.pem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  });
  sig.addReference({
    xpath: "/*[local-name(.)='TrustServiceStatusList']",
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    uri: '',
    isEmptyUri: true,
  });
  sig.computeSignature(xml, { location: { reference: "/*[local-name(.)='TrustServiceStatusList']", action: 'append' } });
  return sig.getSignedXml();
}

test('takes every granted qualified CA in force, once, and nothing else', () => {
  const { pem, manifest, warnings } = buildBundle(signed(list()), { now: NOW });
  assert.deepEqual(
    manifest.certificates.map((c) => c.subject),
    ['CN=Raíz Acreditada, C=DO', 'CN=Subordinada Acreditada, C=DO'],
  );
  assert.equal(manifest.certificates[0].selfSigned, true);
  assert.equal(manifest.certificates[1].selfSigned, false);
  assert.equal(manifest.source.sequence, '42');
  assert.equal(manifest.source.signerSha256, sha256(forge.asn1.toDer(forge.pki.certificateToAsn1(operator.cert)).getBytes()));
  assert.equal((pem.match(/BEGIN CERTIFICATE/g) ?? []).length, 2);
  assert.ok(warnings.some((w) => /not a CA certificate/.test(w)));
  assert.ok(warnings.some((w) => /expired/.test(w)));
  // The bundle reads back as the application reads it.
  const parsed = (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map((b) => forge.pki.certificateFromPem(b));
  assert.equal(parsed.length, 2);
});

test('refuses a list that is unsigned, altered after signing, or signed by someone else than pinned', () => {
  assert.throws(() => buildBundle(list(), { now: NOW }), /not signed/);
  const tampered = signed(list()).replace('Prestador Uno', 'Prestador Falso');
  assert.throws(() => buildBundle(tampered, { now: NOW }), /does not verify/);
  assert.throws(() => buildBundle(signed(list()), { now: NOW, signerSha256: 'ab'.repeat(32) }), /not the pinned/);
  const pinned = sha256(forge.asn1.toDer(forge.pki.certificateToAsn1(operator.cert)).getBytes());
  assert.doesNotThrow(() => buildBundle(signed(list()), { now: NOW, signerSha256: pinned }));
});

test('refuses a stale list unless told, and a list that grants nothing', () => {
  const stale = signed(list({ nextUpdate: '2026-11-01T00:00:00Z' }));
  assert.throws(() => buildBundle(stale, { now: NOW }), /expired on 2026-11-01/);
  assert.doesNotThrow(() => buildBundle(stale, { now: NOW, allowStale: true }));
  assert.throws(() => buildBundle(signed(list({ services: service('CA/QC', 'Withdrawn', withdrawn) })), { now: NOW }), /grants no qualified/);
  assert.throws(() => buildBundle('<other/>', { now: NOW }), /not an ETSI Trusted List/);
});

test('adds the extra anchors a deployment names, deduplicated', () => {
  const extra = certificate({ cn: 'Raíz adicional', ca: true });
  const { manifest } = buildBundle(signed(list()), { now: NOW, extraPem: [`${extra.pem}\n${root.pem}`] });
  assert.equal(manifest.certificates.length, 3);
  assert.equal(manifest.certificates[2].tsp, 'extra');
});

test('reads its options', () => {
  assert.throws(() => parseArgs([]), /--out/);
  const args = parseArgs(['--out', '/x/do.pem', '--signer-sha256', 'AB:CD', '--allow-stale']);
  assert.equal(args.manifest, '/x/do.manifest.json');
  assert.equal(args.signerSha256, 'abcd');
  assert.equal(args.allowStale, true);
  assert.throws(() => parseArgs(['--out', 'x', '--bogus']), /unknown option/);
});
