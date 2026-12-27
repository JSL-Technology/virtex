import { readFileSync } from 'fs';
import { join } from 'path';
import { CertificateVaultService } from '../../services/certificate-vault.service';
import { EcfSignerService } from './ecf-signer.service';
import { compactXml } from './xml-whitespace';
import { environmentWith } from '../../../config/testing/environment';

/**
 * The DGII signing profile as its own documents fix it (*Firmado de e-CF*; *Descripción Técnica
 * Emisores Electrónicos*, «Firmado de XML»): RSA-SHA256, SHA-256, inclusive C14N, one reference to
 * the whole document with the enveloped-signature transform alone, and whitespace not preserved.
 */
describe('EcfSignerService', () => {
  const FIXTURES = join(__dirname, '../../../../../../../../tools/fixtures/signing-certificates');
  const vault = new CertificateVaultService(environmentWith());
  const certificate = vault.parsePkcs12(readFileSync(join(FIXTURES, 'test-ecf-do-131190316.p12')), 'virtex-pruebas');
  const signer = new EcfSignerService();

  /** The seed as the DGII's service serves it: indented, `xmlns:xsi` before `xmlns:xsd`. */
  const DGII_SEED = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<SemillaModel xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">',
    '  <valor>0xGgeoL2rFXXmT22g4ABxA91YCXbLmYECI6h1+519rUdfCIuqF2YtD7wDfTM1m1Z39G4yObDwVD2iIeTwUa3sOpO6iZtPHHWBpnFim/AZEnHH0GQEW/5BHrAGf2+KjDdtDOw7MC7hQcSmGfBG7Drwg==</valor>',
    '  <fecha>2022-07-27T11:59:31.3551245-04:00</fecha>',
    '</SemillaModel>',
  ].join('\r\n');

  const ecf = (body = '<Item><NombreItem>Pan  integral</NombreItem><Nota>   </Nota></Item>') =>
    `<?xml version="1.0" encoding="UTF-8"?><ECF><Encabezado><Version>1.0</Version></Encabezado><DetallesItems>${body}</DetallesItems></ECF>`;

  const indent = (xml: string) => xml.replace(/></g, '>\r\n    <');

  it('signs the seed compacted, as a verifier that does not preserve whitespace reads it', () => {
    const signed = signer.sign(DGII_SEED, certificate, 'SemillaModel');
    const unsigned = signed.replace(/<Signature[\s\S]*<\/Signature>/, '');
    // Nothing between elements but the elements themselves.
    expect(unsigned).not.toMatch(/>\s+</);
    expect(signed).toContain('<valor>0xGgeoL2rFXXmT22g4ABxA91YCXbLmYECI6h1');
    expect(signer.verify(signed)).toBe(true);
    // The DGII sees the same document once it drops the whitespace: the signature holds there too.
    expect(signer.verify(compactXml(signed))).toBe(true);
  });

  it('writes the reference exactly as the DGII example: URI="" and the enveloped transform alone', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    const reference = /<Reference URI="">([\s\S]*?)<\/Reference>/.exec(signed)?.[1] ?? '';
    const transforms = [...reference.matchAll(/<Transform Algorithm="([^"]+)"/g)].map((m) => m[1]);
    expect(transforms).toEqual(['http://www.w3.org/2000/09/xmldsig#enveloped-signature']);
    expect(signed).toContain('<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>');
    expect(signed).toContain('<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>');
    expect(signed).toContain('<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>');
    expect(signed).toMatch(/<KeyInfo><X509Data><X509Certificate>[A-Za-z0-9+/=]+<\/X509Certificate><\/X509Data><\/KeyInfo>/);
  });

  it('never touches the text of a value, whitespace included', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    expect(signed).toContain('<NombreItem>Pan  integral</NombreItem>');
    expect(signed).toContain('<Nota>   </Nota>');
  });

  it('writes the characters the DGII table restricts as references, and the signature still holds', () => {
    const body = `<Item><NombreItem>Caf\u00E9 "Don Pepe" \u2014 L'Or\u00E9al\u00AE \u00A9 5\u20AC &amp; <b/></NombreItem></Item>`.replace('<b/>', '&lt;1&gt;');
    const signed = signer.sign(ecf(body), certificate, 'ECF');
    expect(signed).toContain(
      '<NombreItem>Caf\u00E9 &quot;Don Pepe&quot; \u2014 L&apos;Or\u00E9al&#174; &#169; 5&#8364; &amp; &lt;1&gt;</NombreItem>',
    );
    // The declaration and every attribute keep their own quotes.
    expect(signed.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(signed).toContain('<Reference URI="">');
    expect(signer.verify(signed)).toBe(true);
  });

  it('drops comments before signing', () => {
    const signed = signer.sign(ecf().replace('<DetallesItems>', '<!-- borrador --><DetallesItems>'), certificate, 'ECF');
    expect(signed).not.toContain('borrador');
    expect(signer.verify(signed)).toBe(true);
  });

  it('accepts an authentic document its issuer indented after signing it (CRLF included)', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    const reindented = indent(signed);
    expect(reindented).not.toBe(signed);
    expect(signer.verify(reindented)).toBe(true);
  });

  it('still refuses a reindented document whose values were changed', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    expect(signer.verify(indent(signed).replace('Pan  integral', 'Pan integral'))).toBe(false);
    expect(signer.verify(signed.replace('<Version>1.0</Version>', '<Version>1.1</Version>'))).toBe(false);
  });

  it('refuses a signature that covers a fragment rather than the whole document', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    expect(signer.verify(signed.replace('<Reference URI="">', '<Reference URI="#otro">'))).toBe(false);
  });

  // R-23: the prolog is outside what the signature covers, so a declaration there kept it valid.
  it('refuses an authentic signature on a document that declares a type or an entity, and never parses one', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    expect(signer.verify(signed)).toBe(true);
    const declared = signed.replace(/^(<\?xml[^>]*\?>)/, '$1<!DOCTYPE ECF [<!ENTITY x "x">]>');
    expect(declared).not.toBe(signed);
    expect(signer.verify(declared)).toBe(false);
    expect(() => compactXml(declared)).toThrow(/document type/);
  });

  it('refuses malformed XML instead of signing it', () => {
    expect(() => signer.sign('<ECF><Encabezado></ECF>', certificate, 'ECF')).toThrow();
  });

  it('keeps the security code the first six characters of SignatureValue', () => {
    const signed = signer.sign(ecf(), certificate, 'ECF');
    const value = /<SignatureValue>([^<]+)<\/SignatureValue>/.exec(signed)?.[1].replace(/\s+/g, '') ?? '';
    expect(signer.securityCode(signed)).toBe(value.slice(0, 6));
  });
});
