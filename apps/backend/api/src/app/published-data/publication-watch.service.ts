import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ExternalEffect, externalEffectAllowed } from '../config/external-effects';
import { PUBLICATION_CHANGED, PublicationChangedEvent } from '../contracts/published-data/published-data.events';
import type { WatchedPublication } from '../markets';
import { isRefusal, networkFailure, type OfficialDocument, OfficialSourceClient } from '../shared/official-sources/official-source.client';
import { readableText } from '../shared/official-sources/readable-text';
import { ClusterGauges } from '../shared/observability/cluster-gauges';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { type PublicationWatchOutcome, PublishedDataWatch } from './entities/published-data-watch.entity';
import { PublishedDataCatalogue } from './published-data.catalogue';
import { PUBLISHED_DATA_GAUGES } from './published-data.metrics';
import { PublishedDataOperations } from './published-data.operations';
import { addressToday } from './watched-address';

/** Looks in a row that did not read a page before the team is told: a site down for a day is not news. */
const FAILURES_WORTH_TELLING = 3;
const NOT_MODIFIED = 304;

/**
 * Looks once a day at the official pages behind each dataset, and says when one says something new.
 *
 * It never decides what changed means: it tells the team and, where the platform uses AI, has the
 * page read and a draft written, which a person takes or discards. An authority that refuses
 * automated reading is not insisted on: the console asks a person to open the page.
 */
@Injectable()
export class PublicationWatchService {
  private readonly logger = new Logger(PublicationWatchService.name);

  constructor(
    @InjectRepository(PublishedDataWatch) private readonly watch: Repository<PublishedDataWatch>,
    private readonly catalogue: PublishedDataCatalogue,
    private readonly operations: PublishedDataOperations,
    private readonly source: OfficialSourceClient,
    private readonly events: EventEmitter2,
    private readonly gauges: ClusterGauges,
  ) {}

  /** Before the working day starts in the Americas. */
  @Cron('41 10 * * *')
  @ExclusiveJob()
  async daily(): Promise<void> {
    if (externalEffectAllowed(ExternalEffect.ReferenceData)) {
      for (const { dataset } of this.catalogue.all()) {
        for (const page of dataset.definition.watched) await this.look(dataset.definition.key, page);
      }
    }
    await this.remind();
  }

  /** What an operator does that this process may not do on its own is said, not skipped in silence. */
  get mayLook(): boolean {
    return externalEffectAllowed(ExternalEffect.ReferenceData);
  }

  async lookAt(key: string): Promise<void> {
    for (const page of this.catalogue.require(key).dataset.definition.watched) await this.look(key, page);
  }

  /** One look at one page. Never throws: a page that cannot be read is a finding, not a failure of the job. */
  private async look(dataset: string, watched: WatchedPublication): Promise<void> {
    const page = { ...watched, url: addressToday(watched, this.catalogue.require(dataset).dataset.definition.country) };
    try {
      // tenant-scope-guard-allow: the official pages the platform looks at are global, not a company's.
      const before = await this.watch.findOneBy({ dataset, sourceCode: page.code });
      // A page that moved is another page: what was known of the old address says nothing about it.
      const last = before?.url === page.url ? before : null;
      const found = await this.read(page, last);
      const changed = found.outcome === 'CHANGED';
      await this.watch.save({
        dataset,
        sourceCode: page.code,
        url: page.url,
        outcome: found.outcome,
        httpStatus: found.httpStatus,
        detail: found.detail,
        failures: found.outcome === 'REFUSED' || found.outcome === 'FAILED' ? (last?.failures ?? 0) + 1 : 0,
        contentSha256: found.sha256 ?? last?.contentSha256 ?? null,
        etag: found.document ? found.document.etag : (last?.etag ?? null),
        lastModified: found.document ? found.document.lastModified : (last?.lastModified ?? null),
        checkedAt: new Date(),
        changedAt: changed ? new Date() : (last?.changedAt ?? null),
        seenBy: changed ? null : (last?.seenBy ?? null),
        seenAt: changed ? null : (last?.seenAt ?? null),
      });
      if (changed && found.document) {
        this.operations.attention(dataset, 'source_changed', null, null);
        this.events.emit(PUBLICATION_CHANGED, {
          dataset, sourceCode: page.code, title: page.title, url: page.url,
          contentType: found.document.contentType, bytes: found.document.bytes,
        } satisfies PublicationChangedEvent);
      }
      if (found.outcome === 'REFUSED' && last?.outcome !== 'REFUSED') this.operations.attention(dataset, 'source_refused', null, null);
      if (found.outcome === 'FAILED' && (last?.failures ?? 0) + 1 === FAILURES_WORTH_TELLING) this.operations.attention(dataset, 'source_refused', null, null);
    } catch (error) {
      this.logger.error({ event: 'publication_watch_failed', dataset, source: page.code, error: (error as Error).message });
    }
  }

