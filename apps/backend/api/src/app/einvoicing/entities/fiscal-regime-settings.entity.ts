import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { sealedValueCheck } from '../../shared/utils/crypto.util';
import { Organization } from '../../organizations/entities/organization.entity';
import { marketFieldsCheck } from './fiscal-settings-by-market';

/**
 * Which of the authority's two worlds the tenant is transmitting to.
 *
 * Every one of these regimes runs a certification environment alongside production, and a taxpayer
 * must pass it before their production traffic is accepted. Normalised here to two names because
 * the authorities cannot agree on the coding and each regime translates it: Colombia writes `1` for
 * production and `2` for tests; **Ecuador writes them the other way round**, `1` for tests and `2`
 * for production. A single stored digit reused across regimes would be right in one country and
 * silently wrong in the next — a document filed against the wrong environment is not a filing.
 */
export enum FiscalEnvironment {
  /** Real documents with legal effect. */
  PRODUCTION = 'PRODUCTION',
  /** The authority's certification environment: the formal test set. No fiscal effect. */
  CERTIFICATION = 'CERTIFICATION',
  /**
   * The authority's PRE-certification environment, where it runs one apart from certification
   * (the DGII's TesteCF): integration, load and certificate-change tests, before applying and
   * whenever something changes. No fiscal effect. Offered only where the market declares it
   * (`MarketEInvoicing.environments`); the DGII forbids testing in production and mixing
   * environments (*Estándares de Comportamiento Esperado en la Integración*, «Ambientes FE»).
   */
  TEST = 'TEST',
}

/** Every environment value the column may hold. */
export const FISCAL_ENVIRONMENTS: readonly FiscalEnvironment[] = [
  FiscalEnvironment.TEST,
  FiscalEnvironment.CERTIFICATION,
  FiscalEnvironment.PRODUCTION,
];

/**
 * The per-tenant configuration an e-invoicing regime needs and the signup does not collect.
 *
 * ## Why not `organizations.fiscal_profile`
 *
 * That column holds what `country-profiles.ts` asks for at registration — `regimenFiscal`,
 * `condicionIva`, `puntoVenta`, `cnae` — which is the tenant's fiscal identity. What a regime
 * needs to build a document is operational and arrives later, from a different administrative act:
 * the DIAN's technical key and resolution, the SRI's establishment and emission point, the IBGE
 * codes and série of a Brazilian establishment. Mixing the two would mean the signup form asking
 * for values the tenant cannot have yet, and blocking registration on them.
 *
 * ## The secret
 *
 * Colombia's `ClaveTécnica` is a shared secret and an input to the CUFE. It is stored on the
 * *range* it belongs to (`fiscal_document_ranges.encrypted_secret`), encrypted, and not here —
 * because it is issued with the resolution that grants the numbers, and it changes when the
 * resolution does.
 */
