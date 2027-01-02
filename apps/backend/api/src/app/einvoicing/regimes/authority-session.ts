import type { LoadedCertificate } from '../services/certificate-vault.service';

/** What a session needs of a token service: a token, and dropping one the authority refused. */
export interface AuthorityTokenSource {
  getToken(
    organizationId: string,
    certificate: LoadedCertificate,
    force?: boolean,
  ): Promise<string>;
  invalidate(organizationId: string): Promise<void>;
}

/** How one authority says it refused a token, and what the session reports when it refuses twice. */
export interface AuthoritySessionPolicy {
  /** Whether `error` is the authority refusing the token presented, not the request it came with. */
  isTokenRefusal(error: unknown): boolean;
  /** The authority refused a token it had just issued. */
  sessionRefused(detail: string): Error;
  /** The renewal failed for a reason that is not already one of this authority's own errors. */
  renewalFailed(error: unknown): Error;
  /** Whether `error` is already one of this authority's own errors, reported as it is. */
  isOwnError(error: unknown): boolean;
}

/**
 * One exchange with an authority on behalf of a company and certificate: the token it presents,
 * renewed once when the authority refuses it (the DGII's since QA-19; the SII's since F-48).
 *
 * A token can stop being honoured before the time it was issued for — the authority restarted, the
 * session was revoked, another instance renewed it. The answer says nothing about the document or
 * about the authority being down. So the token is renewed — the refused one dropped first, from
 * this process and from the shared cache, then a fresh handshake — and the same request is made
 * again in the same attempt. Only a second refusal, of a token issued moments before, stops:
 * `sessionRefused`.
 *
 * Requests made concurrently in one session that are refused together renew once: the first to
 * notice starts the renewal and the others wait for it. A failed renewal (the authority stopped
 * answering, the credentials were refused) is reported as such; the document never left.
 */
export class AuthoritySession {
  private token: Promise<string> | null = null;
  /** The token whose refusal started the renewal in course, so it is renewed once. */
  private refused: string | null = null;

  constructor(
    private readonly tokens: AuthorityTokenSource,
    readonly organizationId: string,
    private readonly certificate: LoadedCertificate,
    private readonly policy: AuthoritySessionPolicy,
  ) {}

  /** The token this session presents; the handshake, when one is needed, runs on first use. */
  current(): Promise<string> {
    this.token ??= this.tokens.getToken(this.organizationId, this.certificate);
    return this.token;
  }

  /** Makes `request` with the session's token, and once more with a renewed one if the authority refuses it. */
  async call<T>(request: (token: string) => Promise<T>): Promise<T> {
    const presented = await this.current();
    try {
      return await request(presented);
    } catch (error) {
      if (!this.policy.isTokenRefusal(error)) throw error;
      const renewed = await this.renew(presented);
      try {
        return await request(renewed);
      } catch (again) {
        if (this.policy.isTokenRefusal(again)) {
          throw this.policy.sessionRefused(
            `refused a token issued for this request (${(again as { detail?: string }).detail ?? (again as Error)?.message})`,
          );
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
      return await this.tokens.getToken(
        this.organizationId,
        this.certificate,
        true,
      );
    } catch (error) {
      // The renewal failed: the request it was for was never repeated, so nothing reached the authority.
      if (this.policy.isOwnError(error)) throw error;
      throw this.policy.renewalFailed(error);
    }
  }
}