  private async read(
    page: WatchedPublication,
    last: PublishedDataWatch | null,
  ): Promise<{ outcome: PublicationWatchOutcome; httpStatus: number | null; detail: string | null; sha256: string | null; document: OfficialDocument | null }> {
    const nothing = { sha256: null, document: null };
    try {
      const document = await this.source.get(page.url, { etag: last?.etag, lastModified: last?.lastModified });
      const { status } = document;
      if (status === NOT_MODIFIED) return { outcome: 'UNCHANGED', httpStatus: status, detail: null, ...nothing };
      if (page.awaited && (status === 404 || status === 410)) return { outcome: 'AWAITED', httpStatus: status, detail: null, ...nothing };
      if (isRefusal(status)) return { outcome: 'REFUSED', httpStatus: status, detail: null, ...nothing };
      if (status < 200 || status >= 300 || document.bytes.length === 0) return { outcome: 'FAILED', httpStatus: status, detail: null, ...nothing };
      const sha256 = fingerprintOf(document);
      // The first look only learns what the page says: there is nothing to compare it with. Unless
      // the page was awaited, and then that it is there is the news.
      const isNew = last?.contentSha256 ? last.contentSha256 !== sha256 : page.awaited === true;
      const outcome = isNew ? 'CHANGED' : 'UNCHANGED';
      return { outcome, httpStatus: status, detail: null, sha256, document };
    } catch (error) {
      return { outcome: 'FAILED', httpStatus: null, detail: networkFailure(error).slice(0, 300), ...nothing };
    }
  }

  /** Facts about to stop having an answer: said every day they are, until somebody renews them. */
  private async remind(): Promise<void> {
    for (const { key, coverage, validUntil, daysLeft } of await this.operations.endingSoon()) {
      if (coverage === 'expired' || isReminderDay(daysLeft as number)) {
        this.operations.attention(key, coverage === 'expired' ? 'expired' : 'expiring', null, null, validUntil);
      }
      if (coverage === 'expired') this.logger.error({ event: 'published_data_expired', dataset: key, validUntil });
    }
  }

  @Cron('*/10 * * * *')
  @ExclusiveJob()
  async measure(): Promise<void> {
    const all = await this.operations.all();
    const reading = (value: (dataset: (typeof all)[number]) => number | null) =>
      all.flatMap((dataset) => {
        const measured = value(dataset);
        return measured === null ? [] : [{ labels: { dataset: dataset.key }, value: measured }];
      });
    await this.gauges.publish('published-data', {
      [PUBLISHED_DATA_GAUGES.daysLeft]: reading((dataset) => dataset.daysLeft),
      [PUBLISHED_DATA_GAUGES.waiting]: reading((dataset) => dataset.proposals + dataset.drafts),
      [PUBLISHED_DATA_GAUGES.unread]: reading((dataset) => dataset.publicationsUnread),
      [PUBLISHED_DATA_GAUGES.changed]: reading((dataset) => dataset.publicationsChanged),
    });
  }
}

/** Every day of the last week, and once a week before that. */
const isReminderDay = (daysLeft: number): boolean => daysLeft <= 7 || daysLeft % 7 === 0;

/** What a document says, whatever its markup: a page's text, a file's bytes. */
function fingerprintOf(document: OfficialDocument): string {
  const isPage = /html/i.test(document.contentType);
  return createHash('sha256')
    .update(isPage ? readableText(document.bytes.toString('utf8')) : document.bytes)
    .digest('hex');
}
