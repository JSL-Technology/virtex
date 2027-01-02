import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { SignedXml } from 'xml-crypto';
import { DOMParser } from '@xmldom/xmldom';
import type { LoadedCertificate } from '../services/certificate-vault.service';
import { InternalServerError } from '../../i18n/localized.exception';
import { base64Lines } from './base64-lines';
import { latin1Bytes } from './latin1-bytes';

/**
 * The XML signature profiles the Latin American e-invoicing regimes use.
 *
 * ## Why one service and not one per country
 *
 * Six of the seven regimes sign XML, and all six sign it with RSA-SHA256 over a SHA-256 digest,
 * canonicalised the same way. What differs is small and enumerable: which element the reference
 * points at, whether the signature is enveloped in the document root or in a child, and whether an
 * XAdES qualifying-properties block accompanies it. Writing six signers to vary those three things
 * is six places for the algorithm suite to drift apart, and a signature that drifts is a document
 * the authority rejects with a message about a hash.
 *
 * `EcfSignerService` stays as it is: the DGII profile is already correct, already in production,
 * and rewriting a working signature to share code with six that are not yet proven would risk the
 * one market that works today for the convenience of the six that do not.
 *
 * ## The profiles
 *
 * - **Enveloped, whole document** (`uri: ''`) — the plain XMLDSig every regime falls back to.
 * - **Enveloped, element by id** (`uri: '#id'`) — Brazil signs `infNFe`, not the envelope, and the
 *   reference must name it; Chile signs the `Documento` inside the DTE.
 * - **XAdES-BES / EPES** — Colombia, Peru and Ecuador require the qualifying properties that bind
 *   the signature to the signer's certificate and, for EPES, to the policy the authority
 *   publishes. Those go in a `<ds:Object>` inside the signature.
 *
 * *Verificar con contabilidad/legal*: each authority publishes its own signature policy identifier
 * and its OID, and they change between versions of a regime's technical annex. The policy hash and
 * URL are configuration per tenant, not constants here, for exactly that reason.
 */
@Injectable()
export class XmlSignatureService {
  private static readonly RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  private static readonly SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
  private static readonly C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
  private static readonly ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
  // The SHA-1 profile alone (`signSha1ById`, `signSha1Document`).
  private static readonly RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
  private static readonly SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';

  /**
   * Sign a document, appending `<Signature>` inside the element named by `appendTo`.
   *
   * @param referenceUri `''` for the whole document, or `#someId` to sign one element. Getting
   *   this wrong is the single most common cause of a rejected e-invoice: the authority
   *   recomputes the digest over what the reference names, and over nothing else.
   */
  sign(
    xml: string,
    certificate: LoadedCertificate,
    options: {
      appendTo: string;
      referenceUri?: string;
      /** Where the reference's digest is computed from, when it is not the whole document. */
      referenceXpath?: string;
    },
  ): string {
    const referenceUri = options.referenceUri ?? '';
    const isWholeDocument = referenceUri === '';

    const signer = new SignedXml({
      privateKey: certificate.privateKeyPem,
      publicCert: certificate.certificatePem,
      signatureAlgorithm: XmlSignatureService.RSA_SHA256,
      canonicalizationAlgorithm: XmlSignatureService.C14N,
    });

    signer.addReference({
      xpath:
        options.referenceXpath ??
        // Where the signature GOES is not what it COVERS, and deriving one from the other is a
        // bug that hides: it works whenever the signature is appended to the root, and produces a
        // digest over the wrong element the moment it is not. Colombia and Peru both require the
        // signature inside `ext:ExtensionContent` while the reference covers the whole invoice, so
        // an empty URI means the document root — `/*` — and never `appendTo`.
        (isWholeDocument ? '/*' : `//*[@Id='${referenceUri.replace(/^#/, '')}']`),
      transforms: [XmlSignatureService.ENVELOPED, XmlSignatureService.C14N],
      digestAlgorithm: XmlSignatureService.SHA256,
      uri: referenceUri,
      isEmptyUri: isWholeDocument,
    });

    try {
      signer.computeSignature(xml, {
        location: { reference: `//*[local-name(.)='${options.appendTo}']`, action: 'append' },
      });
    } catch (error) {
      throw new InternalServerError('einvoicing.electronic_document_could_not_signed_detail', {
        detail: (error as Error).message,
      });
    }

    return signer.getSignedXml();
  }

