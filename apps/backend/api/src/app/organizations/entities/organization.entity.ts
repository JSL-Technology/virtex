import { Entity, PrimaryGeneratedColumn, Column, OneToMany, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn, Index, Check } from 'typeorm';
import { OrganizationSubsidiary } from './organization-subsidiary.entity';
import { Plan } from '../../saas/entities/plan.entity';
import type { LanguageCode } from '@virtex/shared/types';
import { blankToNullTransformer } from '../../common/database/blank-to-null.transformer';
import { Tenant } from '../../control-plane/entities/tenant.entity';
import type { TaxpayerKindValue } from '../../markets';
import { addressDivisionCheck, addressMarketCheck, ORGANIZATION_ADDRESS } from '../../shared/database/address-checks';

@Entity('organizations')
// One fiscal identity per market (`CompanyCountryIsOneFact1790203700000`).
@Index('UQ_organizations_tax_id_country', ['taxId', 'country'], { unique: true, where: '"tax_id" IS NOT NULL' })
// A company's logo lives under its own prefix, so no row can be made to show another company's object.
@Check('CHK_organizations_logo_storage_key', `"logo_storage_key" IS NULL OR "logo_storage_key" ~ ('^logos/' || "id"::text || '/[^/]+$')`)
// The books are kept in a language the product writes (`BooksLanguageIsOneFact1790203750000`).
@Check('CHK_organizations_books_language', `"books_language" IN ('es', 'en', 'pt')`)
// A company with an identifier says which kind of taxpayer holds it (`IssuersStateTheirKind1790203790000`).
@Check(
  'CK_organizations_taxpayer_kind',
  `(taxpayer_kind IS NULL OR taxpayer_kind IN ('company', 'individual')) AND (tax_id IS NULL OR taxpayer_kind IS NOT NULL)`,
)
// The address holds to its market's model (`AddressesStateTheirParts1790204500000`, `storedAddress`):
// the parts its market declares, the locality by the authority's code within its division.
@Check('CHK_organizations_address_market', addressMarketCheck(ORGANIZATION_ADDRESS))
@Check('CHK_organizations_division_coded', addressDivisionCheck(ORGANIZATION_ADDRESS))
export class Organization {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'legal_name' })
  legalName: string;

  /**
   * El identificador de la empresa en la URL: `/e/nortex-comercial/...`.
   *
   * Único en todo el producto, porque un slug ambiguo no es un slug. Lo deriva
   * `OrganizationSlugService` del nombre comercial —o del legal si no hay— y resuelve los choques
   * con un sufijo numérico, que se puede dictar por teléfono; el uuid no.
   */
  @Index('UQ_organizations_slug', { unique: true })
  @Column({ type: 'varchar', length: 80 })
  slug: string;

  /** Unique per fiscal region when given; blank is stored as NULL so "not given" is not a value. */
  @Column({
    type: 'varchar',
    name: 'tax_id',
    nullable: true,
    transformer: blankToNullTransformer,
  })
  taxId: string | null;

  /**
   * Whether the tenant is a legal entity or a natural person.
   *
   * Not cosmetic: it selects which identifier scheme `tax_id` was validated against, which
   * `RegimenFiscal` options the SAT catalogue offers, which invoice class AFIP permits, and the
   * issuer's `AdditionalAccountID` on a DIAN document. Stated whenever there is an identifier
   * (`CK_organizations_taxpayer_kind`): a number does not say whose it is.
   */
  @Column({ type: 'varchar', name: 'taxpayer_kind', length: 16, nullable: true })
  taxpayerKind: TaxpayerKindValue | null;

  /**
   * The country's remaining fiscal data, keyed by `FiscalFieldSpec.key`.
   *
   * Régimen fiscal for Mexico, condición frente al IVA and punto de venta for Argentina,
   * responsabilidades fiscales for Colombia, CRT and inscrição estadual for Brazil, giro and
   * código de actividad for Chile, ubigeo for Peru. Each regime stamps these into the document it
   * issues, so a tenant without them cannot invoice — which is why they are collected at signup
   * rather than asked for afterwards.
   */
  @Column({ type: 'jsonb', name: 'fiscal_profile', nullable: true })
  fiscalProfile: Record<string, string> | null;

  /**
   * When the tenant's fiscal identifier was last confirmed to be canonical.
   *
   * NULL means it is not trusted. Rows created before the destructive
   * `taxId.replace(/[^\d]/g, '')` was removed carry an identifier whose letters and check
   * characters were deleted — an RFC reduced to its date of incorporation, a RUT without its `K`,
   * a RIF without its type letter — and no migration can reconstruct them. Rather than let a
   * corrupt value look authoritative, those rows are marked unverified and the tenant is asked to
   * confirm before the product issues anything on their behalf.
   */
  @Column({ type: 'timestamptz', name: 'tax_id_verified_at', nullable: true })
  taxIdVerifiedAt: Date | null;

  /** The street line (`xLgr`), without the parts its market states apart from it. */
  @Column({ type: 'varchar', nullable: true })
  address: string | null;

  /** The number on the street, where the market's documents state it apart (`nro`). */
  @Column({ type: 'varchar', name: 'address_number', length: 60, nullable: true })
  addressNumber: string | null;

  /** What the address adds to the number: floor, unit (`xCpl`). */
  @Column({ type: 'varchar', name: 'address_complement', length: 60, nullable: true })
  addressComplement: string | null;

  /** The neighbourhood, where the market's documents state it (`xBairro`). */
  @Column({ type: 'varchar', name: 'address_district', length: 60, nullable: true })
  addressDistrict: string | null;

  /** The locality's name: the catalogue's, where the market codes its localities (`xMun`). */
  @Column({ type: 'varchar', nullable: true })
  city: string | null;

  /** The authority's code of the locality, where the market has a catalogue of them (`cMun`). */
  @Column({ type: 'varchar', name: 'locality_code', length: 12, nullable: true })
  localityCode: string | null;

  /**
   * First-level administrative division. A coded value (`CMX`, `TX`, `32`) where the country
   * publishes a catalogue, free text otherwise — see `country-profiles.ts`.
   */
  @Column({ type: 'varchar', nullable: true })
  state: string | null;

  @Column({ type: 'varchar', name: 'postal_code', nullable: true })
  postalCode: string | null;

  /**
   * The market the company is registered in: ISO 3166-1 alpha-2, and a country the fiscal-region
   * catalogue registers (`FK_organizations_country`). Set when the company is created and never
   * changed: its chart of accounts, taxes and numbering were provisioned for it.
   *
   * It was nullable and stored twice — here, and as `fiscal_region_id`, whose row names a country
   * too — and readers reconciled the two, each its own way (`CompanyCountryIsOneFact1790203700000`).
   */
  @Column({ type: 'varchar' })
  country: string;

  /** Self-reported headcount band, collected at signup. */
  @Column({ type: 'varchar', name: 'company_size', nullable: true })
  companySize: string | null;

  /**
   * Trade name, when it differs from the legal one. `NombreComercial` is an element of the e-CF and
   * of the printed representation; without it a customer sees a legal name they do not recognise.
   */
  @Column({ type: 'varchar', name: 'commercial_name', nullable: true })
  commercialName: string | null;

  /** Billing contact address. `CorreoEmisor` on the comprobante, and where the copy is sent. */
  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  @Column({ type: 'varchar', nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', nullable: true })
  website: string | null;

  @Column({ type: 'varchar', nullable: true })
  industry: string | null;

  /**
   * The storage key of the company's logo (`logos/<id>/…`), or null.
   *
   * A key, not a URL: the URL the storage driver returned at upload used to be stored here as
   * `logo_url`, and it did not last — a presigned S3 URL died after fifteen minutes, a local one
   * was relative to a page that could not answer it. A response links the key when it is read
   * (`StorageLinks`; `StoredPictureLinksInterceptor` for the session and the profile).
   */
  @Column({ type: 'varchar', name: 'logo_storage_key', length: 512, nullable: true })
  logoStorageKey: string | null;

  /**
   * The company's fiscal region: the catalogue row its `country` names, reached by that column
   * rather than stored beside it, so the two cannot disagree.
   */
  // By entity name, not by class: the catalogue is localization's (Configuration), which Identity
  // may not import (ARQ-01). The join reads what `FiscalRegionRef` names.
  @ManyToOne('FiscalRegion', { nullable: false, onDelete: 'RESTRICT' })
  // Named explicitly so the constraint the entity declares and the one the migration creates are
  // the same object; otherwise every `migration:generate` proposes dropping and recreating it.
  @JoinColumn({ name: 'country', referencedColumnName: 'countryCode', foreignKeyConstraintName: 'FK_organizations_country' })
  fiscalRegion?: FiscalRegionRef;

  /**
   * The tenant its data lives in — and through it the customer that contracts VIRTEX and the cell
   * that hosts it (ADR-0005; docs/arquitectura/02-tenencia-y-datos.md).
   *
   * Never written by a `save`: the database places a company created without one in a tenant of
   * its own (`control_plane.place_new_legal_entity`), a subsidiary is created in its parent's by
   * saying so, and a company changes tenant only through the move procedure
   * (`ControlPlaneService.moveLegalEntities`), which the database checks. `update: false` keeps an
   * entity loaded from one request and edited in another from ever carrying a tenant along.
   */
  @Index('IDX_organizations_tenant')
  @Column({ name: 'tenant_id', type: 'uuid', update: false })
  tenantId: string;

  @ManyToOne(() => Tenant, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'tenant_id', foreignKeyConstraintName: 'FK_organizations_tenant' })
  tenant?: Tenant;

  // ── The company's subscription, as the control plane derives it ─────────────────────────────
  //
  // The subscription is the ORGANIZATION's (`control_plane.subscriptions`), and the company works
  // under it by its `erp` enablement (`control_plane.product_enablements`). These seven columns are
  // a copy the database derives from there, kept for the readers that still read the company
  // (SubscriptionsInControlPlane1789920000000) until they read the control plane (M5); then they go
  // (M6). The database refuses any other write to them, and the entity never sends one:
  // `insert: false, update: false`, and `readonly` so that code assigning them does not compile.
  // `SubscriptionsService` is the only writer of a subscription.

  /** The payment provider's customer this organization is billed as. */
  @Index('IDX_organizations_external_customer_id', { where: '"external_customer_id" IS NOT NULL' })
  @Column({ type: 'varchar', name: 'external_customer_id', nullable: true, insert: false, update: false })
  readonly externalCustomerId: string | null;

  /** The provider's subscription that bills it, shared by the companies enabled under the same one. */
  @Index('IDX_organizations_external_subscription_id', { where: '"external_subscription_id" IS NOT NULL' })
  @Column({ type: 'varchar', name: 'external_subscription_id', nullable: true, insert: false, update: false })
  readonly externalSubscriptionId: string | null;

  @Column({ type: 'varchar', name: 'subscription_status', nullable: true, insert: false, update: false })
  readonly subscriptionStatus: string | null;

  @Column({ name: 'subscription_period_start', type: 'timestamptz', nullable: true, insert: false, update: false })
  readonly subscriptionPeriodStart: Date | null;

  @Column({ name: 'subscription_period_end', type: 'timestamptz', nullable: true, insert: false, update: false })
  readonly subscriptionPeriodEnd: Date | null;

  @Column({ name: 'grace_period_end', type: 'timestamptz', nullable: true, insert: false, update: false })
  readonly gracePeriodEnd: Date | null;

  /**
   * The IANA zone the company's books are dated in: what «today», a fiscal stamp and a period's
   * last day mean for it.
   *
   * A fact of the company, never a default (`CompanyCalendarFacts1790203730000`, L-9c). It had
   * defaulted to `'UTC'`, and every reader took `'UTC'` to mean «not set» and used the country's
   * zone instead — so a company that did keep its books in UTC could not say so, and one stored
   * with a zone nobody checked was dated in UTC without a word. `OrganizationsService.create` gives
   * the market's zone (`marketTimeZone`) unless another is chosen, and PostgreSQL refuses a zone it
   * does not know (`organizations_calendar_facts`).
   */
  @Column({ type: 'varchar' })
  timezone: string;

  /**
   * The day the company started keeping its books here, on its own calendar.
   *
   * Set by PostgreSQL when the company is created — today in its zone — and never changed after
   * (`organizations_calendar_facts`). Before it, «the books started» was `created_at::date`: the day
   * in the server's clock, so a company created at 21:00 in Santo Domingo on 30 September started
   * on 1 October, and September was not its to close. Read through `organizationCalendar`.
   */
  @Column({ name: 'books_opened_on', type: 'date', insert: false, update: false })
  readonly booksOpenedOn: string;

  /**
   * The statutory language of this company's books — see `LanguageAxis.Books`.
   *
   * Stated when the company is created — its market's unless another is chosen
   * (`OrganizationsService.create`) — and never changed after (`trg_organizations_books_language_fixed`):
   * account names and fiscal document types are what the ledger was opened with, and an auditor
   * asking for it expects those names. Deliberately independent of who is reading: the INTERFACE
   * follows the reader; this does not. Read through `organizationBooksLanguage`.
   */
  @Column({ name: 'books_language', type: 'varchar', length: 5 })
  booksLanguage: LanguageCode;

  /** The plan of its `erp` subscription, derived like the six columns above. */
  @Column({ type: 'uuid', name: 'plan_id', nullable: true, insert: false, update: false })
  readonly planId: string | null;

  // Read for its features and limits; never written through (`persistence: false`).
  @ManyToOne(() => Plan, { nullable: true, persistence: false })
  @JoinColumn({ name: 'plan_id' })
  plan: Plan;

  @OneToMany(() => OrganizationSubsidiary, sub => sub.parent)
  subsidiaries: OrganizationSubsidiary[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}

/** What a company reads of its fiscal region when it is joined: its id and its country. */
export interface FiscalRegionRef {
  readonly id: string;
  readonly countryCode: string;
}
