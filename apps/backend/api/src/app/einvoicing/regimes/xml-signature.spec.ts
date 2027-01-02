import * as crypto from 'crypto';
import { SignedXml } from 'xml-crypto';
import { XmlSignatureService } from './xml-signature.service';
import { selfSignedCertificate } from './signing-certificate.testing';
import { base64Lines } from './base64-lines';
import type { LoadedCertificate } from '../services/certificate-vault.service';

/**
 * The signature every regime's document rests on, verified cryptographically.
 *
 * A signature test that asserts a `<Signature>` element exists proves nothing: an authority
 * recomputes the digest over exactly what the reference names and checks it against the signer's
 * public key, and a signature over the wrong element passes any structural assertion and fails
 * every upload. So these generate a real key pair, sign, and then **verify** — the same operation
 * the authority performs.
 */
describe('XML signature profiles', () => {
  const service = new XmlSignatureService();
  let certificate: LoadedCertificate;

  beforeAll(() => {
    // A real RSA key and a real self-signed X.509, generated here. Not a fixture on disk: a
    // committed private key is a committed private key, whatever it was generated for.
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    certificate = {
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      certificatePem: selfSignedCertificate(publicKey, privateKey),
    };
  });

  /** Verify a signature the way the authority does: recompute and compare against the public key. */
  const verifies = (signedXml: string): boolean => {
    const verifier = new SignedXml();
    const signature = signedXml.match(/<(?:\w+:)?Signature[\s\S]*<\/(?:\w+:)?Signature>/)?.[0];
    if (!signature) return false;
    verifier.publicCert = certificate.certificatePem;
    verifier.loadSignature(signature);
    return verifier.checkSignature(signedXml);
  };

  it('signs a whole document and produces a signature that verifies', () => {
    const xml = '<Comprobante><Total>1180.00</Total></Comprobante>';

    const signed = service.sign(xml, certificate, { appendTo: 'Comprobante' });

    expect(signed).toContain('Signature');
    expect(signed).toContain('rsa-sha256');
    expect(verifies(signed)).toBe(true);
  });

  it('signs one element by id', () => {
    // The authority recomputes the digest over what the reference names and over nothing else.
    // Signing the envelope when the schema says to sign the inner element is the single most
    // common cause of a rejected e-invoice, and it passes every structural assertion.
    const xml =
      '<NFe><infNFe Id="NFe4310"><ide><nNF>1</nNF></ide></infNFe></NFe>';

    const signed = service.sign(xml, certificate, {
      appendTo: 'NFe',
      referenceUri: '#NFe4310',
    });

    expect(signed).toContain('URI="#NFe4310"');
    expect(verifies(signed)).toBe(true);
  });

  it('detects a document altered after signing', () => {
    const xml = '<Comprobante><Total>1180.00</Total></Comprobante>';
    const signed = service.sign(xml, certificate, { appendTo: 'Comprobante' });

    // The whole point: an invoice whose total was edited after sealing must not verify.
    const tampered = signed.replace('1180.00', '1.00');

    expect(verifies(tampered)).toBe(false);
  });

  it('seals a cadena original the way Mexico does', () => {
    // Mexico does not use XMLDSig for the CFDI at all: it seals a pipe-delimited projection of
    // the document and writes the base64 result into a `Sello` attribute.
    const cadena = '||4.0|A|1|2026-06-10T12:00:00|AAA010101AAA|1180.00||';

    const sello = service.seal(cadena, certificate);

    expect(sello).toMatch(/^[A-Za-z0-9+/]+=*$/);
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(cadena, 'utf8');
    verifier.end();
    expect(verifier.verify(certificate.certificatePem, Buffer.from(sello, 'base64'))).toBe(true);
  });

  describe('the SII’s profile', () => {
    const DTE = '<DTE version="1.0"><Documento ID="DTE-33-7"><Encabezado>PEÑALOLÉN</Encabezado></Documento></DTE>';

    it('signs the Documento by its ID in the one profile the SII’s schema admits', () => {
      const signed = service.signSha1ById(DTE, certificate, { appendTo: 'DTE', elementId: 'DTE-33-7' });

      expect(signed).toContain('<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>');
      expect(signed).toContain('<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>');
      // One transform: xmldsignature_v10.xsd admits no more.
      expect(signed).toContain('<Transforms><Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/></Transforms>');
      expect(signed).toContain('<Reference URI="#DTE-33-7">');
      // The signature follows the Documento inside DTE, as the schema orders them.
      expect(signed).toMatch(/<\/Documento><Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">/);
      expect(verifies(signed)).toBe(true);
    });

    it('states the signer’s RSA key beside its certificate, as the SII’s KeyInfo requires', () => {
      const signed = service.signSha1ById(DTE, certificate, { appendTo: 'DTE', elementId: 'DTE-33-7' });
      const jwk = crypto.createPublicKey(certificate.certificatePem).export({ format: 'jwk' });
      const b64 = (value: string | undefined) => Buffer.from(value as string, 'base64url').toString('base64');

      expect(signed).toContain(
        `<KeyInfo><KeyValue><RSAKeyValue><Modulus>${base64Lines(b64(jwk.n))}</Modulus><Exponent>${b64(jwk.e)}</Exponent></RSAKeyValue></KeyValue>` +
          `<X509Data><X509Certificate>${base64Lines(service.certificateBase64(certificate))}</X509Certificate></X509Data></KeyInfo>`,
      );
    });

    it('returns the document it was given, character for character, with its signature as the root’s last child', () => {
      // The five entities the Instructivo asks for in the timbre's glosses (A.2.4), a raw `>` and a
      // line feed: the signer's own serialisation writes the first two back as bare quotes.
      const given = '<DTE version="1.0">\n<Documento ID="DTE-33-7">\n<RSR>SOCIEDAD &quot;EL ROBLE&quot; &amp; O&apos;HIGGINS &lt;&gt; ></RSR>\n</Documento>\n</DTE>';
      const signed = service.signSha1ById(given, certificate, { appendTo: 'DTE', elementId: 'DTE-33-7' });

      const signature = /<Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">[\s\S]*<\/Signature>/.exec(signed)?.[0] as string;
      expect(signed.replace(signature, '')).toBe(given);
      expect(signed.endsWith(`${signature}</DTE>`)).toBe(true);
      expect(verifies(signed)).toBe(true);

      // Why it is placed rather than re-serialised: what xml-crypto writes back for the same input.
      const rewritten = new SignedXml({
        privateKey: certificate.privateKeyPem,
        publicCert: certificate.certificatePem,
        signatureAlgorithm: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
        canonicalizationAlgorithm: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
      });
      rewritten.addReference({ xpath: "//*[@ID='DTE-33-7']", transforms: ['http://www.w3.org/TR/2001/REC-xml-c14n-20010315'], digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1', uri: '#DTE-33-7' });
      rewritten.computeSignature(given, { location: { reference: "/*[local-name(.)='DTE']", action: 'append' } });
      expect(rewritten.getSignedXml()).toContain('<RSR>SOCIEDAD "EL ROBLE" &amp; O\'HIGGINS');
    });

    it('writes the signature’s value, the key’s modulus and the certificate in base64 lines of at most 76', () => {
      const signed = service.signSha1ById(DTE, certificate, { appendTo: 'DTE', elementId: 'DTE-33-7' });

      for (const element of ['SignatureValue', 'Modulus', 'X509Certificate']) {
        const value = new RegExp(`<${element}>([\\s\\S]*?)</${element}>`).exec(signed)?.[1] as string;
        const lines = value.split('\n');
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.every((line) => line.length > 0 && line.length <= 76 && /^[A-Za-z0-9+/=]+$/.test(line))).toBe(true);
      }
      // The certificate in lines is still the certificate.
      const certificateLines = /<X509Certificate>([\s\S]*?)<\/X509Certificate>/.exec(signed)?.[1] as string;
      expect(certificateLines.replace(/\n/g, '')).toBe(service.certificateBase64(certificate));
    });

    it('refuses a document whose root is not the element the signature is appended to', () => {
      expect(() => service.signSha1ById('<EnvioDTE><DTE><Documento ID="D"/></DTE></EnvioDTE>', certificate, { appendTo: 'DTE', elementId: 'D' })).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.electronic_document_could_not_signed_detail' }),
      );
    });

    it('seals the timbre over its ISO-8859-1 bytes, which are the ones the SII reads', () => {
      const dd = '<DD><RSR>FERRETERÍA PEÑALOLÉN</RSR></DD>';
      const frmt = service.sealSha1Latin1(dd, certificate.privateKeyPem);
      const verify = (bytes: Buffer) => crypto.createVerify('RSA-SHA1').update(bytes).verify(certificate.certificatePem, frmt, 'base64');

      expect(verify(Buffer.from(dd, 'latin1'))).toBe(true);
      expect(verify(Buffer.from(dd, 'utf8'))).toBe(false);
    });

    it('refuses to seal text ISO-8859-1 cannot carry, rather than sealing bytes that are not that text', () => {
      expect(() => service.sealSha1Latin1('<DD><IT1>Licencia 12 €</IT1></DD>', certificate.privateKeyPem)).toThrow(/ISO-8859-1/);
    });
  });

  describe('the NF-e’s profile (F-53a)', () => {
    const NFE = '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe35260612345678000195550010000001231482135967" versao="4.00"><ide><nNF>123</nNF></ide></infNFe></NFe>';
    const signed = () => service.signSha1EnvelopedById(NFE, certificate, { appendTo: 'NFe', elementId: 'NFe35260612345678000195550010000001231482135967' });

    it('signs infNFe by its Id, as the last child of NFe, and the signature verifies', () => {
      const xml = signed();
      expect(xml).toMatch(/<\/infNFe><Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">[\s\S]*<\/Signature><\/NFe>$/);
      expect(xml).toContain('URI="#NFe35260612345678000195550010000001231482135967"');
      expect(verifies(xml)).toBe(true);
    });

    it('writes the algorithms the NF-e schema fixes: rsa-sha1, sha1, enveloped-signature then C14N', () => {
      const xml = signed();
      expect(xml).toContain('<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>');
      expect(xml).toContain('<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>');
      expect(xml).toContain(
        '<Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>' +
          '<Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/></Transforms>',
      );
    });

    it('carries the certificate alone in KeyInfo: the schema has no KeyValue', () => {
      const xml = signed();
      expect(xml).toMatch(/<KeyInfo><X509Data><X509Certificate>[A-Za-z0-9+/=\n]+<\/X509Certificate><\/X509Data><\/KeyInfo>/);
      expect(xml).not.toContain('KeyValue');
    });

    it('leaves the document it was given as it was, and a change to infNFe afterwards does not verify', () => {
      const xml = signed();
      expect(xml.startsWith(NFE.replace('</NFe>', ''))).toBe(true);
      expect(verifies(xml.replace('<nNF>123</nNF>', '<nNF>124</nNF>'))).toBe(false);
    });
  });

  it('strips the PEM armour from the certificate the document has to carry', () => {
    const base64 = service.certificateBase64(certificate);

    expect(base64).not.toContain('BEGIN CERTIFICATE');
    expect(base64).not.toMatch(/\s/);
    // Round-trips: what the authority parses out of the document is the certificate we signed with.
    expect(
      new crypto.X509Certificate(Buffer.from(base64, 'base64')).publicKey.export({
        type: 'spki',
        format: 'pem',
      }),
    ).toBe(
      new crypto.X509Certificate(certificate.certificatePem).publicKey.export({
        type: 'spki',
        format: 'pem',
      }),
    );
  });
});

