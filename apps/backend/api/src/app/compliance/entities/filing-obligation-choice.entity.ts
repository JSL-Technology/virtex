import { Column, Entity, PrimaryColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * What the company says of one of its market's returns: that it files it, or that it does not.
 * Without a row the answer is the market's own for a taxpayer like it (`FilingAudience`).
 */
@Entity({ name: 'filing_obligation_choices' })
export class FilingObligationChoice {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_filing_obligation_choices' })
  organizationId: string;

  @TenantOwned('FK_filing_obligation_choices_organization')
  organization?: TenantRef;

  /** `FilingObligation.code`, within the company's market. */
  @PrimaryColumn({ type: 'varchar', length: 40, primaryKeyConstraintName: 'PK_filing_obligation_choices' })
  obligation: string;

  @Column({ type: 'boolean' })
  applies: boolean;

  @Column({ name: 'decided_by', type: 'uuid' })
  decidedBy: string;

  @Column({ name: 'decided_at', type: 'timestamptz' })
  decidedAt: Date;
}
