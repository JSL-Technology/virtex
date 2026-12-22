import type { DataSource } from 'typeorm';
import type { ChangeAuditPort } from '../../contracts/audit/access-audit.contract';
import { ChangeAuditAdapter } from '../access-audit.adapter';
import { AuditTrailService } from '../audit.service';
import { AuditLog } from '../entities/audit-log.entity';

/**
 * The real audit trail over a test database, for another module's integration tests: what a change
 * leaves recorded is part of what those tests check, and the service and its table are audit's own.
 */
export function auditTrailFor(dataSource: DataSource): AuditTrailService {
  return new AuditTrailService(dataSource.getRepository(AuditLog));
}

/** The same trail behind the port the other modules record their changes through. */
export function changeAuditFor(dataSource: DataSource): ChangeAuditPort {
  return new ChangeAuditAdapter(auditTrailFor(dataSource));
}
