import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { AuthorityTransportError } from '../authority-delivery';
import { FiscalCredentialsRefusedError } from '../fiscal-regime.types';

/** A failed exchange with the SII (`AuthorityTransportError`), with what is known of its delivery. */
export class SiiTransportError extends AuthorityTransportError {}

/**
 * The SII did not honour the token presented: `DTEUpload` answered STATUS 5 («No está
 * autenticado»), or a query answered 001/002/003 (cookie or token inactive, token unknown). Nothing
 * of the request was processed; the session renews the token and asks again (`SiiSession`).
 */
export class SiiTokenRefusedError extends SiiTransportError {
  constructor(detail: string) {
    super(
      'einvoicing.transport.authority_token_rejected',
      FiscalDelivery.NOT_DELIVERED,
      null,
      detail,
    );
  }
}

/**
 * The SII refused a token it had just issued. It answers, so this is no outage and no contingency:
 * a configuration for a person to look at. Nothing about the document reached the SII.
 */
export class SiiSessionRefusedError extends SiiTransportError {
  constructor(detail: string) {
    super(
      'einvoicing.transport.authority_session_refused',
      FiscalDelivery.NOT_DELIVERED,
      null,
      detail,
    );
  }
}

/**
 * The SII refused the taxpayer's CREDENTIALS (audit 2026-12-13, F-02, as for the DGII): a signature
 * whose key is not the certificate's (GetTokenFromSeed 21), a signature it cannot verify (05), a
 * person not registered to authenticate with a certificate (-07), an authentication refused (-3).
 * No retry changes it; the exchange is suspended for the company until a person says it was fixed.
 */
export class SiiCredentialsRefusedError extends FiscalCredentialsRefusedError {
  constructor(messages: readonly string[]) {
    super('einvoicing.cl.authority_refused_credentials', messages, 'CL');
  }
}
