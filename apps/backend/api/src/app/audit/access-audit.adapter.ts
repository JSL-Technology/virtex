import { Injectable, Logger } from '@nestjs/common';
import type { AuditedRecord } from '@virtex/shared/types';
import type { EntityManager } from 'typeorm';
import { AccessAuditPort, ChangeAuditPort, RecordedAccess, TransactionalChange } from '../contracts/audit/access-audit.contract';
import { AuditTrailService } from './audit.service';
import { ActionType } from './entities/audit-log.entity';

/** `AccessAuditPort`: one row per access, the same whichever way it came in. */
@Injectable()
export class AccessAuditAdapter extends AccessAuditPort {
  private readonly logger = new Logger(AccessAuditAdapter.name);

  constructor(private readonly audit: AuditTrailService) {
    super();
  }

  async recordAccess(access: RecordedAccess): Promise<void> {
    await this.audit
      .record(
        // A report the scheduler generated reads as no one in particular, not as an empty id.
        access.userId || null,
        access.entity,
        // An access has no single row behind it: what identifies it is the query. The entity's own
        // name is the id, and the parameters that scoped it are the payload.
        access.entity,
        access.action === 'EXPORT' ? ActionType.EXPORT : ActionType.READ,
        { action: access.action.toLowerCase(), endpoint: access.via, ...(access.identifiers ?? {}) },
        undefined,
        access.ipAddress,
        access.organizationId,
      )
      .catch((error: Error) => this.logger.error(`No se pudo registrar el acceso a ${access.entity}: ${error.message}`));
  }

  recordRead(access: { userId: string; organizationId: string; entity: AuditedRecord; via: string; identifiers?: Record<string, unknown> }): void {
    void this.recordAccess({ ...access, action: 'READ' });
  }
}

/** `ChangeAuditPort`: a settings change, with its before and after, in the same trail. */
@Injectable()
export class ChangeAuditAdapter extends ChangeAuditPort {
  constructor(private readonly audit: AuditTrailService) {
    super();
  }

  recordChange(change: { userId: string | null; organizationId: string; entity: AuditedRecord; entityId: string; before: object | null; after: object }): Promise<void> {
    return this.audit.record(
      change.userId,
      change.entity,
      change.entityId,
      change.before ? ActionType.UPDATE : ActionType.CREATE,
      change.after,
      change.before ?? undefined,
      undefined,
      change.organizationId,
    );
  }

  actorsOf(organizationId: string, entityId: string): Promise<string[]> {
    return this.audit.actorsOf(organizationId, entityId);
  }

  recordChangesWithin(manager: EntityManager, changes: readonly TransactionalChange[]): Promise<void> {
    return this.audit.recordManyWithManager(
      manager,
      changes.map((change) => ({
        userId: change.userId,
        organizationId: change.organizationId,
        entity: change.entity,
        entityId: change.entityId,
        actionType: ActionType[change.action],
        newValue: change.after,
        previousValue: change.before ?? undefined,
        ipAddress: change.ipAddress,
      })),
    );
  }
}
