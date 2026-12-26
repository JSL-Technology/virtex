import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Whether a company's market authority could be reached, as its own exchanges found it (R-09).
 *
 * One row per company and market, written by the exchanges themselves: an attempt that finds the
 * authority unreachable starts or extends an outage; a verdict on a document sent after the latest
 * such finding ends it. While an outage stands and documents are owed from it, only the oldest few
 * are sent, and the rest wait for the authority to decide on one of them (DGII, «Estándares de
 * Comportamiento Esperado en la Integración», §5.2; see `services/contingency-recovery.ts`).
 *
 * Its own table, not columns of `fiscal_regime_settings`: a settings row decides the environment a
 * company sends to, and writing one only to record an outage would pin an environment nobody chose.
 */
@Entity({ name: 'fiscal_authority_reachability' })
@Check('CHK_fiscal_authority_reachability_outage', `("unreachable_since" IS NULL) = ("unreachable_at" IS NULL)`)
export class FiscalAuthorityReachability {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_fiscal_authority_reachability' })
  organizationId: string;

  @PrimaryColumn({ name: 'country_code', type: 'varchar', length: 2, primaryKeyConstraintName: 'PK_fiscal_authority_reachability' })
  countryCode: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_authority_reachability_organization' })
  organization?: unknown;

  @Column({
    name: 'unreachable_since',
    type: 'timestamptz',
    nullable: true,
    comment: 'When the current outage was first found; null while the authority is reachable.',
  })
  unreachableSince: Date | null;

  @Column({
    name: 'unreachable_at',
    type: 'timestamptz',
    nullable: true,
    comment: 'The latest exchange that found the authority unreachable; a verdict on a document sent after it ends the outage.',
  })
  unreachableAt: Date | null;

  @Column({
    name: 'recovered_at',
    type: 'timestamptz',
    nullable: true,
    comment: 'When the authority last decided on a document sent after an outage, ending it.',
  })
  recoveredAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
