import { DataSource, EntityManager } from 'typeorm';
import { organizationClockForTests } from '../common/database/testing/organization-clock';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { AuditTrailService } from './audit.service';
import { AuditLog } from './entities/audit-log.entity';

/**
 * The real audit trail over a test database, for the suites that build their services by hand. Not
 * a fake: these suites read the rows a change wrote in its own transaction, and read the trail by
 * the company's days.
 */
export function auditTrailFor(
  source: TenantUnitOfWork | EntityManager | DataSource,
): AuditTrailService {
  return new AuditTrailService(
    source.getRepository(AuditLog),
    organizationClockForTests(),
  );
}
