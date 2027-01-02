import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { AtomicCacheService } from '../../../cache/atomic-cache.service';
import { CryptoUtil } from '../../../shared/utils/crypto.util';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { AuthorityTokenBroker, IssuedToken } from '../authority-token-broker';
import { XmlSignatureService } from '../xml-signature.service';
import { SiiConfigService } from './sii-config.service';
import { SiiCredentialsRefusedError } from './sii-errors';
import { SiiTransportService } from './sii-transport.service';

/**
 * SII authentication with the taxpayer's certificate (*Autenticación automática*, F-48):
 *
 *   1. `CrSeed.getSeed` gives a seed, valid for two minutes;
 *   2. the seed is signed with the certificate — `<getToken><item><Semilla>…</Semilla></item>`, an
 *      enveloped signature over the whole document (`XmlSignatureService.signSha1Document`);
 *   3. `GetTokenFromSeed.getToken` exchanges it for a token, the cookie every upload and the
 *      parameter every query presents.
 *
 * The token is reused, as the SII asks («Se debe evitar solicitar token en cada conexión»), for every
 * instance: `AuthorityTokenBroker`, the same keeper the DGII's tokens have, per company and SII
 * environment, encrypted in the shared cache, one handshake across instances, and a refusal of the
 * credentials remembered for that certificate until a person says it was fixed.
 */
@Injectable()
export class SiiAuthService {
  private readonly logger = new Logger(SiiAuthService.name);
  /** A token is renewed this long before `SII_TOKEN_TTL_MS`, so none expires during an upload. */
  static readonly EXPIRY_SKEW_MS = 5 * 60_000;
  /** How long one instance may hold the handshake; a seed lives two minutes, a handshake far less. */
  static readonly HANDSHAKE_LOCK_MS = 20_000;
  static readonly WAIT_POLL_MS = 250;
  static readonly REFUSAL_MEMORY_MS = 15 * 60_000;
  private readonly tokens: AuthorityTokenBroker;

  constructor(
    private readonly config: SiiConfigService,
    private readonly transport: SiiTransportService,
    private readonly signatures: XmlSignatureService,
    @Inject(CACHE_MANAGER) sharedCache: Cache,
    atomic: AtomicCacheService,
    crypto: CryptoUtil,
  ) {
    this.tokens = new AuthorityTokenBroker(
      {
        authority: 'sii',
        expirySkewMs: SiiAuthService.EXPIRY_SKEW_MS,
        handshakeLockMs: SiiAuthService.HANDSHAKE_LOCK_MS,
        waitPollMs: SiiAuthService.WAIT_POLL_MS,
        refusalMemoryMs: SiiAuthService.REFUSAL_MEMORY_MS,
        refusalOf: (error) =>
          error instanceof SiiCredentialsRefusedError
            ? error.authorityMessages
            : null,
        refused: (messages) => new SiiCredentialsRefusedError(messages),
      },
      sharedCache,
      atomic,
      crypto,
      this.logger,
    );
  }

  /** One token per company and SII environment: a token of Maullín is no token for Palena. */
  private async scope(organizationId: string): Promise<string> {
    return `${organizationId}:${await this.config.environmentFor(organizationId)}`;
  }

  async getToken(
    organizationId: string,
    certificate: LoadedCertificate,
    force = false,
  ): Promise<string> {
    return this.tokens.token(
      await this.scope(organizationId),
      certificate,
      () => this.handshake(organizationId, certificate),
      force,
    );
  }

  async invalidate(organizationId: string): Promise<void> {
    await this.tokens.invalidate(await this.scope(organizationId));
  }

  /** The cause of a refusal was fixed (the person registered, the certificate replaced): try again. */
  async forgetRefusal(organizationId: string): Promise<void> {
    await this.tokens.forgetRefusal(await this.scope(organizationId));
  }

  private async handshake(
    organizationId: string,
    certificate: LoadedCertificate,
  ): Promise<IssuedToken> {
    const seed = await this.transport.seed(organizationId);
    // The SII's profile of the seed (*Autenticación automática*): the certificate's RSA-SHA1 over
    // the whole `getToken` document, as its schema fixes SHA-1 for every signature it receives.
    const signed = this.signatures.signSha1Document(
      seedDocument(seed),
      certificate,
      { root: 'getToken' },
    );
    return this.transport.token(organizationId, signed);
  }
}

/** The document the SII asks to be signed around its seed. The seed is digits (`SiiTransportService.seed`). */
export function seedDocument(seed: string): string {
  if (!/^\d{1,20}$/.test(seed)) throw new Error('A seed is digits.');
  return `<?xml version="1.0"?>\n<getToken><item><Semilla>${seed}</Semilla></item></getToken>`;
}
