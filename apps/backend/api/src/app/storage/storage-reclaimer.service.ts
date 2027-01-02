import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { LessThanOrEqual } from 'typeorm';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { StoragePendingDeletion } from './entities/storage-pending-deletion.entity';
import { StorageService } from './storage.service';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** How many deferred deletions one sweep works through. */
const SWEEP_BATCH = 200;
/** The longest a deferred deletion waits between attempts. */
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
/** From this attempt on, every failure is an error a person must look at, not a warning. */
const ALERT_AFTER_ATTEMPTS = 8;

/**
 * Gives back the storage of objects nothing refers to any more — and does not forget one whose
 * deletion fails.
 *
 * Every place that let go of an object used to delete it with its own `.catch`: a log line, or
 * nothing at all, and the object stayed in the bucket forever with nothing left to say it should
 * not be there. (The drivers themselves swallowed the error too, so even the log lines were never
 * written.) A deletion that fails is now recorded, durably, and a sweep retries it with back-off
 * until the store accepts it. The caller's own work is never undone by the store being down: the
 * rows are already correct, and the bytes follow.
 */
@Injectable()
export class StorageReclaimer {
  private readonly logger = new Logger(StorageReclaimer.name);

  constructor(
    private readonly storage: StorageService,
    private readonly db: TenantUnitOfWork,
  ) {}

  /**
   * Delete these objects now, and defer the ones the store refuses. Throws only when a refused one
   * cannot be recorded either — that is a database failure, and the caller must hear about it.
   */
  async release(storageKeys: readonly string[], reason: string): Promise<void> {
    for (const storageKey of new Set(storageKeys)) {
      try {
        await this.storage.delete(storageKey);
      } catch (error) {
        await this.defer(storageKey, reason, error);
      }
    }
  }

  /** Retry what is due. One replica at a time; a key that keeps failing waits longer each time. */
  @Cron('*/15 * * * *')
  @ExclusiveJob()
  async sweep(): Promise<{ deleted: number; failed: number }> {
    const repository = this.db.getRepository(StoragePendingDeletion);
    const due = await repository.find({
      where: { nextAttemptAt: LessThanOrEqual(new Date()) },
      order: { nextAttemptAt: 'ASC' },
      take: SWEEP_BATCH,
    });
    let deleted = 0;
    let failed = 0;
    for (const pending of due) {
      try {
        await this.storage.delete(pending.storageKey);
        await repository.delete({ storageKey: pending.storageKey });
        deleted += 1;
      } catch (error) {
        failed += 1;
        const attempts = pending.attempts + 1;
        await repository.update(
          { storageKey: pending.storageKey },
          { attempts, lastError: messageOf(error), nextAttemptAt: new Date(Date.now() + backoffMs(attempts)) },
        );
        const line = `No se pudo borrar ${pending.storageKey} (${pending.reason}), intento ${attempts}: ${messageOf(error)}`;
        if (attempts >= ALERT_AFTER_ATTEMPTS) this.logger.error(line);
        else this.logger.warn(line);
      }
    }
    return { deleted, failed };
  }

  private async defer(storageKey: string, reason: string, error: unknown): Promise<void> {
    // tenant-scope-guard-allow: `storage_pending_deletions` is platform data — a key, no tenant column.
    await this.db.manager
      .createQueryBuilder()
      .insert()
      .into(StoragePendingDeletion)
      .values({ storageKey, reason, attempts: 1, lastError: messageOf(error), nextAttemptAt: new Date(Date.now() + backoffMs(1)) })
      // Already waiting: one record per object, whoever let go of it.
      .orIgnore()
      .execute();
    this.logger.warn(`Borrado de ${storageKey} (${reason}) aplazado: ${messageOf(error)}`);
  }
}

/** One minute, doubling, at most a day. */
export function backoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.max(0, attempts - 1));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
