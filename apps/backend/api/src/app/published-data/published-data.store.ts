import { HttpException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import type { PublishedContent, PublishedSource } from '../markets';
import type { PublishedEvidence, PublishedVersionOrigin } from './entities/published-data-version.entity';

export interface PublishedVersionToRecord {
  dataset: string;
  origin: PublishedVersionOrigin;
  content: PublishedContent;
  contentSha256: string;
  coversUntil: string | null;
  source: PublishedSource;
  evidence: readonly PublishedEvidence[] | null;
  note: string | null;
  basedOnId: string | null;
  /** Null only for a draft of the machine. */
  actorUserId: string | null;
}

/**
 * Every write of a version. The application's role cannot write the table: it calls the functions
 * that do, which hold the rules (migration `PublishedData`). This is the only place that names them,
 * and the only one that turns what they refuse into a message.
 */
@Injectable()
export class PublishedDataStore {
  record(manager: EntityManager, version: PublishedVersionToRecord): Promise<string> {
    return this.call(manager, 'published_data_record($1, $2, $3::jsonb, $4, $5::date, $6::jsonb, $7::jsonb, $8, $9, $10)', [
      version.dataset, version.origin, JSON.stringify(version.content), version.contentSha256, version.coversUntil, JSON.stringify(version.source),
      version.evidence ? JSON.stringify(version.evidence) : null, version.note, version.basedOnId, version.actorUserId,
    ]);
  }

  adopt(manager: EntityManager, versionId: string, actorUserId: string, note: string | null): Promise<void> {
    return this.call(manager, 'published_data_adopt($1, $2, $3)', [versionId, actorUserId, note]);
  }

  approve(manager: EntityManager, versionId: string, actorUserId: string, reason: string): Promise<void> {
    return this.call(manager, 'published_data_approve($1, $2, $3)', [versionId, actorUserId, reason]);
  }

  reject(manager: EntityManager, versionId: string, actorUserId: string, reason: string): Promise<void> {
    return this.call(manager, 'published_data_reject($1, $2, $3)', [versionId, actorUserId, reason]);
  }

  withdraw(manager: EntityManager, versionId: string, actorUserId: string, reason: string): Promise<void> {
    return this.call(manager, 'published_data_withdraw($1, $2, $3)', [versionId, actorUserId, reason]);
  }

  confirm(manager: EntityManager, confirmation: { dataset: string; versionId: string | null; until: string; sourceUrl: string | null; note: string; actorUserId: string }): Promise<string> {
    return this.call(manager, 'published_data_confirm($1, $2, $3::date, $4, $5, $6)', [
      confirmation.dataset, confirmation.versionId, confirmation.until, confirmation.sourceUrl, confirmation.note, confirmation.actorUserId,
    ]);
  }

  private async call<T>(manager: EntityManager, invocation: string, parameters: unknown[]): Promise<T> {
    try {
      const [{ result }] = await manager.query(`SELECT ${invocation} AS result`, parameters);
      return result as T;
    } catch (error) {
      throw refusalOf(error) ?? error;
    }
  }
}

/** What a function of the module, or a constraint of its tables, refused — as the caller is told; null for anything else. */
export function refusalOf(error: unknown): HttpException | null {
  const { code, constraint } = ((error as { driverError?: unknown })?.driverError ?? {}) as { code?: string; constraint?: string };
  switch (code) {
    case 'VP001':
      return new NotFoundError('published_data.version_not_found');
    case 'VP002':
      return new ConflictError('published_data.not_in_that_state');
    case 'VP003':
      return new ForbiddenError('published_data.second_person_needed');
    case 'VP004':
      return new ConflictError('published_data.another_took_force');
    case 'VP005':
      return new UnprocessableEntityError('published_data.person_needed');
    case 'VP007':
      return new UnprocessableEntityError('published_data.confirmation_out_of_reach');
    case '23505':
      return constraint === 'UQ_published_data_versions_open' ? new ConflictError('published_data.already_waiting') : null;
    default:
      return null;
  }
}
