import { Check, Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { Organization } from '../../organizations/entities/organization.entity';

/**
 * The DGII digital certificate a tenant signs its e-CF with, stored encrypted at rest.
 *
 * The raw PKCS#12 (.p12/.pfx) bytes and its import password are AES-256-GCM encrypted under the
 * signing keyring's active key (`signing-keyring.ts`) before they ever touch the database — the columns
 * hold ciphertext, never the private key in the clear. `CertificateVaultService` is the only place
 * that decrypts them, and only in memory, at signing time.
 */
// The lookup is always "the active certificate of this regime for this tenant".
@Index('IDX_signing_certificates_org_regime_active', ['organizationId', 'regime', 'isActive'])
// Declared here as well as in the migration, so the schema-drift check sees it.
@Check('CK_signing_certificates_holder_kind', `"holder_kind" IN ('company', 'person')`)
@Check('CK_signing_certificates_holder_tax_id', `btrim("holder_tax_id") <> ''`)
@Entity({ name: 'signing_certificates' })
@Index('IDX_signing_certificates_org_active', ['organizationId', 'isActive'])
export class SigningCertificate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * `uuid`, matching `organizations.id`, with a foreign key.
   *
   * Twenty tables held the tenant reference as `character varying` while the column it points at
   * is a uuid. A join between them was a type error PostgreSQL refused outright, and a row whose
   * organization had been deleted was perfectly storable.
   */
  /**
   * Which regime this certificate signs for.
   *
   * A taxpayer operating in more than one market holds more than one certificate — a DGII one for
   * the Dominican Republic, a CSD for Mexico, a certificado de firma digital for Colombia — and
   * they are not interchangeable: each is issued by that country's authority for that country's
   * documents. Without a discriminator the table held one certificate per tenant and the second
   * market silently signed with the first market's key.
   *
   * Written from the company's market (`certificatePolicyFor`); the column carries no default,
   * because there is no regime every market's certificate belongs to.
   */
  @Column({ name: 'regime', type: 'varchar', length: 16 })
  regime: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  /** Human label chosen by the tenant. */
  @Column()
  alias: string;

  /** The PKCS#12 bytes, sealed by `CertificateVaultService` (`v3:<keyId>:…`). */
  @Column({ name: 'encrypted_pfx', type: 'text' })
  encryptedPfx: string;

  /** The PKCS#12 import password, sealed with the same key as `encryptedPfx`. */
  @Column({ name: 'encrypted_password', type: 'text' })
  encryptedPassword: string;

  /**
   * The signing-keyring key both envelopes were sealed with (audit 2026-12-13, A-06). Null for a
   * certificate sealed before the keyring (`v2`). The rotation re-seals every row whose key is not
   * the active one; once none is left, the old key can leave the configuration.
   */
  @Column({ name: 'encryption_key_id', type: 'varchar', length: 40, nullable: true })
  encryptionKeyId?: string | null;

  /** Certificate metadata, extracted at upload for display and pre-flight expiry checks. */
  @Column({ name: 'subject_common_name', nullable: true })
  subjectCommonName?: string;

  @Column({ name: 'serial_number', nullable: true })
  serialNumber?: string;

  @Column({ name: 'not_before', type: 'timestamptz', nullable: true })
  notBefore?: Date;

  @Column({ name: 'not_after', type: 'timestamptz', nullable: true })
  notAfter?: Date;

  /**
   * Who the certificate was issued to, as its upload read it (`assessCertificate`), compact: the
   * company's identifier (RNC, RUT…), or the identity document of the person it authorised. Always
   * known: the upload refuses a certificate whose holder it cannot read (L-16).
   */
  @Column({ name: 'holder_tax_id', type: 'varchar', length: 20 })
  holderTaxId: string;

  /** `company` (issued to the company's identifier) or `person` (issued to a person it authorised). */
  @Column({ name: 'holder_kind', type: 'varchar', length: 16 })
  holderKind: 'company' | 'person';

  @Column({ name: 'issuer_common_name', type: 'varchar', length: 255, nullable: true })
  issuerCommonName?: string | null;

  /**
   * Self-signed, accepted only because a development process allowed it. Such a certificate never
   * signs anywhere else, even if the row survives into another environment.
   */
  @Column({ name: 'is_test', type: 'boolean', default: false })
  isTest: boolean;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