  /**
   * XMLDSig over one element by its `ID` attribute, in the SHA-1 profile, written in place (F-47).
   *
   * The profile is the one an authority's own schema fixes where it imports the W3C signature with
   * its algorithms enumerated (Chile's `xmldsignature_v10.xsd`, imported by `DTE_v10.xsd` and
   * `EnvioDTE_v10.xsd`), and it is not the profile `sign` writes:
   *
   * - `SignatureMethod` is `rsa-sha1` and `DigestMethod` is `sha1`: a SHA-256 signature is a document
   *   such a schema refuses before anyone verifies it;
   * - the `Reference` takes one `Transform`, C14N. The signature is appended beside the element it
   *   covers, not inside it, so it needs no enveloped transform;
   * - `KeyInfo` carries the key itself (`KeyValue/RSAKeyValue`) and then the certificate
   *   (`X509Data/X509Certificate`), in that order;
   * - the reference names the element by its `ID` attribute. An XPath over `Id`, which `sign` uses,
   *   matches nothing in a document that spells it `ID`.
   *
   * SHA-1 is broken for collision resistance. It is kept in methods of their own, named for it, and
   * not as an algorithm parameter of `sign`: no regime reaches it by passing an argument, and every
   * call site says it signs with SHA-1. The driver that calls it says why its authority requires it.
   *
   * ## The document is returned as it was given, plus its signature (F-48)
   *
   * `getSignedXml()` is the signer's own serialisation of the document it parsed, and it is not the
   * document it was given: xmldom writes a `&quot;` or an `&apos;` of a text back as a bare quote.
   * A document that carries a seal computed over its own text — a timbre whose fields the authority
   * requires with the five predefined entities — would no longer verify. The signature element is
   * therefore placed in the text it was computed for, as the last child of the root (where
   * `computeSignature` appended it), and nothing else of the document changes. Its base64 values are
   * written in lines of 76 (`base64Lines`), which changes neither what they say nor anything the
   * signature covers.
   *
   * The result is verified before it is returned: a signature this process wrote and could not
   * verify itself is never handed on to be sent.
   */
  signSha1ById(xml: string, certificate: LoadedCertificate, options: { appendTo: string; elementId: string }): string {
    return this.sha1SignedInPlace(xml, certificate, options.appendTo, {
      xpath: `//*[@ID='${options.elementId}']`,
      transforms: [XmlSignatureService.C14N],
      digestAlgorithm: XmlSignatureService.SHA1,
      uri: `#${options.elementId}`,
    });
  }

  /**
   * XMLDSig over the whole document, in the SHA-1 profile of `signSha1ById`, written in place:
   * `Reference URI=""` and the enveloped-signature transform alone, the signature the last child of
   * the root element `root` names. An authority's authentication service signs a seed this way
   * (`regimes/cl/sii-auth.service.ts`).
   *
   * Verified before it is returned, like every signature of the profile.
   */
  signSha1Document(xml: string, certificate: LoadedCertificate, options: { root: string }): string {
    return this.sha1SignedInPlace(xml, certificate, options.root, {
      xpath: '/*',
      transforms: [XmlSignatureService.ENVELOPED],
      digestAlgorithm: XmlSignatureService.SHA1,
      uri: '',
      isEmptyUri: true,
    });
  }

