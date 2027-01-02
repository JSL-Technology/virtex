import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { DgiiTransportError } from './dgii-delivery';
import { AuthoritySession, AuthoritySessionPolicy, AuthorityTokenSource } from '../authority-session';

/** Whether a failed exchange is the DGII refusing the bearer token (HTTP 401) rather than the document. */
export function isTokenRefusal(error: unknown): boolean {
  return error instanceof DgiiTransportError && error.httpStatus === 401 && !(error instanceof DgiiSessionRefusedError);
}

/**
 * The DGII refused a token it had just issued. The authority answers, so this is not an outage and
 * not a contingency: authentication and the service asked belong to different environments, or the
 * DGII has the session in a state a retry within minutes will not change. A configuration to look
 * at, retried on the outbox's settings schedule. Nothing about the document reached the DGII.
 */
export class DgiiSessionRefusedError extends DgiiTransportError {
  constructor(detail: string) {
    super('einvoicing.transport.authority_session_refused', FiscalDelivery.NOT_DELIVERED, 401, detail);
  }
}

/** The DGII's reading of a token refusal and of a failed renewal (`AuthoritySession`). */
const DGII_SESSION: AuthoritySessionPolicy = {
  isTokenRefusal,
  sessionRefused: (detail) => new DgiiSessionRefusedError(`HTTP 401: ${detail}`),
  isOwnError: (error) => error instanceof DgiiCredentialsRefusedError || error instanceof DgiiTransportError,
  renewalFailed: (error) =>
    new DgiiTransportError(
      (error as { messageKey?: string })?.messageKey ?? 'einvoicing.transport.authority_unreachable',
      FiscalDelivery.NOT_DELIVERED,
      null,
      `token renewal failed: ${(error as Error)?.message ?? String(error)}`,
    ),
};

/**
 * One exchange with the DGII on behalf of a company and certificate: the bearer token it presents,
 * renewed once when the DGII refuses it with a 401 (QA-19, 19-dic-2026).
 *
 * Before this, the transport dropped the token in the background and the document was recorded
 * «En contingencia», to be sent again by the outbox minutes later, while the DGII was answering
 * perfectly well. The renewal is `AuthoritySession`'s, the same the SII's session makes; a second
 * refusal is `DgiiSessionRefusedError`.
 */
export class DgiiSession extends AuthoritySession {
  constructor(tokens: AuthorityTokenSource, organizationId: string, certificate: LoadedCertificate) {
    super(tokens, organizationId, certificate, DGII_SESSION);
  }
}
