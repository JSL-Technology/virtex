import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

export const PUBLICATION_WATCH_OUTCOMES = ['UNCHANGED', 'CHANGED', 'AWAITED', 'REFUSED', 'FAILED'] as const;
/**
 * What looking at an official page found. `AWAITED`: the authority has not published it yet. `REFUSED` is the authority saying no to an automated
 * reader (401, 403, 429): the platform does not insist, a person opens the page.
 */
export type PublicationWatchOutcome = (typeof PUBLICATION_WATCH_OUTCOMES)[number];

/** The last look at one official page. */
@Entity({ name: 'published_data_watch' })
@Check('CHK_published_data_watch_outcome', `"outcome" IN ('UNCHANGED', 'CHANGED', 'AWAITED', 'REFUSED', 'FAILED')`)
@Check('CHK_published_data_watch_failures', `"failures" >= 0`)
export class PublishedDataWatch {
  @PrimaryColumn({ type: 'varchar', length: 64, primaryKeyConstraintName: 'PK_published_data_watch' })
  dataset: string;

  @PrimaryColumn({ name: 'source_code', type: 'varchar', length: 40, primaryKeyConstraintName: 'PK_published_data_watch' })
  sourceCode: string;

  @Column({ type: 'varchar', length: 1000 })
  url: string;

  @Column({ type: 'varchar', length: 10 })
  outcome: PublicationWatchOutcome;

  @Column({ name: 'http_status', type: 'int', nullable: true })
  httpStatus: number | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  detail: string | null;

  /** Looks in a row that did not read the page. */
  @Column({ type: 'int', default: 0 })
  failures: number;

  @Column({ name: 'content_sha256', type: 'varchar', length: 64, nullable: true })
  contentSha256: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  etag: string | null;

  @Column({ name: 'last_modified', type: 'varchar', length: 100, nullable: true })
  lastModified: string | null;

  @Column({ name: 'checked_at', type: 'timestamptz', default: () => 'now()' })
  checkedAt: Date;

  /** When what it says last changed; null until it does once. */
  @Column({ name: 'changed_at', type: 'timestamptz', nullable: true })
  changedAt: Date | null;

  /** Who looked at that change, and when: until then it is something to do. */
  @Column({ name: 'seen_by', type: 'uuid', nullable: true })
  seenBy: string | null;

  @Column({ name: 'seen_at', type: 'timestamptz', nullable: true })
  seenAt: Date | null;
}
