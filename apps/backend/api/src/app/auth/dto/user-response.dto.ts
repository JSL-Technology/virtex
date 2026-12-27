import { Expose, Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  AuthUserContract,
  CompanyAvailabilityContract,
  LanguageCode,
  LocaleContextContract,
  RegionalFormat,
  OrganizationContract,
  PlatformModule,
  RoleContract,
  ProductAccessContract,
  SaasFeatureKey,
  UserStatusValue,
} from '@virtex/shared/types';
import { SUPPORTED_LANGUAGES } from '@virtex/shared/types';
import { STORED_PICTURES, type ShowsStoredPictures, type StoredPictureSlot } from '../../storage/stored-pictures';
import { LOCALE_SUBJECT, type LocaleSlot, type ReceivesLocaleContext } from '../../i18n/locale-subjects';

export class OrganizationResponseDto implements OrganizationContract, ShowsStoredPictures {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  legalName: string;

  /** El identificador de la empresa en la URL: `/e/nortex-comercial/...`. */
  @ApiProperty()
  @Expose()
  slug: string;

  @ApiPropertyOptional()
  @Expose()
  taxId: string | null;

  /**
   * A link to the company's logo, good for a few hours, or null. Set at the edge from
   * `logoStorageKey` (`StoredPictureLinksInterceptor`): the row keeps the key, never a URL.
   */
  @ApiPropertyOptional()
  @Expose()
  logoUrl: string | null;

  /** The logo's storage key, carried from the entity to the edge and never sent (`toJSON`). */
  @Expose({ toClassOnly: true })
  logoStorageKey?: string | null;

  @ApiPropertyOptional()
  @Expose()
  subscriptionStatus: string | null;

  @ApiPropertyOptional()
  @Expose()
  gracePeriodEnd: string | null;

  /**
   * Where the tenant is, and therefore how its numbers read.
   *
   * Exposed because the browser cannot infer any of it. It knows the reader's timezone and the
   * reader's locale, and an ERP needs the tenant's: an entry posted on the first of the month in
   * Santo Domingo renders as the last day of the previous month for somebody reading from
   * Los Angeles, which inside a closed period is a reconciliation error rather than a cosmetic
   * one. `booksLanguage` travels for the same reason — the ledger is in the statutory language
   * of the country, whoever is reading it.
   */
  @ApiPropertyOptional()
  @Expose()
  // The entity stores it as `country` (ISO 3166-1 alpha-2); the field was never mapped, so every
  // session reported no country and amounts were formatted with a neutral locale.
  @Transform(({ obj }) => isoCountry(obj.countryCode) ?? isoCountry(obj.country))
  countryCode: string | null;

  @ApiPropertyOptional()
  @Expose()
  currency: string | null;

  /** The IANA zone the company's books are dated in: always one (`organizations.timezone`, NOT NULL). */
  @ApiProperty()
  @Expose()
  timezone: string;

  /** The language the company's books are kept in: always one (`CHK_organizations_books_language`). */
  @ApiProperty({ enum: SUPPORTED_LANGUAGES })
  @Expose()
  booksLanguage: LanguageCode;

  /**
   * What this company's plan includes, for the active company of a session — so the client offers
   * only the screens the API will serve (IA-01, IA-02). Not on the entity: `SessionCompositionInterceptor`
   * stamps it at the edge, the way `localeContext` is, so no call site can forget it.
   */
  @ApiPropertyOptional({ type: [String] })
  @Expose()
  features?: SaasFeatureKey[];

  /**
   * The products this company works under and whether each is in service, so the client offers
   * only what the API will serve (`ProductAccessGuard`). Stamped at the edge by
   * `SessionCompositionInterceptor`, from the control plane, like `features`.
   */
  @ApiPropertyOptional()
  @Expose()
  products?: ProductAccessContract[];

  /**
   * Whether the company can be served at all, as the control plane places it, and if not, why:
   * the reason every one of its routes would answer with (`CompanyPlacementGuard`). Stamped at the
   * edge by `SessionCompositionInterceptor`, like `products`.
   */
  @ApiPropertyOptional()
  @Expose()
  availability?: CompanyAvailabilityContract;

  /**
   * The platform modules its products in service run on: the client offers a module only when it
   * is here (`ProductAccessGuard` decides every request with the same reading). Stamped at the edge
   * by `SessionCompositionInterceptor`.
   */
  @ApiPropertyOptional({ type: [String] })
  @Expose()
  modules?: PlatformModule[];

