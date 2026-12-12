import { Audited } from '../../../audit/audited.decorator';
import { Check, Column, JoinColumn, ManyToOne, Entity, Generated, PrimaryColumn } from 'typeorm';
import type { NumberSeries } from './number-series.entity';

/**
 * The last number a series handed out in one period.
 *
 * ## Why a row and not a Postgres sequence
 *
 * A `SEQUENCE` is non-transactional: a rolled-back document keeps the number it consumed, and the
 * book gets a hole. The libro diario in the Dominican Republic, Mexico's `NumUnIdenPol`, and the
 * same requirement in Colombia, Peru and Ecuador ask for a consecutive series without gaps; an
 * auditor reads a hole as a deleted document. The row is incremented by `INSERT … ON CONFLICT …
 * RETURNING` in the transaction that writes the document: commit and the number is spent, roll
 * back and it returns to the series.
 */
@Audited()
@Entity({ name: 'number_series_counters' })
@Check('CHK_number_series_counters_last', `"last_number" >= 0`)
export class NumberSeriesCounter {
  /**
   * Not the key — `(series_id, period)` is — but the handle the financial audit records a change
   * by: a next number moved forward in Settings is the gap an auditor would otherwise read as
   * deleted documents, and the audit subscriber identifies rows by `id`.
   */
  @Column({ type: 'uuid', unique: true })
  @Generated('uuid')
  id: string;

  @PrimaryColumn({ name: 'series_id', type: 'uuid' })
  seriesId: string;

  /** Its series; a series removed with its company takes its counters with it. */
  @ManyToOne('NumberSeries', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'series_id', foreignKeyConstraintName: 'FK_number_series_counters_series' })
  series?: NumberSeries;

  /** The year for a yearly series; 0 for one that never restarts. */
  @PrimaryColumn({ type: 'int' })
  period: number;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: the platform holds a tenant id without depending on Identity's
   * entity classes (as `currencies` does).
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_number_series_counters_organization' })
  organization?: unknown;

  /** The highest number handed out so far. The next document gets `lastNumber + 1`. */
  @Column({ name: 'last_number', type: 'bigint', default: 0 })
  lastNumber: string;
}
