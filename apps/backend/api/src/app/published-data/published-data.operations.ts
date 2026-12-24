import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { addDaysIso, daysBetween } from '../common/dates';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import type { PublishedDataOwner } from '../contracts/published-data/published-data.contract';
import {
  PUBLISHED_DATA_IN_FORCE,
  PUBLISHED_DATA_NEEDS_ATTENTION,
  PublishedDataInForceEvent,
  PublishedDataNeedsAttentionEvent,
} from '../contracts/published-data/published-data.events';
import { ConflictError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import {
  canonicalPublishedContent,
  type PublishedContent,
  publishedChangesBetween,
  publishedContentIssues,
  type PublishedDatasetDefinition,
  type PublishedIssue,
  type PublishedRowChange,
  type PublishedSource,
  type PublishedSubject,
  type PublishedTable,
} from '../markets';
import { countryToday } from '../shared/fiscal-clock';
import { PublishedDataConfirmation } from './entities/published-data-confirmation.entity';
import { type PublishedEvidence, PublishedDataVersion, type PublishedVersionStatus } from './entities/published-data-version.entity';
import { PublishedDataWatch } from './entities/published-data-watch.entity';
import { PublishedDataCatalogue } from './published-data.catalogue';
import { PublishedDataMemory } from './published-data.memory';
import { PublishedDataStore } from './published-data.store';
import { addressToday } from './watched-address';

/** Whether the facts will still have an answer: `none` when they hold until something changes. */
export type PublishedCoverage = 'open' | 'covered' | 'expiring' | 'expired';

/** A version as the team sees it in a list: without its content. */
export type PublishedVersionSummary = Omit<PublishedDataVersion, 'content' | 'basedOn' | 'evidence'> & {
  proposedByName: string | null;
  decidedByName: string | null;
};

export interface PublishedDatasetSummary {
  key: string;
  country: string;
  subject: PublishedSubject;
  authority: string;
  /** Null while what the program ships with, or what the owner's tables hold, is what applies. */
  inForce: PublishedVersionSummary | null;
  source: PublishedSource | null;
  /** The last day the content has an answer for; null when it never ends. */
  coversUntil: string | null;
  /** The last check that facts with no end still hold; null where the content says itself how far it reaches. */
  confirmation: { until: string; confirmedAt: Date | null; confirmedByName: string | null; note: string | null; sourceUrl: string | null } | null;
  /** The first of the two to arrive: what the team has to act before. */
  validUntil: string | null;
  coverage: PublishedCoverage;
  /** Days left until `validUntil`; negative once it passed. */
  daysLeft: number | null;
  /** This process answers from the version in force: false for a moment after one takes force, or when it cannot be read. */
  applied: boolean;
  drafts: number;
  proposals: number;
  /** Official pages with something new nobody has looked at, and pages the platform could not read. */
  publicationsChanged: number;
  publicationsUnread: number;
}

export interface PublishedDatasetDetail extends PublishedDatasetSummary {
  tables: readonly PublishedTable[];
  content: PublishedContent;
  open: PublishedVersionSummary[];
  watched: Array<{ code: string; url: string; title: string; last: PublishedDataWatch | null; seenByName: string | null }>;
}

export interface PublishedVersionDetail extends PublishedVersionSummary {
  content: PublishedContent;
  evidence: readonly PublishedEvidence[] | null;
  tables: readonly PublishedTable[];
  issues: readonly PublishedIssue[];
  changes: readonly PublishedRowChange[];
  /** Changes to rows already in force: documents already issued are not touched, new ones dated then are. */
  changesInThePast: number;
  /** The version it was made from is still the one in force: it can be decided on. */
  upToDate: boolean;
}

export interface PublishedDataToPropose {
  content: unknown;
  source: PublishedSource;
  note: string | null;
}

export interface PublishedDraft extends PublishedDataToPropose {
  evidence: readonly PublishedEvidence[];
}

/**
 * The facts authorities publish, as the platform's team keeps them: what applies, until when, what
 * is proposed and who decides (ADR-0035). Every table here belongs to the platform and not to a
 * company: `tenant-scope-guard-allow` on each read says so.
 */
@Injectable()
export class PublishedDataOperations {
  private readonly logger = new Logger(PublishedDataOperations.name);

  constructor(
    @InjectRepository(PublishedDataVersion) private readonly versions: Repository<PublishedDataVersion>,
    @InjectRepository(PublishedDataConfirmation) private readonly confirmations: Repository<PublishedDataConfirmation>,
    @InjectRepository(PublishedDataWatch) private readonly watch: Repository<PublishedDataWatch>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly catalogue: PublishedDataCatalogue,
    private readonly store: PublishedDataStore,
    private readonly memory: PublishedDataMemory,
    private readonly auditTrail: ChangeAuditPort,
    private readonly events: EventEmitter2,
  ) {}

  async all(): Promise<PublishedDatasetSummary[]> {
    const owners = this.catalogue.all();
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const [open, looks, confirmed] = await Promise.all([this.summaries({ status: In(['ACTIVE', 'DRAFT', 'PROPOSED']) }), this.watch.find(), this.lastConfirmations()]);
    return Promise.all(owners.map((owner) => this.summaryOf(owner, open, looks, confirmed)));
  }

  async one(key: string): Promise<PublishedDatasetDetail> {
    const owner = this.catalogue.require(key);
    const { definition } = owner.dataset;
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const [open, looks, confirmed] = await Promise.all([
      this.summaries({ dataset: key, status: In(['ACTIVE', 'DRAFT', 'PROPOSED']) }),
      this.watch.findBy({ dataset: key }),
      this.lastConfirmations(key),
    ]);
    const names = await this.namesOf(looks.map((look) => look.seenBy));
    const last = new Map(looks.map((look) => [look.sourceCode, look]));
    return {
      ...(await this.summaryOf(owner, open, looks, confirmed)),
      tables: definition.tables,
      content: await this.contentInForce(owner, this.dataSource.manager),
      open: open.filter((version) => version.status !== 'ACTIVE'),
      watched: definition.watched.map((page) => {
        const look = last.get(page.code) ?? null;
        return { ...page, url: addressToday(page, definition.country), last: look, seenByName: look?.seenBy ? (names.get(look.seenBy) ?? null) : null };
      }),
    };
  }

  async versionsOf(key: string, page?: number, pageSize?: number): Promise<Page<PublishedVersionSummary>> {
    this.catalogue.require(key);
    const paging = resolvePaging(page, pageSize, 20);
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const [rows, total] = await this.versions.findAndCount({
      select: SUMMARY_COLUMNS,
      where: { dataset: key },
      order: { revision: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(await this.named(rows), total, paging);
  }

  async version(key: string, id: string): Promise<PublishedVersionDetail> {
    const owner = this.catalogue.require(key);
    const { definition } = owner.dataset;
    const row = await this.requireVersion(key, id);
    const base = await this.contentBefore(owner, row);
    const changes = publishedChangesBetween(definition.tables, base, row.content);
    const today = countryToday(definition.country);
    const [summary] = await this.named([row]);
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const inForce = await this.versions.findOne({ select: ['id'], where: { dataset: key, status: 'ACTIVE' } });
    return {
      ...summary,
      content: row.content,
      evidence: row.evidence,
      tables: definition.tables,
      issues: publishedContentIssues(definition, row.content),
      changes,
      changesInThePast: changes.filter((change) => startedBy(definition, change, today)).length,
      upToDate: (inForce?.id ?? null) === row.basedOnId,
    };
  }

  /** What a content would change and what is wrong with it, before anybody proposes it. */
  async check(key: string, input: unknown): Promise<{ content: PublishedContent; issues: readonly PublishedIssue[]; changes: readonly PublishedRowChange[]; coversUntil: string | null }> {
    const owner = this.catalogue.require(key);
    const { definition } = owner.dataset;
    const content = canonicalPublishedContent(definition.tables, input);
    const issues = publishedContentIssues(definition, content);
    return {
      content,
      issues,
      changes: publishedChangesBetween(definition.tables, await this.contentInForce(owner, this.dataSource.manager), content),
      coversUntil: issues.length === 0 ? definition.coversUntil(content) : null,
    };
  }

  async propose(key: string, proposal: PublishedDataToPropose, actorUserId: string): Promise<PublishedVersionDetail> {
    const id = await this.recorded(key, proposal, 'PERSON', null, actorUserId);
    this.attention(key, 'proposal', id, actorUserId);
    return this.version(key, id);
  }

  /** What the machine read in an official publication. It waits for a person; null when it says what already applies or already waits. */
  async draft(key: string, draft: PublishedDraft): Promise<string | null> {
    try {
      const id = await this.recorded(key, draft, 'MACHINE', draft.evidence, null);
      this.attention(key, 'draft', id, null);
      return id;
    } catch (error) {
      if (error instanceof ConflictError) return null;
      throw error;
    }
  }

  private async recorded(
    key: string,
    proposal: PublishedDataToPropose,
    origin: 'PERSON' | 'MACHINE',
    evidence: readonly PublishedEvidence[] | null,
    actorUserId: string | null,
  ): Promise<string> {
    const owner = this.catalogue.require(key);
    const { definition } = owner.dataset;
    const content = canonicalPublishedContent(definition.tables, proposal.content);
    const issues = publishedContentIssues(definition, content);
    if (issues.length > 0) throw new UnprocessableEntityError('published_data.content_not_valid', { count: issues.length });
    return this.dataSource.transaction(async (manager) => {
      const before = await this.contentInForce(owner, manager);
      if (publishedChangesBetween(definition.tables, before, content).length === 0) throw new ConflictError('published_data.changes_nothing');
      // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
      const inForce = await manager.findOne(PublishedDataVersion, { select: ['id'], where: { dataset: key, status: 'ACTIVE' } });
      const id = await this.store.record(manager, {
        dataset: key,
        origin,
        content,
        contentSha256: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
        coversUntil: definition.coversUntil(content),
        source: proposal.source,
        evidence,
        note: proposal.note,
        basedOnId: inForce?.id ?? null,
        actorUserId,
      });
      if (actorUserId) await this.audit(manager, id, actorUserId, 'CREATE', { dataset: key, status: 'PROPOSED' });
      return id;
    });
  }

  /** Takes a draft of the machine as one's own proposal: from here on whoever took it answers for it. */
  async adopt(key: string, id: string, note: string | null, actorUserId: string): Promise<PublishedVersionDetail> {
    await this.decided(key, id, actorUserId, 'PROPOSED', (manager) => this.store.adopt(manager, id, actorUserId, note));
    this.attention(key, 'proposal', id, actorUserId);
    return this.version(key, id);
  }

  async withdraw(key: string, id: string, reason: string, actorUserId: string): Promise<PublishedVersionDetail> {
    await this.decided(key, id, actorUserId, 'WITHDRAWN', (manager) => this.store.withdraw(manager, id, actorUserId, reason));
    return this.version(key, id);
  }

  async reject(key: string, id: string, reason: string, actorUserId: string): Promise<PublishedVersionDetail> {
    await this.decided(key, id, actorUserId, 'REJECTED', (manager) => this.store.reject(manager, id, actorUserId, reason));
    return this.version(key, id);
  }

  /** Puts a version in force and writes it where its owner reads it, all or nothing. */
  async approve(key: string, id: string, reason: string, actorUserId: string): Promise<PublishedVersionDetail> {
    const owner = this.catalogue.require(key);
    const { definition } = owner.dataset;
    await this.decided(key, id, actorUserId, 'ACTIVE', async (manager) => {
      const row = await manager.findOneByOrFail(PublishedDataVersion, { id });
      // The rules may be stricter than on the day it was proposed: a release came in between.
      const issues = publishedContentIssues(definition, row.content);
      if (issues.length > 0) throw new UnprocessableEntityError('published_data.content_not_valid', { count: issues.length });
      await this.store.approve(manager, id, actorUserId, reason);
      await owner.project?.(manager, id);
    });
    await this.memory.poll();
    this.events.emit(PUBLISHED_DATA_IN_FORCE, { dataset: key, country: definition.country, subject: definition.subject, versionId: id } satisfies PublishedDataInForceEvent);
    this.attention(key, 'in_force', id, actorUserId);
    return this.version(key, id);
  }

  /** Somebody opened the source and what applies is still what it says. One person is enough: nothing changes. */
  async confirm(key: string, checked: { versionId: string | null; until: string; sourceUrl: string | null; note: string }, actorUserId: string): Promise<PublishedDatasetDetail> {
    const { definition } = this.catalogue.require(key).dataset;
    if (definition.confirmedUntil === null) throw new ConflictError('published_data.nothing_to_confirm');
    await this.dataSource.transaction(async (manager) => {
      const id = await this.store.confirm(manager, { dataset: key, ...checked, actorUserId });
      await this.auditTrail.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId: null, entity: 'published_data_confirmations', entityId: id, action: 'CREATE', before: null, after: { dataset: key, ...checked } },
      ]);
    });
    return this.one(key);
  }

  /** Somebody looked at what an official page says now. */
  async seen(key: string, sourceCode: string, actorUserId: string): Promise<PublishedDatasetDetail> {
    this.catalogue.require(key);
    // tenant-scope-guard-allow: the official pages the platform looks at are global, not a company's.
    await this.watch.update({ dataset: key, sourceCode }, { seenBy: actorUserId, seenAt: new Date() });
    return this.one(key);
  }

  /** Every dataset that stops having an answer soon, or did: what the daily reminder and the gauges read. */
  async endingSoon(): Promise<PublishedDatasetSummary[]> {
    return (await this.all()).filter((dataset) => dataset.coverage === 'expiring' || dataset.coverage === 'expired');
  }

  attention(key: string, matter: PublishedDataNeedsAttentionEvent['matter'], versionId: string | null, actorUserId: string | null, coversUntil?: string | null): void {
    const { country, subject, authority } = this.catalogue.require(key).dataset.definition;
    this.events.emit(PUBLISHED_DATA_NEEDS_ATTENTION, { dataset: key, country, subject, authority, matter, versionId, actorUserId, coversUntil } satisfies PublishedDataNeedsAttentionEvent);
  }

  private async decided(key: string, id: string, actorUserId: string, status: PublishedVersionStatus, decide: (manager: EntityManager) => Promise<void>): Promise<void> {
    this.catalogue.require(key);
    const before = await this.requireVersion(key, id);
    await this.dataSource.transaction(async (manager) => {
      await decide(manager);
      await this.audit(manager, id, actorUserId, 'UPDATE', { dataset: key, status }, { dataset: key, status: before.status });
    });
    this.logger.log({ event: 'published_data_decided', dataset: key, versionId: id, status, actorUserId });
  }

  private audit(manager: EntityManager, id: string, userId: string, action: 'CREATE' | 'UPDATE', after: object, before: object | null = null): Promise<void> {
    return this.auditTrail.recordChangesWithin(manager, [
      { userId, organizationId: null, entity: 'published_data_versions', entityId: id, action, before, after },
    ]);
  }

  private async requireVersion(key: string, id: string): Promise<PublishedDataVersion> {
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const row = await this.versions.findOneBy({ id, dataset: key });
    if (!row) throw new NotFoundError('published_data.version_not_found');
    return row;
  }

  /** What applies today, read where it is kept: never this process's copy, which may be half a minute old. */
  private async contentInForce(owner: PublishedDataOwner, manager: EntityManager): Promise<PublishedContent> {
    const { definition } = owner.dataset;
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const row = await manager.findOne(PublishedDataVersion, { select: ['id', 'content'], where: { dataset: definition.key, status: 'ACTIVE' } });
    return row?.content ?? this.contentWithoutVersion(owner, manager);
  }

  private async contentWithoutVersion(owner: PublishedDataOwner, manager: EntityManager): Promise<PublishedContent> {
    const { definition } = owner.dataset;
    const content = definition.factory?.content ?? (await owner.readCurrent?.(manager)) ?? {};
    return canonicalPublishedContent(definition.tables, content);
  }

  /** What a version is compared with: the one it was made from, whatever is in force now. */
  private async contentBefore(owner: PublishedDataOwner, version: PublishedDataVersion): Promise<PublishedContent> {
    if (version.basedOnId) return (await this.requireVersion(version.dataset, version.basedOnId)).content;
    // The first version of facts that lived in the owner's tables replaced them: once in force there
    // is nothing left to compare it with but itself.
    if (!owner.dataset.definition.factory && ['ACTIVE', 'SUPERSEDED'].includes(version.status)) return version.content;
    return this.contentWithoutVersion(owner, this.dataSource.manager);
  }

  private async summaryOf(owner: PublishedDataOwner, open: PublishedVersionSummary[], looks: PublishedDataWatch[], confirmed: LastConfirmation[]): Promise<PublishedDatasetSummary> {
    const { definition } = owner.dataset;
    const own = open.filter((version) => version.dataset === definition.key);
    const inForce = own.find((version) => version.status === 'ACTIVE') ?? null;
    const coversUntil = inForce ? inForce.coversUntil : definition.coversUntil(await this.contentWithoutVersion(owner, this.dataSource.manager));
    const confirmation = confirmationOf(definition, inForce, confirmed);
    const validUntil = [coversUntil, confirmation?.until ?? null].filter((day) => day !== null).sort()[0] ?? null;
    const daysLeft = validUntil ? daysBetween(countryToday(definition.country), validUntil) : null;
    const watchedCodes = new Set(definition.watched.map((page) => page.code));
    const pages = looks.filter((look) => look.dataset === definition.key && watchedCodes.has(look.sourceCode));
    return {
      key: definition.key,
      country: definition.country,
      subject: definition.subject,
      authority: definition.authority,
      inForce,
      source: inForce
        ? { title: inForce.sourceTitle, url: inForce.sourceUrl, legalBasis: inForce.legalBasis, publishedOn: inForce.publishedOn }
        : (definition.factory?.source ?? null),
      coversUntil,
      confirmation,
      validUntil,
      coverage: coverageOf(daysLeft, definition.warnDays),
      daysLeft,
      applied: owner.dataset.inForce.versionId === (inForce?.id ?? null),
      drafts: own.filter((version) => version.status === 'DRAFT').length,
      proposals: own.filter((version) => version.status === 'PROPOSED').length,
      publicationsChanged: pages.filter((look) => look.changedAt && (!look.seenAt || look.seenAt < look.changedAt)).length,
      publicationsUnread: pages.filter((look) => look.outcome === 'REFUSED' || look.outcome === 'FAILED').length,
    };
  }

  private async summaries(where: Parameters<Repository<PublishedDataVersion>['findBy']>[0]): Promise<PublishedVersionSummary[]> {
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    return this.named(await this.versions.find({ select: SUMMARY_COLUMNS, where, order: { dataset: 'ASC', revision: 'DESC' } }));
  }

  /** The latest confirmation of each version, with the name of whoever made it. */
  private async lastConfirmations(dataset?: string): Promise<LastConfirmation[]> {
    // tenant-scope-guard-allow: the facts authorities publish are global, not a company's.
    const rows = await this.confirmations.find({ where: dataset ? { dataset } : {}, order: { until: 'DESC', confirmedAt: 'DESC' } });
    const latest = new Map<string, PublishedDataConfirmation>();
    for (const row of rows) if (!latest.has(`${row.dataset}|${row.versionId}`)) latest.set(`${row.dataset}|${row.versionId}`, row);
    const names = await this.namesOf([...latest.values()].map((row) => row.confirmedBy));
    return [...latest.values()].map((row) => ({ ...row, confirmedByName: names.get(row.confirmedBy) ?? null }));
  }

  private async named(rows: PublishedDataVersion[]): Promise<PublishedVersionSummary[]> {
    const names = await this.namesOf(rows.flatMap((row) => [row.proposedBy, row.decidedBy]));
    return rows.map(({ content: _content, evidence: _evidence, basedOn: _basedOn, ...row }) => ({
      ...row,
      proposedByName: row.proposedBy ? (names.get(row.proposedBy) ?? null) : null,
      decidedByName: row.decidedBy ? (names.get(row.decidedBy) ?? null) : null,
    }));
  }

  private async namesOf(userIds: ReadonlyArray<string | null>): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
    if (ids.length === 0) return new Map();
    const people: Array<{ id: string; name: string }> = await this.dataSource.query(
      `SELECT id, btrim(concat_ws(' ', "firstName", "lastName")) AS name FROM users WHERE id = ANY ($1::uuid[])`,
      [ids],
    );
    return new Map(people.map((person) => [person.id, person.name]));
  }
}

