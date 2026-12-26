import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { DgiiTransportError } from './dgii-delivery';

/** What a session needs of the token service: a token, and dropping one the DGII refused. */
export interface DgiiTokenSource {
  getToken(organizationId: string, certificate: LoadedCertificate, force?: boolean): Promise<string>;
  invalidate(organizationId: string): Promise<void>;
}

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

/**
 * One exchange with the DGII on behalf of a company and certificate: the bearer token it presents,
 * renewed once when the DGII refuses it (QA-19, 19-dic-2026).
 *
 * A token can stop being honoured before the time it was issued for — the DGII restarted, the
 * session was revoked, another instance renewed it. The answer is a 401, and it says nothing about
 * the document or about the DGII being down. Before this, the transport dropped the token in the
 * background and the document was recorded «En contingencia», to be sent again by the outbox
 * minutes later, while the DGII was answering perfectly well. Now the token is renewed — the
 * refused one dropped first, from this process and from the shared cache, then a fresh handshake —
 * and the same request is made again in the same attempt. Only a second refusal, of a token issued
 * moments before, stops: `DgiiSessionRefusedError`.
 *
 * Requests made concurrently in one session that are refused together renew once: the first to
 * notice starts the renewal and the others wait for it. A failed renewal (the DGII stopped
 * answering, the credentials were refused) is reported as such; the document never left.
 */
export class DgiiSession {
  private token: Promise<string> | null = null;
  /** The token whose refusal started the renewal in course, so it is renewed once. */
  private refused: string | null = null;

  constructor(
    private readonly tokens: DgiiTokenSource,
    readonly organizationId: string,
    private readonly certificate: LoadedCertificate,
  ) {}

  /** The token this session presents; the handshake, when one is needed, runs on first use. */
  current(): Promise<string> {
    this.token ??= this.tokens.getToken(this.organizationId, this.certificate);
    return this.token;
  }

  /** Makes `request` with the session's token, and once more with a renewed one if the DGII refuses it. */
  async call<T>(request: (token: string) => Promise<T>): Promise<T> {
    const presented = await this.current();
    try {
      return await request(presented);
    } catch (error) {
      if (!isTokenRefusal(error)) throw error;
      const renewed = await this.renew(presented);
      try {
        return await request(renewed);
      } catch (again) {
        if (isTokenRefusal(again)) {
          throw new DgiiSessionRefusedError(`HTTP 401 with a token issued for this request (${(again as DgiiTransportError).detail})`);
        }
        throw again;
      }
    }
  }

  private renew(refused: string): Promise<string> {
    if (this.refused !== refused || !this.token) {
      this.refused = refused;
      this.token = this.freshToken();
    }
    return this.token;
  }

  private async freshToken(): Promise<string> {
    await this.tokens.invalidate(this.organizationId);
    try {
      return await this.tokens.getToken(this.organizationId, this.certificate, true);
    } catch (error) {
      // The renewal failed: the request it was for was never repeated, so nothing reached the DGII.
      if (error instanceof DgiiCredentialsRefusedError || error instanceof DgiiTransportError) throw error;
      const detail = (error as Error)?.message ?? String(error);
      throw new DgiiTransportError(
        (error as { messageKey?: string })?.messageKey ?? 'einvoicing.transport.authority_unreachable',
        FiscalDelivery.NOT_DELIVERED,
        null,
        `token renewal failed: ${detail}`,
      );
    }
  }
}
