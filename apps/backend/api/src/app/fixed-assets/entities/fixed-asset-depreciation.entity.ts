import { NotAudited } from '../../audit/audited.decorator';
import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import type { FixedAsset } from './fixed-asset.entity';
import type { FixedAssetDepreciationRun } from './fixed-asset-depreciation-run.entity';

/**
 * One month of depreciation charged to one asset, and the entry that charged it.
 *
 * The register kept only the running total, so nobody could say what a given month had charged
 * an asset, nor rebuild the schedule from the entries. One row per asset and month — unique, so a
 * month cannot be charged twice whichever run reaches it — gives the depreciation board its past,
 * and the schedule projects its future from the last of them.
 */
@NotAudited('written only by a depreciation run, whose record is the trail')
@Entity({ name: 'fixed_asset_depreciations' })
@Index('UQ_fixed_asset_depreciations_asset_period', ['fixedAssetId', 'periodEnd'], { unique: true })
@Index('IDX_fixed_asset_depreciations_org_period', ['organizationId', 'periodEnd'])
@Index('IDX_fixed_asset_depreciations_run', ['runId'])
@Check('CHK_fixed_asset_depreciations_amount', `"amount" > 0`)
@Check('CHK_fixed_asset_depreciations_revaluation', `"surplus_transfer" >= 0 AND "deficit_released" >= 0`)
export class FixedAssetDepreciation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_fixed_asset_depreciations_organization')
  organization?: TenantRef;

  @Column({ name: 'fixed_asset_id', type: 'uuid' })
  fixedAssetId: string;

  @ManyToOne('FixedAsset', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'fixed_asset_id', foreignKeyConstraintName: 'FK_fixed_asset_depreciations_asset' })
  fixedAsset?: FixedAsset;

  /** The last day of the month charged. */
  @Column({ name: 'period_end', type: 'date' })
  periodEnd: string;

  @Column('decimal', { precision: 18, scale: 2, transformer: numericTransformerNotNull })
  amount: number;

  @Column('decimal', { name: 'accumulated_after', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  accumulatedAfter: number;

  @Column('decimal', { name: 'book_value_after', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  bookValueAfter: number;

  /**
   * What the month moved from the asset's revaluation surplus to retained earnings, in the same
   * entry — the share of the surplus its charge consumed, for a class that transfers it as the
   * asset is used (IAS 16.41).
   */
  @Column('decimal', { name: 'surplus_transfer', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  surplusTransfer: number;

  /** What its charge gave back of the decreases the result took (`FixedAsset.revaluationDeficit`). */
  @Column('decimal', { name: 'deficit_released', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  deficitReleased: number;

  @Column({ name: 'journal_entry_id', type: 'uuid' })
  journalEntryId: string;

  /**
   * The run that charged it. Null only for a month charged before runs were recorded (migration
   * 1789790000000): what ran those was never written down, and is not made up here.
   */
  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null;

  @ManyToOne('FixedAssetDepreciationRun', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'run_id', foreignKeyConstraintName: 'FK_fixed_asset_depreciations_run' })
  run?: FixedAssetDepreciationRun;

  @ManyToOne('JournalEntry', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'journal_entry_id', foreignKeyConstraintName: 'FK_fixed_asset_depreciations_entry' })
  journalEntry?: { readonly id: string };

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
