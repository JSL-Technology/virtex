import { Column, PrimaryColumn } from 'typeorm';
import { Audited } from '../../audit/audited.decorator';

/**
 * The shape every domain's settings table shares (ARQ-03, ADR-0038): one row per company, keyed by
 * the company itself, so "the settings of this company for this domain" can only ever be one row.
 *
 * Columns of the domain go on the subclass. The row is optional: a company that never changed a
 * domain's settings has none, and reads the column defaults (`EntitySettingsStore.load`), so a new
 * domain needs no backfill of every tenant and no provisioning step.
 *
 * Audited by construction: every subclass inherits `@Audited()`, so a domain's configuration —
 * default accounts, MFA, tolerances — cannot be moved into a table of its own without its trail
 * (AUDIT-009).
 */
@Audited()
export abstract class DomainSettingsEntity {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  /** When a person last changed these settings. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;
}
