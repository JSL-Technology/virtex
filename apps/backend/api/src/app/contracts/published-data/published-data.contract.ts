import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { PublishedContent, PublishedDatasetHandle } from '../../markets';

/**
 * A dataset whose owner is a module and not a market's package: the owner registers it in
 * `onModuleInit` and `published-data` versions it. Neither imports the other (ADR-0035).
 */
export interface PublishedDataOwner {
  readonly dataset: PublishedDatasetHandle;
  /**
   * The facts as the owner's own tables hold them today, for a dataset that lives there: what the
   * first proposal is compared with.
   */
  readCurrent?(manager: EntityManager): Promise<PublishedContent>;
  /**
   * Writes an approved version where the owner reads it, in the transaction that puts it in force:
   * both happen or neither does.
   */
  project?(manager: EntityManager, versionId: string): Promise<void>;
}

@Injectable()
export class PublishedDataRegistry {
  private readonly owners = new Map<string, PublishedDataOwner>();

  register(owner: PublishedDataOwner): void {
    const { key } = owner.dataset.definition;
    // Idempotent: a module initialised twice in a test harness must not duplicate a dataset.
    if (!this.owners.has(key)) this.owners.set(key, owner);
  }

  all(): PublishedDataOwner[] {
    return [...this.owners.values()];
  }
}
