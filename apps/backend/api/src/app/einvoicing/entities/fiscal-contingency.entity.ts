import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/** For the whole company, or for some of its branches (DGII, Instructivo de Contingencia de FE). */
export enum FiscalContingencyScope {
  TOTAL = 'TOTAL',
  PARTIAL = 'PARTIAL',
}

/**
 * A contingency the company declared to its authority because it cannot issue electronic documents
 * (Decreto 587-24, art. 40.2). Migration `FiscalContingencies1789990000000` explains the table.
 */
@Entity({ name: 'fiscal_contingencies' })
@Check('CHK_fiscal_contingencies_scope', `"scope" IN ('TOTAL', 'PARTIAL')`)
@Check(
  'CHK_fiscal_contingencies_branches',
  `("scope" = 'TOTAL' AND cardinality("branch_ids") = 0) OR ("scope" = 'PARTIAL' AND cardinality("branch_ids") > 0)`,
)
@Check('CHK_fiscal_contingencies_period', `"ended_at" IS NULL OR "ended_at" >= "started_at"`)
@Check('CHK_fiscal_contingencies_reason', `length(btrim("reason")) > 0`)
@Index('UQ_fiscal_contingencies_open', ['organizationId'], { unique: true, where: '"ended_at" IS NULL' })
@Index('IDX_fiscal_contingencies_org_started', ['organizationId', 'startedAt'])
export class FiscalContingency {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_fiscal_contingencies' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_fiscal_contingencies_organization')
  organization?: TenantRef;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ type: 'varchar', length: 8 })
  scope: FiscalContingencyScope;

  /** The branches that cannot issue electronically, for a PARTIAL one; empty for TOTAL. */
  @Column({ name: 'branch_ids', type: 'uuid', array: true, default: () => `'{}'` })
  branchIds: string[];

  /** The reason as declared to the authority («Descripción» in the Oficina Virtual). */
  @Column({ type: 'text' })
  reason: string;

  /** Whatever the authority returned when it was declared, to find it again in its records. */
  @Column({ name: 'authority_reference', type: 'varchar', length: 64, nullable: true })
  authorityReference?: string | null;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;

  /** When its end was declared; null while it lasts. */
  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt?: Date | null;

  @Column({ name: 'end_note', type: 'text', nullable: true })
  endNote?: string | null;

  @Column({ name: 'declared_by', type: 'uuid', nullable: true })
  declaredBy?: string | null;

  @Column({ name: 'ended_by', type: 'uuid', nullable: true })
  endedBy?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
