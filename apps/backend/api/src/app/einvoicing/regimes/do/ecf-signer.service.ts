import { Injectable } from '@nestjs/common';
import { SignedXml } from 'xml-crypto';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { InternalServerError } from '../../../i18n/localized.exception';
import { declaresDocumentType, elementTexts } from './xml-scan';
import { withDgiiCharacterReferences } from './xml-dgii-references';
import { compactXml } from './xml-whitespace';

/**
 * Applies the enveloped XMLDSig signature the DGII mandates for e-CF and for the authentication
 * seed (semilla). The algorithm suite is fixed by the DGII spec:
 *   - SignatureMethod   RSA-SHA256
 *   - DigestMethod      SHA-256
 *   - Canonicalization  Inclusive C14N (REC-xml-c14n-20010315)
 *   - Transform         enveloped-signature, alone, as the DGII's own example writes it (*Firmado
 *                       de e-CF*); the digest is over the inclusive C14N of the result either way
 *   - Reference         URI="" (the whole document)
 *   - KeyInfo           X509Data / X509Certificate
 *   - Whitespace        not preserved: the document is compacted before it is signed
 *
 * This replaces the previous stub whose `signXml` set a fake `signingKey` and never produced a
 * verifiable signature.
 */
@Injectable()
export class EcfSignerService {
  private static readonly SIGNATURE_ALGO = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  private static readonly DIGEST_ALGO = 'http://www.w3.org/2001/04/xmlenc#sha256';
  private static readonly C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
  private static readonly ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';

  /**
   * Signs `xml`, appending the `<Signature>` as the last child of the element whose local name is
   * `rootLocalName` (`ECF` for a comprobante, `SemillaModel` for the auth seed).
   */
  sign(xml: string, cert: LoadedCertificate, rootLocalName: string): string {
    // The DGII verifies with whitespace not preserved (`compactXml`). Signing the seed exactly as
    // its service serves it — indented — produced a signature its verifier could never match.
    let compact: string;
    try {
      compact = compactXml(xml);
    } catch (err) {
      throw new InternalServerError('einvoicing.do.cf_document_could_not_signed_p1', { p1: (err as Error).message });
    }
    const rootXpath = `//*[local-name(.)='${rootLocalName}']`;
    const sig = new SignedXml({
      privateKey: cert.privateKeyPem,
      publicCert: cert.certificatePem,
      signatureAlgorithm: EcfSignerService.SIGNATURE_ALGO,
      canonicalizationAlgorithm: EcfSignerService.C14N,
    });

    sig.addReference({
      xpath: rootXpath,
      transforms: [EcfSignerService.ENVELOPED],
      digestAlgorithm: EcfSignerService.DIGEST_ALGO,
      uri: '',
      isEmptyUri: true,
    });

    try {
      sig.computeSignature(compact, { location: { reference: rootXpath, action: 'append' } });
    } catch (err) {
      throw new InternalServerError('einvoicing.do.cf_document_could_not_signed_p1', { p1: (err as Error).message });
    }

    // The DGII's character table («Restricciones de Contenido»): `"`, `'`, ©, € and ® are written
    // as references in the text. The signature is over the canonical form, which reads them back.
    return withDgiiCharacterReferences(sig.getSignedXml());
  }

  /**
   * Whether a document signed by someone else carries a valid enveloped signature over all of it.
   *
   * What a receptor must check before acknowledging an e-CF (ARECF motive 2, «error de firma
   * digital»). The key is the certificate the signature itself carries; whether that certificate
   * belongs to the issuer is the DGII's to say, and it does when the document reaches it. Exactly
   * one reference, to the whole document (`URI=""`), is required: a signature over a fragment
   * would let the rest of the document say anything.
   *
   * Many issuers sign the compact document and indent it afterwards, often with CRLF, before they
   * send it. A verifier that does not preserve whitespace — the DGII's — accepts that document, and
   * so must this one: refusing it answered an authentic e-CF with «error de firma digital». When the
   * strict check fails, the document is checked once more with only the whitespace between
   * elements removed (`compactXml`); text inside a value is never touched, so changing any value
   * still fails.
   */
  verify(signedXml: string): boolean {
    // The prolog is outside what the signature covers: a document type declared there would ride
    // along with an authentic signature into xml-crypto's parser (R-23).
    if (declaresDocumentType(signedXml)) return false;
    if (this.verifyExactly(signedXml)) return true;
    let compact: string;
    try {
      compact = compactXml(signedXml);
    } catch {
      return false;
    }
    return compact !== signedXml && this.verifyExactly(compact);
  }

  private verifyExactly(signedXml: string): boolean {
    const signature = /<(?:[\w-]+:)?Signature\b[\s\S]*<\/(?:[\w-]+:)?Signature>/.exec(signedXml)?.[0];
    const certificate = elementTexts(signedXml, 'X509Certificate')[0];
    if (!signature || !certificate) return false;
    const body = certificate.replace(/\s+/g, '');
    const pem = `-----BEGIN CERTIFICATE-----\n${(body.match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`;
    try {
      const verifier = new SignedXml({ publicCert: pem });
      verifier.loadSignature(signature);
      if (!verifier.checkSignature(signedXml)) return false;
      const references = verifier.getReferences();
      return references.length === 1 && (references[0].uri ?? '') === '';
    } catch {
      return false;
    }
  }

  /**
   * Código de seguridad: the DGII defines it as the first 6 characters of the document's
   * SignatureValue. It is embedded in the QR of the representación impresa.
   */
  securityCode(signedXml: string): string {
    const value = this.extractSignatureValue(signedXml);
    return value.replace(/\s+/g, '').substring(0, 6);
  }

  private extractSignatureValue(signedXml: string): string {
    const match = signedXml.match(/<(?:[\w-]+:)?SignatureValue[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?SignatureValue>/);
    if (!match) {
      throw new InternalServerError('einvoicing.do.signed_document_contains_no_signature_value');
    }
    return match[1];
  }
}