  /**
   * XMLDSig over one element by its `Id` attribute, in the NF-e's SHA-1 profile, written in place
   * (F-53a).
   *
   * The profile is the one the NF-e's own signature schema fixes (`xmldsig-core-schema_v1.01.xsd`
   * of the Pacote de Liberação 010i, `docs/fiscal/br-brasil/02-xsd`):
   *
   * - `SignatureMethod` is `rsa-sha1` and `DigestMethod` is `sha1`. Both attributes are `fixed` in
   *   the schema, so a SHA-256 signature — the one `sign` writes, which the NF-e used to get — is a
   *   document the schema refuses before anyone verifies it (rejeição 225);
   * - the `Reference` takes exactly two `Transform`s, enveloped-signature and then C14N;
   * - `KeyInfo` carries the certificate alone (`X509Data/X509Certificate`). The schema has no
   *   `KeyValue`, which `signSha1ById` writes for the SII;
   * - the reference names `infNFe` by its `Id`, `#NFe` and the chave de acesso, and the signature is
   *   the last child of `NFe`.
   *
   * SHA-1 is kept here for the reason `signSha1ById` gives: the authority's schema allows nothing else.
   */
  signSha1EnvelopedById(xml: string, certificate: LoadedCertificate, options: { appendTo: string; elementId: string }): string {
    return this.sha1SignedInPlace(
      xml,
      certificate,
      options.appendTo,
      {
        xpath: `//*[@Id='${options.elementId}']`,
        transforms: [XmlSignatureService.ENVELOPED, XmlSignatureService.C14N],
        digestAlgorithm: XmlSignatureService.SHA1,
        uri: `#${options.elementId}`,
      },
      'certificate',
    );
  }

  private sha1SignedInPlace(
    xml: string,
    certificate: LoadedCertificate,
    root: string,
    reference: Parameters<SignedXml['addReference']>[0],
    keyInfo: 'key-and-certificate' | 'certificate' = 'key-and-certificate',
  ): string {
    const x509 = `<X509Data><X509Certificate>${base64Lines(this.certificateBase64(certificate))}</X509Certificate></X509Data>`;
    const keyValue = () => {
      const { modulus, exponent } = rsaKeyValueOf(certificate.certificatePem);
      return `<KeyValue><RSAKeyValue><Modulus>${base64Lines(modulus)}</Modulus><Exponent>${exponent}</Exponent></RSAKeyValue></KeyValue>`;
    };
    const keyInfoContent = keyInfo === 'certificate' ? x509 : keyValue() + x509;
    const signer = new SignedXml({
      privateKey: certificate.privateKeyPem,
      publicCert: certificate.certificatePem,
      signatureAlgorithm: XmlSignatureService.RSA_SHA1,
      canonicalizationAlgorithm: XmlSignatureService.C14N,
      getKeyInfoContent: () => keyInfoContent,
    });
    signer.addReference(reference);
    let signed: string;
    try {
      signer.computeSignature(xml, { location: { reference: `/*[local-name(.)='${root}']`, action: 'append' } });
      signed = appendedToRoot(xml, root, withValueInLines(signer.getSignatureXml()));
    } catch (error) {
      throw new InternalServerError('einvoicing.electronic_document_could_not_signed_detail', {
        detail: (error as Error).message,
      });
    }
    if (!verifiesAsAppended(signed, certificate.certificatePem)) {
      throw new InternalServerError('einvoicing.electronic_document_could_not_signed_detail', {
        detail: 'The signature placed in the document does not verify.',
      });
    }
    return signed;
  }

  /**
   * An RSA-SHA256 seal over an arbitrary string, base64.
   *
   * Mexico does not sign the CFDI with XMLDSig at all: it seals a *cadena original* — a
   * pipe-delimited projection of the document produced by an XSLT the SAT publishes — and writes
   * the base64 result into a `Sello` attribute. Chile seals its own `TED` the same way.
   */
  seal(plaintext: string, certificate: LoadedCertificate): string {
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(plaintext, 'utf8');
    signer.end();
    return signer.sign(certificate.privateKeyPem).toString('base64');
  }

