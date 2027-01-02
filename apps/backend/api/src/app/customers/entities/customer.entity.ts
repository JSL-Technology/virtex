import { IdentityDocumentType } from '../../localization/contracts/identity-document-catalogue.contract';
import { Audited } from '../../audit/audited.decorator';
import { Organization } from '../../organizations/entities/organization.entity';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { CustomerAddress } from './customer-address.entity';
import { CustomerContact } from './customer-contact.entity';
import type { CustomerGroup } from './customer-group.entity';
import { User } from '../../users/entities/user.entity/user.entity';
import type { LanguageCode } from '@virtex/shared/types';
import { TaxpayerType, type TaxpayerKindValue } from '../../markets';
import {
  numericTransformer,
  numericTransformerNotNull,
} from '../../common/database/numeric.transformer';
import { blankToNullTransformer } from '../../common/database/blank-to-null.transformer';
import { addressDivisionCheck, addressMarketCheck, CUSTOMER_ADDRESS } from '../../shared/database/address-checks';

export enum CustomerStatus {
  LEAD = 'LEAD',
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  ON_HOLD = 'ON_HOLD',
}

/**
 * A customer belongs to ONE tenant, and so does its uniqueness.
 *
 * `email` and `taxId` carried platform-wide unique constraints on a table that is scoped by
 * `organization_id`. Two consequences, both serious for a product sold to many companies in the
 * same market:
 *
 *   - two tenants could not have the same customer, which in Latin America is the ordinary case —
 *     a distributor and its competitor invoice the same supermarket chain, and the second one to
 *     type the RNC was refused;
 *   - the refusal was an oracle. Any tenant could probe a tax id and learn, from the conflict,
 *     that another tenant already had that customer.
 *
 * `organizations` had already been corrected the same way, to `(tax_id, fiscal_region_id)`. These
 * are the composite indexes that finish the job.
 */
