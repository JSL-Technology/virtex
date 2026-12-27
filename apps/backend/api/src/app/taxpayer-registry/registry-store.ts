import { HttpException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import type { RegistryBatch, RegistryReading } from './reading/registry-file';
import type { RegistryRejection } from './entities/taxpayer-registry-version.entity';
import type { TaxpayerRegistryMode } from './entities/taxpayer-registry-settings.entity';

export interface ReceivedRegistryFile {
  countryCode: string;
  sourceCode: string;
  publishedOn: string;
  fileName: string;
  sha256: string;
  bytes: number;
  objectKey: string;
  encoding: string;
  readerVersion: number;
  rulesVersion: number;
  /** Null for a file the platform collected itself. */
  actorUserId: string | null;
}

/** An activity cut by the file that states it, and the market whose known ones make it whole again. */
export interface CutActivities {
  readonly countryCode: string;
  readonly width: number;
}

/** What an operator may change of a registry's behaviour; what is absent stays as it is. */
export interface RegistrySettingsChange {
  mode?: TaxpayerRegistryMode;
  stopSuspendedIssuer?: boolean;
  showIndividualNames?: boolean;
  maxRemovedBp?: number;
  maxStatusChangedBp?: number;
  maxNameChangedBp?: number;
  maxAddedBp?: number;
  warnAfterDays?: number;
  alertAfterDays?: number;
  individualHistoryDays?: number;
  sourceFileDays?: number;
}

export type SettledAs = 'ACTIVE' | 'QUARANTINED' | 'REJECTED';

/** Comparing and activating a whole registry, far more than any request may take. */
const SETTLE_TIMEOUT_MS = 10 * 60_000;

/**
 * Every write of the taxpayer registry.
 *
 * The application's role cannot write those tables: it calls the functions that do, which hold the
 * rules (migration `TaxpayerRegistry`). This is the only place that names them, and the only one
 * that turns what they refuse into a message (`refusalOf`).
 */
@Injectable()
export class RegistryStore {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  configure(manager: EntityManager, countryCode: string, actorUserId: string, change: RegistrySettingsChange): Promise<void> {
    return this.call(manager, 'taxpayer_registry_configure($1, $2, $3::jsonb)', [countryCode, actorUserId, JSON.stringify(change)]);
  }

  receive(manager: EntityManager, file: ReceivedRegistryFile): Promise<number> {
    return this.call(manager, 'taxpayer_registry_receive($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)', [
      file.countryCode, file.sourceCode, file.publishedOn, file.fileName, file.sha256, file.bytes, file.objectKey, file.encoding,
      file.readerVersion, file.rulesVersion, file.actorUserId,
    ]);
  }

  /** Take a version to read it; false when it is no longer to be read. */
  begin(versionId: number, readerVersion: number, rulesVersion: number): Promise<boolean> {
    return this.call(this.dataSource.manager, 'taxpayer_registry_begin($1, $2, $3)', [versionId, readerVersion, rulesVersion]);
  }

  refuse(versionId: number, status: 'REJECTED' | 'FAILED', rejection: RegistryRejection): Promise<void> {
    return this.call(this.dataSource.manager, 'taxpayer_registry_refuse($1, $2, $3::jsonb)', [versionId, status, JSON.stringify(rejection)]);
  }

  release(manager: EntityManager, versionId: number, actorUserId: string, reason: string): Promise<void> {
    return this.call(manager, 'taxpayer_registry_release($1, $2, $3)', [versionId, actorUserId, reason]);
  }

  discard(manager: EntityManager, versionId: number, actorUserId: string, reason: string): Promise<void> {
    return this.call(manager, 'taxpayer_registry_discard($1, $2, $3)', [versionId, actorUserId, reason]);
  }

  restore(manager: EntityManager, versionId: number, actorUserId: string, reason: string): Promise<number> {
    return this.call(manager, 'taxpayer_registry_restore($1, $2, $3)', [versionId, actorUserId, reason]);
  }

  proposeName(manager: EntityManager, countryCode: string, taxId: string, name: string, reason: string, actorUserId: string): Promise<string> {
    return this.call(manager, 'taxpayer_registry_propose_name($1, $2, $3, $4, $5)', [countryCode, taxId, name, reason, actorUserId]);
  }

  decideName(manager: EntityManager, correctionId: string, decision: 'APPROVED' | 'DECLINED' | 'WITHDRAWN', actorUserId: string): Promise<void> {
    return this.call(manager, 'taxpayer_registry_decide_name($1, $2, $3)', [correctionId, decision, actorUserId]);
  }

  purge(countryCode: string): Promise<number> {
    return this.call(this.dataSource.manager, 'taxpayer_registry_purge($1)', [countryCode]);
  }

  forgetFile(versionId: number): Promise<boolean> {
    return this.call(this.dataSource.manager, 'taxpayer_registry_forget_file($1)', [versionId]);
  }

  told(versionId: number): Promise<void> {
    return this.call(this.dataSource.manager, 'taxpayer_registry_told($1)', [versionId]);
  }

  /** Compare what was read with what is in force, and put it in force or hold it: one transaction, all or nothing. */
  async settle(versionId: number, reading: RegistryReading): Promise<SettledAs> {
    // Counted before comparing, and again below once in force: the planner never works on last month's table.
    await this.refreshStatistics();
    const settled = await this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('statement_timeout', $1, true), set_config('work_mem', '64MB', true)`, [String(SETTLE_TIMEOUT_MS)]);
      return this.call<SettledAs>(manager, 'taxpayer_registry_settle($1, $2, $3)', [versionId, reading.rowCount, reading.contentSha256]);
    });
    if (settled === 'ACTIVE') await this.refreshStatistics();
    return settled;
  }

  private refreshStatistics(): Promise<void> {
    return this.call(this.dataSource.manager, 'taxpayer_registry_refresh_statistics()', []);
  }

  /**
   * The rows of a file as they are read: one statement a batch, its columns as arrays.
   *
   * A file that cuts the activities would rename them all: each is made whole with the one the
   * taxpayer already has, or with the only one known that starts that way. One that several start
   * with stays as published.
   */
  async stage(versionId: number, batch: RegistryBatch, cut: CutActivities | null = null): Promise<void> {
    const { rows } = batch;
    await this.dataSource.query(
      `WITH known AS (
         SELECT btrim(left(a.name, $15)) AS cut, min(a.name) AS name
           FROM taxpayer_registry_activities a
          WHERE a.country_code = $14 AND length(a.name) > $15
          GROUP BY 1 HAVING count(*) = 1)
       INSERT INTO taxpayer_registry_staging
         (version_id, line_no, tax_id, kind, check_digit_valid, name_in_doubt, legal_name, source_name, activity, started_on,
          started_raw, status, regime)
       SELECT $1, $2 + (r.n - 1)::integer, r.tax_id, r.kind, r.check_digit_valid, r.name_in_doubt, r.legal_name, r.source_name,
              CASE WHEN $15::integer IS NULL THEN r.activity ELSE coalesce(
                (SELECT a.name FROM taxpayer_registry_entries e JOIN taxpayer_registry_activities a ON a.id = e.activity_id
                  WHERE e.country_code = $14 AND e.tax_id = r.tax_id AND btrim(left(a.name, $15)) = r.activity),
                (SELECT k.name FROM known k WHERE k.cut = r.activity),
                r.activity) END,
              r.started_on, r.started_raw, r.status, r.regime
         FROM unnest($3::varchar[], $4::varchar[], $5::boolean[], $6::boolean[], $7::varchar[], $8::varchar[], $9::varchar[],
                     $10::date[], $11::varchar[], $12::varchar[], $13::varchar[])
              WITH ORDINALITY AS r(tax_id, kind, check_digit_valid, name_in_doubt, legal_name, source_name, activity, started_on,
                                   started_raw, status, regime, n)`,
      [
        versionId,
        batch.firstLine,
        rows.map((row) => row.taxId),
        rows.map((row) => row.kind),
        rows.map((row) => row.checkDigitValid),
        rows.map((row) => row.nameInDoubt),
        rows.map((row) => row.legalName),
        rows.map((row) => row.sourceName),
        rows.map((row) => row.activity),
        rows.map((row) => row.startedOn),
        rows.map((row) => row.startedRaw),
        rows.map((row) => row.status),
        rows.map((row) => row.regime),
        cut?.countryCode ?? null,
        cut?.width ?? null,
      ],
    );
  }

  /** Take away the rows of a version already settled, or about to be read again. */
  async clearStaging(versionId: number): Promise<void> {
    await this.dataSource.query(`DELETE FROM taxpayer_registry_staging WHERE version_id = $1`, [versionId]);
  }

  private async call<T>(manager: EntityManager, call: string, parameters: unknown[]): Promise<T> {
    try {
      const [{ result }] = await manager.query(`SELECT ${call} AS result`, parameters);
      return result as T;
    } catch (error) {
      throw refusalOf(error) ?? error;
    }
  }
}

/** What a function of the registry, or a constraint of its tables, refused — as the caller is told; null for anything else. */
export function refusalOf(error: unknown): HttpException | null {
  const { code, constraint } = ((error as { driverError?: unknown })?.driverError ?? {}) as { code?: string; constraint?: string };
  switch (code) {
    case 'VR001':
      return new NotFoundError('taxpayer_registry.not_found');
    case 'VR002':
      return new ConflictError('taxpayer_registry.not_in_that_state');
    case 'VR003':
      return new ForbiddenError('taxpayer_registry.second_person_needed');
    case 'VR004':
      return new ConflictError('taxpayer_registry.load_under_way');
    case 'VR005':
      return new ConflictError('taxpayer_registry.file_already_received');
    case 'VR006':
      return new UnprocessableEntityError('taxpayer_registry.older_than_in_force');
    case '23505':
      if (constraint === 'UQ_taxpayer_registry_versions_moving') return new ConflictError('taxpayer_registry.load_under_way');
      if (constraint === 'UQ_taxpayer_registry_corrections_open') return new ConflictError('taxpayer_registry.correction_already_open');
      return null;
    case '23514':
      return constraint === 'CHK_taxpayer_registry_corrections_value' ? new UnprocessableEntityError('taxpayer_registry.correction_changes_nothing') : null;
    default:
      return null;
  }
}
