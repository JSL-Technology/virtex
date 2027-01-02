import { EntityManager } from 'typeorm';
import { TenantUnitOfWork } from '../tenancy/tenant-unit-of-work';
import { NumberSeries } from './entities/number-series.entity';
import { NumberSeriesService } from './number-series.service';
import { organizationClockForTests } from '../../common/database/testing/organization-clock';

/**
 * The real numbering service over a test database — for the integration suites that build their
 * services by hand. Not a fake: these suites number real documents in a real transaction, and a
 * stub would hide exactly the gaps and duplicates they exist to catch.
 */
export function numberSeriesFor(source: TenantUnitOfWork | EntityManager): NumberSeriesService {
  return new NumberSeriesService(source.getRepository(NumberSeries), organizationClockForTests());
}
