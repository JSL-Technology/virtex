import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import type { PublishedContent } from '../../markets';

/**
 * Where a version stands.
 *
 *     DRAFT ──▶ PROPOSED ──▶ ACTIVE ──▶ SUPERSEDED
 *       │           ├─────▶ REJECTED    (somebody else said no)
 *       └───────────┴─────▶ WITHDRAWN   (whoever proposed it took it back)
 *
 * A draft is what the machine read in an official publication: nobody's proposal until a person
 * takes it as theirs.
 */
export const PUBLISHED_VERSION_STATUSES = ['DRAFT', 'PROPOSED', 'ACTIVE', 'SUPERSEDED', 'REJECTED', 'WITHDRAWN'] as const;
export type PublishedVersionStatus = (typeof PUBLISHED_VERSION_STATUSES)[number];
export type PublishedVersionOrigin = 'PERSON' | 'MACHINE';

/** What the publication says, word for word, for a value the machine read in it. */
export interface PublishedEvidence {
  readonly table: string;
  readonly row: number;
  readonly quote: string;
}

/** One content of a dataset, whoever proposed it and whoever decided on it. Written only by the functions of the migration `PublishedData`. */
@Entity({ name: 'published_data_versions' })
@Unique('UQ_published_data_versions_revision', ['dataset', 'revision'])
@Index('UQ_published_data_versions_active', ['dataset'], { unique: true, where: `"status" = 'ACTIVE'` })
@Index('UQ_published_data_versions_open', ['dataset', 'contentSha256'], { unique: true, where: `"status" IN ('DRAFT', 'PROPOSED')` })
@Index('IDX_published_data_versions_waiting', ['status', 'createdAt'], { where: `"status" IN ('DRAFT', 'PROPOSED')` })
@Check('CHK_published_data_versions_status', `"status" IN ('DRAFT', 'PROPOSED', 'ACTIVE', 'SUPERSEDED', 'REJECTED', 'WITHDRAWN')`)
@Check('CHK_published_data_versions_origin', `"origin" IN ('PERSON', 'MACHINE')`)
@Check('CHK_published_data_versions_content', `jsonb_typeof("content") = 'object'`)
@Check(
  'CHK_published_data_versions_proposer',
  `("proposed_by" IS NULL) = ("proposed_at" IS NULL) AND ("proposed_by" IS NOT NULL OR ("origin" = 'MACHINE' AND "status" IN ('DRAFT', 'WITHDRAWN')))`,
)
@Check('CHK_published_data_versions_decision', `("decided_by" IS NULL) = ("decided_at" IS NULL)`)
@Check(
  'CHK_published_data_versions_second_person',
  `"status" NOT IN ('ACTIVE', 'SUPERSEDED', 'REJECTED') OR ("decided_by" IS NOT NULL AND "decided_by" <> "proposed_by")`,
)
@Check('CHK_published_data_versions_in_force', `"status" NOT IN ('ACTIVE', 'SUPERSEDED') OR "activated_at" IS NOT NULL`)
export class PublishedDataVersion {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_published_data_versions' })
  id: string;

  /** `DO.HOLIDAYS`: `PublishedDatasetDefinition.key`. */
  @Column({ type: 'varchar', length: 64 })
  dataset: string;

  /** 1, 2, 3… within the dataset, in the order they were recorded. */
  @Column({ type: 'int' })
  revision: number;

  @Column({ type: 'varchar', length: 12 })
  status: PublishedVersionStatus;

  @Column({ type: 'varchar', length: 8 })
  origin: PublishedVersionOrigin;

  @Column({ type: 'jsonb' })
  content: PublishedContent;

  @Column({ name: 'content_sha256', type: 'varchar', length: 64 })
  contentSha256: string;

  /** The last day it has an answer for; null when it holds until something changes. */
  @Column({ name: 'covers_until', type: 'date', nullable: true })
  coversUntil: string | null;

  @Column({ name: 'source_title', type: 'varchar', length: 300 })
  sourceTitle: string;

  @Column({ name: 'source_url', type: 'varchar', length: 1000, nullable: true })
  sourceUrl: string | null;

  @Column({ name: 'legal_basis', type: 'varchar', length: 1000, nullable: true })
  legalBasis: string | null;

  @Column({ name: 'published_on', type: 'date', nullable: true })
  publishedOn: string | null;

  @Column({ type: 'jsonb', nullable: true })
  evidence: readonly PublishedEvidence[] | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  note: string | null;

  /** The version in force when it was made; null for the one the program ships with. */
  @Column({ name: 'based_on_id', type: 'uuid', nullable: true })
  basedOnId: string | null;

  @ManyToOne(() => PublishedDataVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'based_on_id', foreignKeyConstraintName: 'FK_published_data_versions_based_on' })
  basedOn?: PublishedDataVersion;

  @Column({ name: 'proposed_by', type: 'uuid', nullable: true })
  proposedBy: string | null;

  @Column({ name: 'proposed_at', type: 'timestamptz', nullable: true })
  proposedAt: Date | null;

  @Column({ name: 'decided_by', type: 'uuid', nullable: true })
  decidedBy: string | null;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ name: 'decision_reason', type: 'varchar', length: 1000, nullable: true })
  decisionReason: string | null;

  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true })
  activatedAt: Date | null;

  @Column({ name: 'superseded_at', type: 'timestamptz', nullable: true })
  supersededAt: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