@Entity({ name: 'fiscal_regime_settings' })
@Check(
  'CHK_fiscal_regime_settings_suspension_messages',
  `"authority_suspension_messages" IS NULL OR jsonb_typeof("authority_suspension_messages") = 'array'`,
)
@Check('CHK_fiscal_regime_settings_environment', `"environment" IN ('TEST', 'CERTIFICATION', 'PRODUCTION')`)
@Check(
  'CHK_fiscal_regime_settings_suspension',
  `("authority_suspended_at" IS NULL) = ("authority_suspended_environment" IS NULL)`,
)
@Check('CHK_fiscal_regime_settings_credential_scheme', `"credential_scheme" IS NULL OR "credential_scheme" IN ('BEARER', 'BASIC')`)
@Check('CHK_fiscal_regime_settings_endpoint_https', `"transmission_endpoint" IS NULL OR "transmission_endpoint" LIKE 'https://%'`)
// The transmission credential, sealed by `CryptoUtil`: the column admits nothing else.
@Check('CHK_fiscal_regime_settings_credential_ciphertext_sealed', sealedValueCheck('credential_ciphertext'))
@Check('CHK_fiscal_regime_settings_status_endpoint_https', `"status_endpoint" IS NULL OR "status_endpoint" LIKE 'https://%'`)
// The issuer resolution is one fact, of up to six digits (F-48); which market has one is below.
@Check(
  'CHK_fiscal_regime_settings_issuer_resolution',
  `("issuer_resolution_number" IS NULL) = ("issuer_resolution_date" IS NULL) AND ` +
    `("issuer_resolution_number" IS NULL OR "issuer_resolution_number" BETWEEN 0 AND 999999)`,
)
// Each setting only in the settings of a market that declares it (F-62).
@Check('CHK_fiscal_regime_settings_market_fields', marketFieldsCheck())
@Index('UQ_fiscal_regime_settings_org_country', ['organizationId', 'countryCode'], { unique: true })
export class FiscalRegimeSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'organization_id',
    foreignKeyConstraintName: 'FK_fiscal_regime_settings_organization',
  })
  organization: Organization;

  /** ISO 3166-1 alpha-2 of the regime this configures. */
  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  /**
   * Production or certification.
   *
   * Defaults to certification, and deliberately: a tenant who has configured a certificate but not
   * yet passed homologation should be sending to the test environment, and a default of production
   * would have them filing documents with legal effect on their first attempt.
   */
  @Column({
    name: 'environment',
    type: 'varchar',
    length: 16,
    default: FiscalEnvironment.CERTIFICATION,
  })
  environment: FiscalEnvironment;

  /** Ecuador: the SRI's three-digit establishment code. */
  @Column({ name: 'establishment', type: 'varchar', length: 8, nullable: true })
  establishment?: string | null;

  /** Ecuador: the SRI's three-digit emission point within the establishment. */
  @Column({ name: 'emission_point', type: 'varchar', length: 8, nullable: true })
  emissionPoint?: string | null;

  /**
   * Ecuador and Brazil: the digits the issuer chooses that make two otherwise identical documents
   * distinguishable in the access key. Eight digits in both.
   */
  @Column({ name: 'numeric_code', type: 'varchar', length: 16, nullable: true })
  numericCode?: string | null;

  /** Brazil: IBGE code of the issuer's state — `35` São Paulo, `33` Rio de Janeiro. */
  @Column({ name: 'state_code', type: 'varchar', length: 8, nullable: true })
  stateCode?: string | null;

  /** Brazil: IBGE code of the issuing municipality, seven digits. */
  @Column({ name: 'municipality_code', type: 'varchar', length: 16, nullable: true })
  municipalityCode?: string | null;

  /** Colombia: the invoicing resolution the ranges were granted by. */
  @Column({ name: 'resolution_number', type: 'varchar', length: 64, nullable: true })
  resolutionNumber?: string | null;

  /**
   * Chile: the city the DTE may state beside the comuna of origin (`CiudadOrigen`, optional), as long
   * as the SII's schema takes it (`CiudadType`, 20). The giro and activity code are the company's
   * fiscal profile, and the address and comuna of origin the company's own address (L-8b3c).
   */
  @Column({ name: 'origin_city', type: 'varchar', length: 20, nullable: true })
  originCity?: string | null;

  /**
   * Chile: the resolution by which the SII authorised the company to issue DTE — `NroResol` and
   * `FchResol` of every envío's carátula (F-48). The SII publishes them among the company's data in
   * the environment it works in; the certification environment has its own. Both or neither.
   */
  @Column({ name: 'issuer_resolution_number', type: 'integer', nullable: true })
  issuerResolutionNumber?: number | null;

  @Column({ name: 'issuer_resolution_date', type: 'date', nullable: true })
  issuerResolutionDate?: string | null;

  // ── Transmission (FAC-EINV-04) ─────────────────────────────────────────────────────────────
  //
  // The tenant's own exchange with its authority or authorised agent (PAC, PSE, OSE). These were
  // process-wide environment variables, so in a SaaS every Mexican tenant stamped through one
  // account. Each tenant now configures its own; the credential is encrypted at rest with the
  // application's single cipher (`CryptoUtil`) and the API never returns it.

  /** Where documents are sent. HTTPS only; a private or loopback address is refused at save and at send. */
  @Column({ name: 'transmission_endpoint', type: 'varchar', length: 512, nullable: true })
  transmissionEndpoint?: string | null;

  /** Where a verdict is asked for, when the authority uses a different service. Defaults to the above. */
  @Column({ name: 'status_endpoint', type: 'varchar', length: 512, nullable: true })
  statusEndpoint?: string | null;

  @Column({ name: 'soap_action', type: 'varchar', length: 256, nullable: true })
  soapAction?: string | null;

  /** `BEARER` (a token) or `BASIC` (user and password). */
  @Column({ name: 'credential_scheme', type: 'varchar', length: 16, nullable: true })
  credentialScheme?: 'BEARER' | 'BASIC' | null;

  /** Encrypted; `select: false` so no query that does not ask for it can return it. */
  @Column({ name: 'credential_ciphertext', type: 'text', nullable: true, select: false })
  credentialCiphertext?: string | null;

  @Column({ name: 'credential_updated_at', type: 'timestamptz', nullable: true })
  credentialUpdatedAt?: Date | null;

  /**
   * Whether the company's electronic receptor declared authentication: its counterparties must then
   * obtain a token from its authentication service before posting documents to it. Off unless the
   * company declared it to its authority — a token nobody was told to ask for refuses every supplier.
   */
  @Column({ name: 'inbound_authentication', type: 'boolean', default: false })
  inboundAuthentication!: boolean;

  // ── Conduct towards the authority (audit 2026-12-13, F-02) ──────────────────────────────────
  //
  // The authority refused the company's credentials — a certificate not delegated, revoked or of
  // another RNC. That is a configuration to correct, not an outage to wait out: the DGII asks the
  // integrator to stop and escalate, and forbids retrying configuration errors or authenticating
  // in a loop (*Estándares de Comportamiento*, «Token de acceso» and «Errores de configuración»).
  // While set, nothing of this company is sent to the authority in that environment. It is lifted
  // by a new active certificate, a change of environment, or a person who says it was corrected.

  /** When the authority refused the credentials; null while the company may transmit. */
  @Column({ name: 'authority_suspended_at', type: 'timestamptz', nullable: true })
  authoritySuspendedAt?: Date | null;

  /** The environment the refusal was given in: a refusal in TesteCF says nothing of production. */
  @Column({ name: 'authority_suspended_environment', type: 'varchar', length: 16, nullable: true })
  authoritySuspendedEnvironment?: FiscalEnvironment | null;

  /** The certificate that was refused: a different active one lifts the suspension by itself. */
  @Column({ name: 'authority_suspended_certificate_id', type: 'uuid', nullable: true })
  authoritySuspendedCertificateId?: string | null;

  /** The authority's own words, for the person who must correct it. */
  @Column({ name: 'authority_suspension_reason', type: 'text', nullable: true })
  authoritySuspensionReason?: string | null;

  /**
   * The authority's words on that refusal, one by one and verbatim, so a screen words each in the
   * reader's language; `authority_suspension_reason` is the same, joined, for the log.
   */
  @Column({
    name: 'authority_suspension_messages',
    type: 'jsonb',
    nullable: true,
    comment: "The authority's words on the refusal that suspended the exchange, one by one and verbatim; null when it is not suspended.",
  })
  authoritySuspensionMessages?: string[] | null;
}
