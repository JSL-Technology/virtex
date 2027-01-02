import { BadRequestError } from '../../i18n/localized.exception';
import { FiscalRangeSecretKind } from '../entities/fiscal-document-range.entity';
import {
  assertAuthorises,
  readAuthorisedFolios,
} from '../regimes/cl/authorised-folios';

/**
 * What an authority issues with a range, checked against the range before the range is kept
 * (F-47).
 *
 * A range whose secret is missing, or is another range's, draws its numbers and fails only when a
 * document is built from one: the number is spent and the document is not issued. So a secret is
 * required wherever the market's authority issues one, it is the kind that authority issues —
 * which is the market's fact, not the caller's, and no longer stated by the caller at all — and it
 * is checked here, once, for what can be checked of it.
 */
export interface RangeSecretSubject {
  /** The company's identifier as recorded (`organizations.tax_id`), or null when it has none. */
  companyTaxId: string | null;
  /** The range being registered. */
  documentType: string;
  from: number;
  to: number;
}

/**
 * The secret as it will be stored, checked for the kind the market's authority issues.
 *
 * Exhaustive over the kinds: a kind added to the enum without a check here does not compile.
 *
 * @throws BadRequestError naming what is wrong, in the authority's own terms.
 */
export function checkedRangeSecret(
  kind: FiscalRangeSecretKind,
  secret: string,
  subject: RangeSecretSubject,
): string {
  switch (kind) {
    case FiscalRangeSecretKind.AUTHORISED_FOLIOS: {
      // The SII's file, read whole and checked: well-formed, its key the one its CAF names, and the
      // company's, for this type and exactly these folios (`authorised-folios.ts`). The file is
      // kept as it was delivered: the timbre carries its CAF «tal como fue entregado».
      if (!subject.companyTaxId)
        throw new BadRequestError(
          'einvoicing.cl.organization_has_no_rut_sii_does',
        );
      assertAuthorises(readAuthorisedFolios(secret), {
        issuerRut: subject.companyTaxId,
        documentType: subject.documentType,
        from: subject.from,
        to: subject.to,
      });
      return secret;
    }
    case FiscalRangeSecretKind.TECHNICAL_KEY: {
      // The DIAN's ClaveTécnica, which it shows with the numbering resolution. It publishes no
      // checksum or shape for it beyond being one token: what proves it is the CUFE the DIAN
      // validates with it. So a key with whitespace inside — two pasted, or a line — is refused,
      // and the rest is the DIAN's to judge.
      const key = secret.trim();
      if (!/^\S+$/.test(key))
        throw new BadRequestError('einvoicing.co.technical_key_malformed');
      return key;
    }
    default:
      return unknownKind(kind);
  }
}

function unknownKind(kind: never): never {
  throw new Error(
    `No check is defined for the range secret kind ${String(kind)}.`,
  );
}
