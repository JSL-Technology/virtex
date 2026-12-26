import { Audited } from '../../../audit/audited.decorator';
import { Check, Column, JoinColumn, ManyToOne, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { NumberSeriesReset, NumberSeriesType } from '@virtex/shared/types';

/**
 * How one series numbers its documents: prefix, format and when it restarts (ARQ-04).
 *
 * The count itself is in `number_series_counters`, one row per period, so that a yearly series
 * keeps each year's count and the configuration is edited without touching the hot row every
 * document locks.
 */
@Audited()
@Entity({ name: 'number_series' })
@Index('UQ_number_series_type_scope', ['organizationId', 'type', 'scopeId'], { unique: true })
// The same rules `isValidSeriesPattern` applies, held by the database too: a series always prints
// its number, and one that restarts every year prints the year, or it would repeat last year's.
@Check('CHK_number_series_reset', `"reset_policy" IN ('YEARLY', 'NEVER')`)
@Check('CHK_number_series_pattern', `"pattern" LIKE '%{number%' AND ("reset_policy" = 'NEVER' OR "pattern" LIKE '%{year}%')`)
export class NumberSeries {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: the platform holds a tenant id without depending on Identity's
   * entity classes (as `currencies` does).
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_number_series_organization' })
  organization?: unknown;

  @Column({ name: 'document_type', type: 'varchar', length: 40 })
  type: NumberSeriesType;

  /** The journal, for journal entries; `UNSCOPED` for a series that is one per type. */
  @Column({ name: 'scope_id', type: 'uuid' })
  scopeId: string;

  /** What the scope is called — the journal's code — for the settings screen. */
  @Column({ name: 'scope_label', type: 'varchar', length: 80, nullable: true })
  scopeLabel: string | null;

  @Column({ type: 'varchar', length: 20 })
  prefix: string;

  @Column({ type: 'varchar', length: 60 })
  pattern: string;

  @Column({ name: 'reset_policy', type: 'varchar', length: 10 })
  reset: NumberSeriesReset;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