  // NOT exposed, deliberately: stripeCustomerId / stripeSubscriptionId. The client has no use
  // for them and they are valuable to an attacker enumerating billing accounts.

  /** Its logo, which storage links when the company is sent (`StoredPictureLinksInterceptor`). */
  [STORED_PICTURES](): readonly StoredPictureSlot[] {
    return [{ storageKey: this.logoStorageKey, fallback: null, show: (url) => (this.logoUrl = url) }];
  }

  /** What is sent: everything but the storage key, which is ours and only ever linked. */
  toJSON(): Record<string, unknown> {
    return sentWithout(this, 'logoStorageKey');
  }
}

export class RoleResponseDto implements RoleContract {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  name: string;

  @ApiPropertyOptional()
  @Expose()
  description: string | null;

  @ApiProperty({ type: [String] })
  @Expose()
  permissions: string[];

  @ApiProperty()
  @Expose()
  isSystemRole: boolean;
}

/**
 * Serialised representation of a user.
 *
 * `implements AuthUserContract` is the point of this class: the contract lives in
 * `@virtex/shared/types` and the frontend `User` interface extends the same declaration, so a
 * field that exists on one side and not the other is now a compile error.
 *
 * Previously this DTO omitted `roles`, `avatarUrl`, `phone`, `jobTitle`, `department`,
 * `isEmailVerified` and `isOnline` while the frontend declared them (several as required) and
 * rendered them. Because serialisation runs with `excludeExtraneousValues: true`, those fields
 * were silently dropped from every response: the members list always showed "Sin rol", the role
 * dropdown never preselected, and the profile screen could not render — or persist — the user's
 * own phone number.
 *
 * Note what is still absent, deliberately: password hashes, TOTP secrets, backup codes,
 * invitation/reset tokens and the entire `security` relation. `ForbiddenUserFields` in the
 * contract enforces that at the type level.
 */
export class UserResponseDto implements AuthUserContract, ShowsStoredPictures, ReceivesLocaleContext {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  email: string;

  @ApiProperty()
  @Expose()
  firstName: string;

  @ApiProperty()
  @Expose()
  lastName: string;

  @ApiProperty({ enum: ['PENDING', 'ACTIVE', 'INACTIVE', 'ARCHIVED', 'BLOCKED'] })
  @Expose()
  status: UserStatusValue;

  /**
   * Always an array. The UI does `user.roles.map(...)`, so `undefined` here is a runtime crash
   * rather than an empty state — normalise instead of leaving it optional.
   */
  @ApiProperty({ type: [RoleResponseDto] })
  @Expose()
  @Type(() => RoleResponseDto)
  @Transform(({ value }) => value ?? [], { toClassOnly: true })
  roles: RoleResponseDto[];

  @ApiProperty({ type: [String] })
  @Expose()
  @Transform(({ value }) => value ?? [], { toClassOnly: true })
  permissions: string[];

  @ApiPropertyOptional()
  @Expose()
  organizationId: string | null;

  @ApiPropertyOptional({ type: OrganizationResponseDto })
  @Expose()
  @Type(() => OrganizationResponseDto)
  @Transform(({ value }) => value ?? null, { toClassOnly: true })
  organization: OrganizationResponseDto | null;

  @ApiProperty({ type: [OrganizationResponseDto] })
  @Expose()
  @Type(() => OrganizationResponseDto)
  @Transform(({ value }) => value ?? [], { toClassOnly: true })
  organizations: OrganizationResponseDto[];

  // ---- Profile ----
  /**
   * The person's photo: a link to the one they uploaded (good for a few hours, set at the edge from
   * `avatarStorageKey` by `StoredPictureLinksInterceptor`), else the one their identity provider
   * gave, else null.
   */
  @ApiPropertyOptional()
  @Expose()
  avatarUrl: string | null;

  /** The uploaded photo's storage key, carried from the entity to the edge and never sent (`toJSON`). */
  @Expose({ toClassOnly: true })
  avatarStorageKey?: string | null;

  @ApiPropertyOptional()
  @Expose()
  phone: string | null;

  @ApiPropertyOptional()
  @Expose()
  jobTitle: string | null;

  @ApiPropertyOptional()
  @Expose()
  department: string | null;

  @ApiPropertyOptional()
  @Expose()
  preferredLanguage: LanguageCode | null;

