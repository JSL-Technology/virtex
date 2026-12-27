import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '../../users/entities/user.entity/user.entity';
import { TenantOnboardingService } from './tenant-onboarding.service';
import { isDevLikeEnvironment } from '../../config/environment';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Seeds a ready-to-use administrator for local development so a login exists without registering
 * one by hand on every fresh database.
 *
 * Three rules keep this from being a backdoor, and together they are the whole safety of the
 * feature — a seeded account with a known password reaching a real deployment is a textbook
 * critical vulnerability (CWE-798):
 *
 *  1. It runs only where `isDevLikeEnvironment()` is true — the project's ALLOW-list. The previous
 *     guard was `NODE_ENV === 'production'`, a deny-list that admitted every other value including
 *     an unset one, which the configuration schema then resolved to `development`.
 *  2. It is opt-in, affirmatively: `DEV_SEED=true` in `main.ts`. The default is to create nothing.
 *  3. The password is never a literal in this file. It is taken from `DEV_SEED_PASSWORD` or
 *     generated per boot and printed once.
 *
 * It is also idempotent (skips if the user exists) and never throws into application boot: a seed
 * that fails creates nothing and says why.
 *
 * It reuses {@link TenantOnboardingService.provisionTenantDirect} — the same `materializeAccount` the
 * paid signup uses — so the seeded tenant is a real one (organization, administrator role, chart of
 * accounts), not a hand-assembled shell that would drift from how tenants are actually created.
 */
@Injectable()
export class DevTenantSeeder {
  private readonly logger = new Logger(DevTenantSeeder.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly registration: TenantOnboardingService,
    private readonly config: ConfigService,
  ) {}

  /**
   * A password nobody knows in advance, and that the product's own policy would accept.
   *
   * The literal that used to be here — `dev12345` — was a credential committed to the repository
   * (CWE-798), eight characters long, and therefore also BELOW the twelve-character minimum this
   * same product publishes at `GET /auth/password-policy`. The one code path that created an
   * administrator was the one path that did not honour the password rules.
   *
   * 32 bytes of base64url guarantee the length and the lower/upper/digit mix that
   * `PASSWORD_POLICY_REGEX` asks for; the suffix guarantees it deterministically rather than by
   * luck, so a seed can never fail validation on an unlucky draw.
   */
  private generatePassword(): string {
    return `${randomBytes(24).toString('base64url')}Aa1!`;
  }

  async seed(): Promise<void> {
    // The project's allow-list, not `NODE_ENV !== 'production'`. Defence in depth behind the same
    // gate in main.ts: a seeded administrator must be impossible to create outside development
    // even if the caller's gate is ever removed or weakened.
    if (!isDevLikeEnvironment()) {
      this.logger.warn(
        // env-gating-allow: reported in the log line, not used to decide anything. The
        // decision is the isDevLikeEnvironment() call above.
        { event: 'dev_seed_refused', nodeEnv: process.env['NODE_ENV'] ?? '<unset>' },
        'Refusing to seed a development user outside development/test.',
      );
      return;
    }

    const email = this.config.get<string>('DEV_SEED_EMAIL') || 'dev@virtex.local';
    // Configured or generated — never a literal from the source. When it is generated it is
    // printed once below, because a password nobody can read is a login nobody can use.
    const configuredPassword = this.config.get<string>('DEV_SEED_PASSWORD');
    const password = configuredPassword || this.generatePassword();
    const passwordIsGenerated = !configuredPassword;
    const organizationName = this.config.get<string>('DEV_SEED_ORG') || 'Virtex Dev';
    const countryCode = this.config.get<string>('DEV_SEED_COUNTRY') || 'DO';

    /** Say the password only when we generated it, and say it exactly once. */
    const announce = (detail: string) =>
      this.logger.warn(
        passwordIsGenerated
          ? `${detail} — password: ${password} (generated for this boot; DEVELOPMENT ONLY)`
          : `${detail} — password: the configured DEV_SEED_PASSWORD (DEVELOPMENT ONLY)`,
      );

    // The development account this seeder creates: whom its address names
    // (`user_mail_recipient`), then their row, read as them — the boot acts for nobody, and a
    // person's row is theirs or their companies' (`UserRowSecurity1790201900000`).
    const [seeded] = (await this.db.query(`SELECT id FROM public.user_mail_recipient($1)`, [email])) as Array<{ id: string }>;
    const existing = seeded
      ? await this.db.withinPerson(seeded.id, () =>
          // tenant-scope-guard-allow: `users` lleva sus políticas; la fila propia, leída como su persona (`users_own`).
          this.db.getRepository(User).findOne({ where: { id: seeded.id } }),
        )
      : null;
    if (existing) {
      this.logger.log(`Dev user already present: ${existing.email} (login ready).`);
      return;
    }

    // A real tenant or none. This used to fall back to a «minimal» one — no country, so no chart of
    // accounts, no taxes, no ledger — «so a login still exists», and to repair it on the next boot.
    // A company with no market cannot be stored any more (`CompanyCountryIsOneFact1790203700000`),
    // and a login into a company that can post nothing is no development tenant: the error says
    // what is missing, and the next boot tries again.
    try {
      await this.registration.provisionTenantDirect({
        email,
        password,
        firstName: 'Dev',
        lastName: 'User',
        organizationName,
        countryCode,
        taxpayerKind: 'company',
      });
      announce(`Seeded DEV admin ${email} in org "${organizationName}" (${countryCode})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Dev seed failed; no dev user created: ${message}`);
    }
  }
}
