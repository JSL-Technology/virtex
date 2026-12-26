import { Audited } from '../../audit/audited.decorator';
import type { RegionalFormat } from '@virtex/shared/types';
import { Entity, PrimaryGeneratedColumn, Column, OneToOne, JoinColumn, Index, RelationId, Check } from 'typeorm';
import { Organization } from './organization.entity';
import { TaxpayerType } from '../../markets';

/**
 * What the organization IS, as every module reads it: the currency its books are kept in, its fiscal
 * classification, how it signs its mail, how it looks and how it writes dates and numbers.
 *
 * Only that (ARQ-03, ADR-0040). This row used to hold the configuration of almost every domain —
 * forty default accounts, the purchasing tolerances, the budget control, the collection reminders,
 * the fiscal emission mode, the ledger's FX and closing policy and the MFA requirement — so every
 * one of those domains depended on Identity to read its own rules, a migration of any of them
 * touched this table, and a security control sat in the same row as the brand colour. Each now
 * lives in its owner's table (`account_defaults`, `ledger_settings`, `fixed_asset_settings`,
 * `procurement_settings`, `budget_settings`, `collections_settings`, `invoicing_settings`,
 * `security_policies`), and «Configuración» reaches them through `DomainSettingsRegistry`.
 */
@Index('ux_organization_settings_organization_id', ['organizationId'], { unique: true })
@Audited()
@Check('CHK_organization_settings_base_currency', `"base_currency" ~ '^[A-Z]{3}$'`)
@Entity({ name: 'organization_settings' })
export class OrganizationSettings {
  constructor(partial?: Partial<OrganizationSettings>) {
    if (partial) Object.assign(this, partial);
  }

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @OneToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization!: Organization;

  @RelationId((s: OrganizationSettings) => s.organization)
  @Column({ name: 'organization_id' })
  organizationId!: string;

  /**
   * The currency the books are kept in: fixed once there are entries (`organizationBaseCurrency`).
   * No column default: provisioning writes the market's currency (`baseCurrencyOf`), and a row
   * written without one is refused rather than kept in dollars.
   */
  @Column({ name: 'base_currency', length: 3 })
  baseCurrency!: string;

  /**
   * The tenant's own fiscal classification, as the seller.
   *
   * Withholding depends on both parties, and assuming the seller is a company is wrong for a large
   * part of this product's market: a *negocio de único dueño* in the Dominican Republic, a
   * *persona natural con RUC* in Peru or Ecuador, a *monotributista* in Argentina is a natural
   * person for withholding purposes, and their corporate customers withhold from them at rates
   * that do not apply between companies — in the Dominican case 100 % of the ITBIS rather than
   * nothing. Assuming COMPANY would silently under-withhold on every one of their invoices.
   *
   * Null means unstated, and the resolver then treats the tenant as a company, which is the
   * classification of every tenant that holds a fiscal document range in its own corporate name.
   */
  @Column({ name: 'taxpayer_type', type: 'varchar', length: 24, nullable: true })
  taxpayerType?: TaxpayerType | null;

  // ── Outgoing mail identity ────────────────────────────────────────────────
  //
  // Documents sent to customers (an invoice and its PDF) left from the platform's address with the
  // platform's name and no Reply-To, so a customer answering their invoice wrote to the software
  // vendor instead of the company that billed them. The message still leaves from the platform's
  // authenticated domain — that is what SPF and DKIM vouch for, and what keeps it out of spam —
  // but it carries the company's name, and replies go to the company.

  /** The name the recipient sees as sender. Null: the company's commercial or legal name. */
  @Column({ name: 'mail_sender_name', type: 'varchar', length: 100, nullable: true })
  mailSenderName: string | null = null;

  /** Where replies go. Null: the company's e-mail on file. */
  @Column({ name: 'mail_reply_to', type: 'varchar', length: 255, nullable: true })
  mailReplyTo: string | null = null;

  /** A blind copy of every document sent, for the company's own records. Null: none. */
  @Column({ name: 'mail_copy_to', type: 'varchar', length: 255, nullable: true })
  mailCopyTo: string | null = null;

  /**
   * The company's look: accent colour, typeface, corner radius. One per company, read by every
   * member's browser when it opens the company.
   *
   * It used to live only in the `localStorage` of whoever set it, so the brand an administrator
   * chose was seen by that administrator, on that browser — and «Save changes» saved nothing.
   */
  @Column({ type: 'jsonb', nullable: true })
  branding: { accentColor?: string; fontFamily?: string; borderRadius?: number } | null = null;

  /**
   * How the company writes dates, numbers and times for everyone (`RegionalFormat`): the order of
   * a date, the decimal mark, the clock, the first day of the week. Each field absent is
   * «automatic», decided by the reader's language in the company's country — which was the only
   * answer there was. A member may override any field for themselves (`users.regional_format`).
   */
  @Column({ name: 'regional_format', type: 'jsonb', nullable: true })
  regionalFormat: RegionalFormat | null = null;
}
