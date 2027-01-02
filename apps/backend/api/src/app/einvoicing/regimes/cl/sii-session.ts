import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import {
  AuthoritySession,
  AuthoritySessionPolicy,
  AuthorityTokenSource,
} from '../authority-session';
import {
  SiiCredentialsRefusedError,
  SiiSessionRefusedError,
  SiiTokenRefusedError,
  SiiTransportError,
} from './sii-errors';

/** The SII's reading of a token refusal and of a failed renewal (`AuthoritySession`). */
const SII_SESSION: AuthoritySessionPolicy = {
  isTokenRefusal: (error) => error instanceof SiiTokenRefusedError,
  sessionRefused: (detail) => new SiiSessionRefusedError(detail),
  isOwnError: (error) =>
    error instanceof SiiCredentialsRefusedError ||
    error instanceof SiiTransportError,
  renewalFailed: (error) =>
    new SiiTransportError(
      (error as { messageKey?: string })?.messageKey ??
        'einvoicing.transport.authority_unreachable',
      FiscalDelivery.NOT_DELIVERED,
      null,
      `token renewal failed: ${(error as Error)?.message ?? String(error)}`,
    ),
};

/**
 * One exchange with the SII on behalf of a company and certificate: its token, renewed once when the
 * SII does not honour it (`DTEUpload` STATUS 5; a query's 001, 002 or 003), and the request made
 * again in the same attempt. A second refusal, of a token issued moments before, is
 * `SiiSessionRefusedError`: a configuration to look at, not an outage.
 */
export class SiiSession extends AuthoritySession {
  constructor(
    tokens: AuthorityTokenSource,
    organizationId: string,
    certificate: LoadedCertificate,
  ) {
    super(tokens, organizationId, certificate, SII_SESSION);
  }
}
