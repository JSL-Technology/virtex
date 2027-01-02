import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { SignedXml } from 'xml-crypto';
import type { LoadedCertificate } from '../services/certificate-vault.service';
import { InternalServerError } from '../../i18n/localized.exception';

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
  // The SII's profile alone (`signForSii`): its schema fixes SHA-1.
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
   * The SII's signature of a DTE or an envío: XMLDSig over one element by its `ID`, in the profile
   * the SII's own schema fixes (`xmldsignature_v10.xsd`, imported by `DTE_v10.xsd` and
   * `EnvioDTE_v10.xsd`) — and which is not the profile `sign` writes (F-47):
   *
   * - `SignatureMethod` is `rsa-sha1` (or `dsa-sha1`) and `DigestMethod` is `sha1`, both fixed by
   *   enumeration: a SHA-256 signature is a document the schema refuses before anyone verifies it;
   * - a `Reference` takes at most one `Transform`, and `sign` writes two (enveloped and C14N): the
   *   signature is appended beside the element it covers, not inside it, so it needs no enveloped
   *   transform, and the one it has is C14N, the canonicalisation the schema fixes;
   * - `KeyInfo` carries the key itself (`KeyValue/RSAKeyValue`) and then the certificate
   *   (`X509Data/X509Certificate`), both required, in that order.
   *
   * The reference names the element by its `ID` attribute, as the SII's documents spell it: an
   * XPath over `Id`, which `sign` uses, matches nothing in them.
   *
   * SHA-1 is the SII's requirement here as it is for the timbre (`sealSha1Latin1`), and for no other
   * regime: kept a method of its own for the same reason.
   */
  signForSii(xml: string, certificate: LoadedCertificate, options: { appendTo: string; elementId: string }): string {
    const { modulus, exponent } = rsaKeyValueOf(certificate.certificatePem);
    const signer = new SignedXml({
      privateKey: certificate.privateKeyPem,
      publicCert: certificate.certificatePem,
      signatureAlgorithm: XmlSignatureService.RSA_SHA1,
      canonicalizationAlgorithm: XmlSignatureService.C14N,
      getKeyInfoContent: () =>
        `<KeyValue><RSAKeyValue><Modulus>${modulus}</Modulus><Exponent>${exponent}</Exponent></RSAKeyValue></KeyValue>` +
        `<X509Data><X509Certificate>${this.certificateBase64(certificate)}</X509Certificate></X509Data>`,
    });
    signer.addReference({
      xpath: `//*[@ID='${options.elementId}']`,
      transforms: [XmlSignatureService.C14N],
      digestAlgorithm: XmlSignatureService.SHA1,
      uri: `#${options.elementId}`,
    });
    try {
      signer.computeSignature(xml, {
        location: { reference: `/*[local-name(.)='${options.appendTo}']`, action: 'append' },
      });
    } catch (error) {
      throw new InternalServerError('einvoicing.electronic_document_could_not_signed_detail', {
        detail: (error as Error).message,
      });
    }
    return signer.getSignedXml();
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
    for (const character of plaintext) {
      if ((character.codePointAt(0) as number) > 0xff) {
        throw new Error(`The timbre has a character ISO-8859-1 does not have (U+${(character.codePointAt(0) as number).toString(16).toUpperCase()}).`);
      }
    }
    const signer = crypto.createSign('RSA-SHA1');
    signer.update(Buffer.from(plaintext, 'latin1'));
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

/** `RSAKeyValue`'s modulus and exponent of the certificate's key: big-endian, base64 (XMLDSig §4.4.2.2). */
function rsaKeyValueOf(certificatePem: string): { modulus: string; exponent: string } {
  const jwk = new crypto.X509Certificate(certificatePem).publicKey.export({ format: 'jwk' });
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) {
    throw new InternalServerError('einvoicing.electronic_document_could_not_signed_detail', { detail: 'The certificate key is not RSA.' });
  }
  return { modulus: Buffer.from(jwk.n, 'base64url').toString('base64'), exponent: Buffer.from(jwk.e, 'base64url').toString('base64') };
}