/** Everything but the content, which may be thousands of rows a list does not show. */
const SUMMARY_COLUMNS = [
  'id', 'dataset', 'revision', 'status', 'origin', 'contentSha256', 'coversUntil', 'sourceTitle', 'sourceUrl', 'legalBasis', 'publishedOn',
  'note', 'basedOnId', 'proposedBy', 'proposedAt', 'decidedBy', 'decidedAt', 'decisionReason', 'activatedAt', 'supersededAt', 'createdAt',
] as const satisfies ReadonlyArray<keyof PublishedDataVersion> as unknown as Array<keyof PublishedDataVersion>;

type LastConfirmation = PublishedDataConfirmation & { confirmedByName: string | null };

/** What two people looked at and put in force needs no other look for a year. */
const DAYS_AN_APPROVAL_IS_GOOD_FOR = 365;

function confirmationOf(
  definition: PublishedDatasetDefinition<unknown>,
  inForce: PublishedVersionSummary | null,
  confirmed: readonly LastConfirmation[],
): PublishedDatasetSummary['confirmation'] {
  if (definition.confirmedUntil === null) return null;
  const byItself = inForce?.activatedAt ? addDaysIso(inForce.activatedAt.toISOString().slice(0, 10), DAYS_AN_APPROVAL_IS_GOOD_FOR) : definition.confirmedUntil;
  const last = confirmed.find((row) => row.dataset === definition.key && row.versionId === (inForce?.id ?? null));
  if (last && last.until >= byItself) {
    return { until: last.until, confirmedAt: last.confirmedAt, confirmedByName: last.confirmedByName, note: last.note, sourceUrl: last.sourceUrl };
  }
  return { until: byItself, confirmedAt: inForce?.activatedAt ?? null, confirmedByName: inForce?.decidedByName ?? null, note: null, sourceUrl: null };
}

export function coverageOf(daysLeft: number | null, warnDays: number): PublishedCoverage {
  if (daysLeft === null) return 'open';
  if (daysLeft < 0) return 'expired';
  return daysLeft <= warnDays ? 'expiring' : 'covered';
}

/** Whether a row that changes was already answering for some day up to today. */
function startedBy(definition: PublishedDatasetDefinition<unknown>, change: PublishedRowChange, today: string): boolean {
  const table = definition.tables.find((candidate) => candidate.name === change.table);
  if (!table?.validity) return false;
  const { from, to } = table.validity;
  const starts = [change.before, change.after].filter((row) => row !== null).map((row) => String(row[from]));
  if (!starts.some((day) => day <= today)) return false;
  // Closing a period that was open is how a new one begins: it does not change what already happened.
  const onlyEnds = change.change === 'changed' && change.columns.every((column) => column === to);
  return !(onlyEnds && String(change.after?.[to] ?? '9999-12-31') >= today);
}
