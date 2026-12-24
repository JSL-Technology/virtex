import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type PublishedContent, publishedContentIssues } from '../markets';
import { PublishedDataCatalogue } from './published-data.catalogue';

const REFRESH_EVERY_MS = 30_000;

/**
 * Puts the version in force of every dataset in this process's memory: when it starts, half a
 * minute after another replica put one in force, and at once in the replica that did.
 *
 * Looking costs one small query by index. The facts carry their own dates, so half a minute between
 * replicas never makes two of them answer differently about the same day of the past.
 */
@Injectable()
export class PublishedDataMemory implements OnApplicationBootstrap {
  private readonly logger = new Logger(PublishedDataMemory.name);
  /** Versions this process could not read: said once, not every half minute. */
  private readonly unreadable = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly catalogue: PublishedDataCatalogue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.poll();
  }

  // cron-exclusive-allow: each replica keeps its own copy in memory; only one of them doing it would leave the others behind.
  @Interval(REFRESH_EVERY_MS)
  async poll(): Promise<void> {
    try {
      await this.refresh();
    } catch (error) {
      // What was in force stays: better half a minute old than nothing.
      this.logger.warn({ event: 'published_data_refresh_failed', error: (error as Error).message });
    }
  }

  async refresh(): Promise<void> {
    const inForce: Array<{ id: string; dataset: string }> = await this.dataSource.query(
      `SELECT "id", "dataset" FROM "published_data_versions" WHERE "status" = 'ACTIVE'`,
    );
    const versionOf = new Map(inForce.map((row) => [row.dataset, row.id]));
    for (const { dataset } of this.catalogue.all()) {
      const wanted = versionOf.get(dataset.definition.key) ?? null;
      if (dataset.inForce.versionId === wanted || (wanted !== null && this.unreadable.has(wanted))) continue;
      if (wanted === null) dataset.reset();
      else await this.install(dataset.definition.key, wanted);
    }
  }

  private async install(key: string, versionId: string): Promise<void> {
    const { dataset } = this.catalogue.require(key);
    const [row]: Array<{ content: PublishedContent; revision: number }> = await this.dataSource.query(
      `SELECT "content", "revision" FROM "published_data_versions" WHERE "id" = $1`,
      [versionId],
    );
    // A version approved under other rules — a later release of the program, rolled back — is not
    // read half way: the facts already in memory go on answering, and the team is told in the log.
    const issues = row ? publishedContentIssues(dataset.definition, row.content) : [];
    if (!row || issues.length > 0) {
      this.unreadable.add(versionId);
      this.logger.error({ event: 'published_data_unreadable', dataset: key, versionId, issues: issues.slice(0, 5) });
      return;
    }
    dataset.install(row.content, { versionId, revision: row.revision });
    this.logger.log({ event: 'published_data_installed', dataset: key, versionId, revision: row.revision });
  }
}