  /**
   * An RSA-SHA1 seal over a string, base64, with a key that is not a certificate's.
   *
   * Exactly one thing needs this, and it needs it for a reason that is not negotiable: Chile's
   * `TED` is sealed with **SHA1withRSA**, using the RSA key the SII issued inside the CAF rather
   * than the taxpayer's certificate. The SII's verifier uses SHA-1 for the timbre whatever the
   * rest of the document is signed with, so a SHA-256 seal here is rejected as an invalid timbre.
   *
   * SHA-1 is broken for collision resistance and must not be used for anything else. It is kept
   * separate from `seal` — rather than added as an algorithm parameter — so that no other regime
   * can reach it by passing an argument, and so this comment sits on the only call site.
   *
   * Over the text's ISO-8859-1 bytes, which is what the SII computes the timbre's digest over
   * (Instructivo Emisión DTE, A.2.4) and what the document is transmitted in. It signed the UTF-8
   * bytes, which are the same only while every character is ASCII: an `Ñ` in the buyer's name, or
   * an accent in the first item, made a timbre the SII could not verify. A character ISO-8859-1
   * does not have is refused: there are no bytes of it to sign.
   */
  sealSha1Latin1(plaintext: string, privateKeyPem: string): string {
    const signer = crypto.createSign('RSA-SHA1');
    signer.update(latin1Bytes(plaintext));
    signer.end();
    return signer.sign(privateKeyPem).toString('base64');
  }

  /** The certificate's DER bytes, base64, with the PEM armour removed. */
  certificateBase64(certificate: LoadedCertificate): string {
    return certificate.certificatePem
      .replace(/-----(BEGIN|END) CERTIFICATE-----/g, '')
      .replace(/\s+/g, '');
  }

  /** SHA-256 of a string, hex — the shape most of these regimes' document keys are built from. */
  sha256Hex(value: string): string {
    return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
  }
}

const XMLDSIG_NS = 'http://www.w3.org/2000/09/xmldsig#';

/**
 * The signature element, with its `SignatureValue` in lines of 76. The value is read from the
 * element itself and replaced where it is written, once: a signature has one value, and any other
 * count is refused rather than guessed at.
 */
function withValueInLines(signatureXml: string): string {
  const signature = new DOMParser().parseFromString(signatureXml, 'text/xml').documentElement;
  const values = signature ? childElements(signature).filter((child) => child.localName === 'SignatureValue') : [];
  const value = values.length === 1 ? (values[0].textContent ?? '') : '';
  const written = `<SignatureValue>${value}</SignatureValue>`;
  if (!value || signatureXml.split(written).length !== 2) {
    throw new Error('The signature does not carry exactly one SignatureValue.');
  }
  return signatureXml.replace(written, `<SignatureValue>${base64Lines(value)}</SignatureValue>`);
}

/**
 * `fragment` as the last child of the document's root, in the document's own text: the characters
 * before it and after it are the ones the document was given. The root is the element `root` names
 * (the signer's location, `/*[local-name(.)=root]`, already refused any other), so its closing tag
 * ends the document.
 */
function appendedToRoot(xml: string, root: string, fragment: string): string {
  const close = `</${root}>`;
  const body = xml.trimEnd();
  if (!body.endsWith(close)) throw new Error(`The document does not end with its root element, ${root}.`);
  return `${body.slice(0, -close.length)}${fragment}${close}${xml.slice(body.length)}`;
}

/** Whether the signature that is the root's last child verifies over the document as written. */
function verifiesAsAppended(signed: string, certificatePem: string): boolean {
  const root = new DOMParser().parseFromString(signed, 'text/xml').documentElement;
  const signature = root
    ? childElements(root).filter((child) => child.localName === 'Signature' && child.namespaceURI === XMLDSIG_NS).at(-1)
    : undefined;
  if (!signature) return false;
  const verifier = new SignedXml({ publicCert: certificatePem });
  verifier.loadSignature(signature);
  try {
    return verifier.checkSignature(signed);
  } catch {
    // xml-crypto throws on a reference it cannot resolve and answers false on a digest that does
    // not match: both are the same verdict here, a signature that does not verify.
    return false;
  }
}

function childElements(node: Element): Element[] {
  return Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1);
}

/** `RSAKeyValue`'s modulus and exponent of the certificate's key: big-endian, base64 (XMLDSig §4.4.2.2). */
function rsaKeyValueOf(certificatePem: string): { modulus: string; exponent: string } {
  const jwk = new crypto.X509Certificate(certificatePem).publicKey.export({ format: 'jwk' });
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) {
    throw new InternalServerError('einvoicing.electronic_document_could_not_signed_detail', { detail: 'The certificate key is not RSA.' });
  }
  return { modulus: Buffer.from(jwk.n, 'base64url').toString('base64'), exponent: Buffer.from(jwk.e, 'base64url').toString('base64') };
}