  /** This person's own date, number and time format, over the company's (`RegionalFormat`). */
  @ApiPropertyOptional()
  @Expose()
  regionalFormat: RegionalFormat | null;

  /**
   * Country, currency, timezone and formatting locale for this session.
   *
   * Filled by `LocaleInterceptor` rather than by the twenty-odd `plainToInstance` call sites, so
   * there is no call site that can forget it. `@Expose()` without a source property because the
   * value is computed at the edge, not read off the entity.
   */
  @ApiPropertyOptional()
  @Expose()
  localeContext: LocaleContextContract | null;

  // ---- Account state ----
  @ApiProperty()
  @Expose()
  @Transform(({ value }) => value ?? false, { toClassOnly: true })
  isEmailVerified: boolean;

  @ApiProperty()
  @Expose()
  @Transform(({ value }) => value ?? false, { toClassOnly: true })
  isPhoneVerified: boolean;

  @ApiProperty()
  @Expose()
  @Transform(({ value }) => value ?? false, { toClassOnly: true })
  isTwoFactorEnabled: boolean;

  @ApiProperty()
  @Expose()
  @Transform(({ value }) => value ?? false, { toClassOnly: true })
  isOnline: boolean;

  @ApiPropertyOptional()
  @Expose()
  lastActivity: string | null;

  @ApiPropertyOptional()
  @Expose()
  createdAt: string | null;

  // ---- Impersonation context ----
  @ApiPropertyOptional()
  @Expose()
  isImpersonating?: boolean;

  @ApiPropertyOptional()
  @Expose()
  originalUserId?: string | null;

  /**
   * Their photo — the one they uploaded over the one their identity provider gave — and the logo of
   * every company they carry, which storage links when the person is sent.
   */
  [STORED_PICTURES](): readonly StoredPictureSlot[] {
    const companies = new Set<OrganizationResponseDto>();
    for (const company of [this.organization, ...(this.organizations ?? [])]) {
      if (company instanceof OrganizationResponseDto) companies.add(company);
    }
    return [
      { storageKey: this.avatarStorageKey, fallback: this.avatarUrl, show: (url) => (this.avatarUrl = url) },
      ...[...companies].flatMap((company) => company[STORED_PICTURES]()),
    ];
  }

  /**
   * The locale context the edge stamps on every serialised person (`LocaleInterceptor`): read in
   * their current company, with their own format over the company's. The company also shows the
   * books currency from its settings, which the entity does not carry (QA A-12).
   */
  [LOCALE_SUBJECT](): LocaleSlot {
    const organization = this.organization;
    return {
      tenant: organization,
      personalFormat: this.regionalFormat ?? null,
      receive: (context, tenantCurrency) => {
        if (organization) organization.currency = tenantCurrency;
        this.localeContext = context;
      },
    };
  }

  /** What is sent: everything but the storage key, which is ours and only ever linked. */
  toJSON(): Record<string, unknown> {
    return sentWithout(this, 'avatarStorageKey');
  }
}

/** An ISO 3166-1 alpha-2 code, or null: a free-text country is not a jurisdiction to format by. */
/**
 * A DTO as it is sent: every property but `internal` — a storage key, which the edge turns into a
 * link and which never leaves the server. Left out rather than set to `undefined`, so what `toJSON`
 * returns is exactly what a client may see.
 */
function sentWithout<T extends object>(dto: T, internal: keyof T & string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(dto).filter(([key]) => key !== internal));
}

function isoCountry(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/**
 * The serialised users in a response, one level deep — what the edge stamps session facts on
 * (`LocaleInterceptor`, `SessionCompositionInterceptor`).
 *
 * One level is enough for every shape the API actually returns — the DTO itself, `{ user }`,
 * and `{ data: User[] }` — and a full deep walk over an arbitrary payload would be a cost paid
 * on every request to catch a case that does not exist.
 */
export function serializedUsersIn(body: unknown): UserResponseDto[] {
  if (body === null || typeof body !== 'object') return [];
  if (body instanceof UserResponseDto) return [body];
  const values = Array.isArray(body) ? body : Object.values(body as Record<string, unknown>);
  const users: UserResponseDto[] = [];
  for (const value of values) {
    if (value instanceof UserResponseDto) users.push(value);
    else if (Array.isArray(value)) for (const item of value) if (item instanceof UserResponseDto) users.push(item);
  }
  return users;
}

