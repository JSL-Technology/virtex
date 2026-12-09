import { DataSource, EntityManager } from 'typeorm';
import { NumberSeries } from './entities/number-series.entity';
import { NumberSeriesService } from './number-series.service';
import { OrganizationCalendarClock } from '../../organizations/organization-clock';

/**
 * The real numbering service over a test database — for the integration suites that build their
 * services by hand. Not a fake: these suites number real documents in a real transaction, and a
 * stub would hide exactly the gaps and duplicates they exist to catch.
 */
export function numberSeriesFor(source: DataSource | EntityManager): NumberSeriesService {
  return new NumberSeriesService(source.getRepository(NumberSeries), new OrganizationCalendarClock());
}
