import { Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';

/**
 * The company's sign-in policy (ARQ-03, ADR-0040).
 *
 * It lived in `organization_settings` beside the brand colour and the collection reminders: one
 * row, one table, edited through the same service as preferences of no sensitivity at all. A
 * security control deserves its own table, its own owner (`auth`, which enforces it) and its own
 * writer, gated on the organization's ownership — and nothing else writes it.
 */
@Entity({ name: 'security_policies' })
export class SecurityPolicy extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_security_policies_organization' })
  organization?: unknown;

  /**
   * Whether every member must hold a second factor. Enforced at sign-in: a member without one is
   * issued a session carrying `mfaEnrolmentRequired`, and `MfaEnrolmentGuard` holds it to the
   * enrolment routes. Off by default: turning it on interrupts everyone's next sign-in, so it is a
   * decision the owner makes deliberately.
   */
  @Column({ name: 'require_mfa', type: 'boolean', default: false })
  requireMfa!: boolean;
}