// One «Consumidor final» per company (seeded with it; see database/seeds/tenant-defaults.ts).
@Index('UQ_customers_org_final_consumer', ['organizationId'], {
  unique: true,
  where: '"is_final_consumer"',
})
@Audited()
@Entity({ name: 'customers' })
@Index('IDX_customers_payment_term', ['paymentTermId'], { where: '"payment_term_id" IS NOT NULL' })
@Index('IDX_customers_org_created', ['organizationId', 'createdAt', 'id'])
@Index('UQ_customers_org_email', ['organizationId', 'email'], { unique: true })
@Index('UQ_customers_org_tax_id', ['organizationId', 'taxId'], {
  unique: true,
  where: '"taxId" IS NOT NULL',
})
// A number and the document it is, or neither (L-8a): the pair alone let a number stand with no
// document, and a document with no number. The document is one the catalogue declares, by its
// natural key (`FK_customers_identity_document_type`): a code with no country cannot be resolved — a
// "cédula" is eleven Luhn-checked digits in Santo Domingo and six to ten unchecked ones in Bogotá.
@Check(
  'CK_customers_identity_document',
  `("taxId" IS NULL AND "identity_document_type_code" IS NULL AND "identity_document_country" IS NULL)
    OR ("taxId" IS NOT NULL AND btrim("taxId") <> '' AND "identity_document_type_code" IS NOT NULL AND "identity_document_country" IS NOT NULL)`,
)
@Check(
  'CK_customers_taxpayer_type',
  `taxpayer_type IS NULL OR taxpayer_type IN ('INDIVIDUAL', 'COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'FOREIGN')`,
)
@Check(
  'CK_customers_taxpayer_kind',
  `(taxpayer_kind IS NULL OR taxpayer_kind IN ('company', 'individual')) AND ("taxId" IS NULL OR taxpayer_kind IS NOT NULL)`,
)
// The answers to the company's market's buyer fields, a JSON object of strings (L-8b3b); which keys
// and codes are the market's, checked on every write.
@Check(
  'CK_customers_fiscal_profile',
  `jsonb_typeof(fiscal_profile) = 'object' AND NOT jsonb_path_exists(fiscal_profile, '$.* ? (@.type() != "string")')`,
)
@Check(
  'CK_customers_taxpayer_kind_type',
  `(COALESCE(taxpayer_type, '') <> 'INDIVIDUAL' OR COALESCE(taxpayer_kind, '') = 'individual')
    AND (COALESCE(taxpayer_type, '') NOT IN ('COMPANY', 'GOVERNMENT') OR COALESCE(taxpayer_kind, '') = 'company')`,
)
// The customer's address holds to the model of ITS country (`AddressesStateTheirParts1790204500000`,
// `storedAddress`): a two-letter ISO code, the divisions its market codes, the parts it declares and
// the locality by the authority's code within its division.
@Check('CHK_customers_country_iso', `"country" IS NULL OR "country" ~ '^[A-Z]{2}$'`)
@Check('CHK_customers_address_market', addressMarketCheck(CUSTOMER_ADDRESS))
@Check('CHK_customers_division_coded', addressDivisionCheck(CUSTOMER_ADDRESS))
export class Customer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ nullable: true })
  companyName: string;

  @Column({ nullable: true })
  contactPerson?: string;

  /**
   * Optional, like the supplier's. See `CustomerContactOptional` for why the product held two
   * rules for the same idea, and why this is the one that survived.
   */
  //  `type` stated explicitly: a `string | null` property reflects as `Object`, which TypeORM
  //  cannot map to a Postgres type, and the failure only shows up when a migration runs.
  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  @Column({ nullable: true })
  phone: string;

  /**
   * The customer's fiscal identifier, unique among this tenant's customers when given.
   *
   * `blankToNullTransformer` because the unique index exempts NULL and not `''`: an untouched
   * form field arrives as the empty string, so the second customer saved without a tax id was
   * refused as a duplicate of the first.
   */
  @Column({ type: 'varchar', nullable: true, transformer: blankToNullTransformer })
  taxId?: string | null;

  /**
   * The kind of identifier `taxId` holds, from the identity-document catalogue.
   *
   * Sales carried a bare `taxId` varchar with `@IsString()` and nothing else — no type, no
   * validation, no country. Three things followed from that, all of which a reader of the row can
   * now tell apart:
   *
   *   - a Dominican customer can identify with an RNC (a company) or a cédula (a person), and the
   *     e-CF carries which one it is. Stored untyped, the only way to tell was the length — the
   *     same heuristic `create-invoice.dto.ts` records having removed from the document type for
   *     being wrong;
   *   - a mistyped NIT was accepted, stored, and surfaced months later when the DIAN rejected the
   *     invoice built from it;
   *   - the field had to be labelled "RNC / Cédula" in Spanish and "CNPJ / CPF" in Portuguese,
   *     because one input was doing the work of two.
   */
  @Column({
    name: 'identity_document_type_code',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  identityDocumentTypeCode?: string | null;

  /**
   * The document's issuing country, which is the CUSTOMER's, not the tenant's: `XX` for a document
   * no single state issues (a passport).
   *
   * An exporter's customers are abroad by definition, and validating a Panamanian buyer's RUC
   * against Dominican rules would reject every one of them. Stated whenever there is a number
   * (`CK_customers_identity_document`): "null means the tenant's country" was a reader's guess.
   */
  @Column({
    name: 'identity_document_country',
    type: 'char',
    length: 2,
    nullable: true,
  })
  identityDocumentCountry?: string | null;

  /** The catalogue's entry for the document, by its natural key (L-8a). Never loaded by default. */
  @ManyToOne(() => IdentityDocumentType, { nullable: true })
  @JoinColumn([
    { name: 'identity_document_country', referencedColumnName: 'countryCode', foreignKeyConstraintName: 'FK_customers_identity_document_type' },
    { name: 'identity_document_type_code', referencedColumnName: 'code', foreignKeyConstraintName: 'FK_customers_identity_document_type' },
  ])
  identityDocumentEntry?: IdentityDocumentType | null;

  /**
   * The buyer's fiscal classification, which decides what they withhold.
   *
   * Withholding is not a commercial term: the rate follows from who the payer is, who the payee is
   * and what is sold. Until this was recorded, the invoicing client supplied the rate and the
   * server checked only that it was between 0 and 1 — so a buyer who withholds nothing could be
   * invoiced with a withholding, and a buyer designated a withholding agent could be invoiced
   * without one, and neither is a difference the books can later reconstruct.
   *
   * `WITHHOLDING_AGENT` in particular is a designation the tax authority publishes; it is recorded
   * here because it is a fact about this customer, and it cannot be inferred from anything else on
   * the record. Null means the tenant has not classified this customer, and nothing is withheld
   * automatically — a document may still state a rate, as an exception with a reason.
   */
  @Column({
    name: 'taxpayer_type',
    type: 'varchar',
    length: 24,
    nullable: true,
  })
  taxpayerType?: TaxpayerType | null;

  /**
   * Whether the customer is a juridical or a natural person (L-8b2): stated whenever there is a
   * number (`CK_customers_taxpayer_kind`), and never against the classification above
   * (`CK_customers_taxpayer_kind_type`).
   *
   * Several authorities read it on the document — the DIAN's `AdditionalAccountID` — and nothing
   * recorded it: the builder called every NIT a company's, though Colombia issues NITs to natural
   * persons, and every withholding agent a company, though a person can be designated one. A
   * document issued to one kind says it (an RNC is a company's, a passport a person's), and the
   * database writes it from the catalogue when the writer did not and refuses a contradiction
   * (`virtex_party_kind_serves_document`); one issued to both is the customer's to answer.
   */
  @Column({ name: 'taxpayer_kind', type: 'varchar', length: 16, nullable: true })
  taxpayerKind?: TaxpayerKindValue | null;

  /**
   * The tax regime of its own this customer is under, by a code of the market's
   * (`MarketWithholding.partyTaxRegimes`); null under the ordinary one. The authority grants it, so it
   * is recorded and never inferred, and it changes what it withholds (the Dominican RST).
   */
  @Column({ name: 'tax_regime', type: 'varchar', length: 24, nullable: true })
  taxRegime?: string | null;

  /**
   * What the customer answers of the fiscal data its company's authority has the company state about
   * a buyer (`MarketIdentity.buyerFiscalFields`, L-8b3b): AFIP's receiver VAT condition. Checked
   * against the company's market with the customer's kind of person on every write, and frozen on
   * each document with the rest of the buyer (`invoices.customer_fiscal_profile`). Empty where the
   * market asks nothing of a buyer.
   */
  @Column({ name: 'fiscal_profile', type: 'jsonb', default: () => `'{}'` })
  fiscalProfile: Record<string, string>;

  /** The street line, without the parts its country's model states apart from it. */
  @Column({ nullable: true, type: 'text' })
  address?: string | null;

  /** The number on the street, where the customer's country states it apart (`nro`). */
  @Column({ type: 'varchar', name: 'address_number', length: 60, nullable: true })
  addressNumber?: string | null;

  /** What the address adds to the number: floor, unit (`xCpl`). */
  @Column({ type: 'varchar', name: 'address_complement', length: 60, nullable: true })
  addressComplement?: string | null;

  /** The neighbourhood, where the customer's country states it (`xBairro`). */
  @Column({ type: 'varchar', name: 'address_district', length: 60, nullable: true })
  addressDistrict?: string | null;

  /** The locality's name: the catalogue's, where the customer's country codes its localities. */
  @Column({ type: 'varchar', nullable: true })
  city?: string | null;

  /** The authority's code of the locality, where the customer's country has a catalogue of them (`cMun`). */
  @Column({ type: 'varchar', name: 'locality_code', length: 12, nullable: true })
  localityCode?: string | null;

  @Column({ type: 'varchar', nullable: true })
  stateOrProvince?: string | null;

  @Column({ type: 'varchar', nullable: true })
  postalCode?: string | null;

  /** The customer's country: an ISO 3166-1 alpha-2 code, whose address model the address follows. */
  @Column({ type: 'varchar', nullable: true })
  country: string | null;

  /**
   * The language this customer's documents are written in.
   *
   * A document follows its recipient — a Dominican company invoicing a Brazilian customer sends
   * Portuguese — which is a different axis from the interface language of whoever pressed the
   * button and from the statutory language of the ledger. Null means "not stated", and the
   * country is then the better guess.
   */
  @Column({
    name: 'preferred_language',
    type: 'varchar',
    length: 5,
    nullable: true,
  })
  preferredLanguage?: LanguageCode | null;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0.0,
    transformer: numericTransformerNotNull,
  })
  totalBilled: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @Column({ name: 'organization_id' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @Column({
    type: 'enum',
    enum: CustomerStatus,
    default: CustomerStatus.LEAD,
  })
  status: CustomerStatus;

  @Column({ nullable: true })
  industry?: string;

  /**
   * Not eager, for the reason `Quote.owner` is not: it sent the account owner's whole `users` row
   * with every customer listed. Who owns the account travels as `accountOwnerId`.
   */
  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'account_owner_id' })
  accountOwner?: User;

  @Column({ name: 'account_owner_id', type: 'uuid', nullable: true })
  accountOwnerId?: string;

  @OneToMany(() => CustomerContact, (contact) => contact.customer, {
    cascade: true,
    eager: true,
  })
  contacts: CustomerContact[];

  @OneToMany(() => CustomerAddress, (address) => address.customer, {
    cascade: true,
    eager: true,
  })
  addresses: CustomerAddress[];

  @ManyToOne('CustomerGroup', 'customers', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'customer_group_id' })
  group?: CustomerGroup;

  @Column({ name: 'customer_group_id', type: 'uuid', nullable: true })
  groupId?: string;

  /**
   * The customer's payment term (ARQ-11): a master record of the company, referenced. It replaced a
   * free-text sentence nothing read and a number of days beside it; «2/10 neto 30» and «50 % de
   * anticipo» are now terms with installments and an early-payment discount, and the sentences the
   * migration could not map are in the review report (`payment_term_migration_exceptions`).
   *
   * Null: the company's default term applies.
   */
  @Column({ name: 'payment_term_id', type: 'uuid', nullable: true })
  paymentTermId?: string | null;

  // By name: the term is the payment-terms module's (verify:boundaries).
  @ManyToOne('PaymentTerm', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'payment_term_id', foreignKeyConstraintName: 'FK_customers_payment_term' })
  paymentTerm?: unknown;

  /**
   * The company's «Consumidor final»: the buyer of a sale that names nobody. Seeded with the
   * company, one per tenant (partial unique index), and never offered for deletion.
   */
  @Column({ name: 'is_final_consumer', type: 'boolean', default: false })
  isFinalConsumer: boolean;

  /**
   * Whether the company's automatic payment reminders go to this customer. A government body that
   * pays on its own calendar, a key account handled by a person: the company takes them out of the
   * schedule and keeps reminding them by hand.
   */
  @Column({ name: 'automatic_reminders', type: 'boolean', default: true })
  automaticReminders: boolean;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
    transformer: numericTransformer,
  })
  creditLimit?: number;

  @Column({ name: 'default_sales_account_id', type: 'uuid', nullable: true })
  defaultSalesAccountId?: string;

  /**
   * The price list this customer buys at. When it is not active, not in force on the document's
   * date, or in another currency, the organization's default list for the currency applies, and
   * then the catalogue price (see `PriceResolver`).
   */
  @Index('IDX_customers_price_list', { where: '"price_list_id" IS NOT NULL' })
  @Column({ name: 'price_list_id', type: 'uuid', nullable: true })
  priceListId?: string | null;

  /** Declared so the schema and the entity agree on the constraint (SET NULL when a list is deleted). */
  @ManyToOne('PriceList', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'price_list_id', foreignKeyConstraintName: 'FK_customers_price_list' })
  priceList?: unknown;
}
