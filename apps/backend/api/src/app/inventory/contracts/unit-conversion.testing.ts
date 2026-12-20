import { DataSource } from 'typeorm';
import { UnitConversionPort } from './unit-conversion.contract';
import { UnitConversionService } from '../unit-conversion.service';

/**
 * The real unit conversions over a test database, for another module's integration tests.
 *
 * A purchase, a bill or a quote spec needs the conversions that will run in production — a fake
 * that answered «factor 1» would hide exactly the defects INV-14 is about — but the service is
 * inventory's own. This is the sanctioned way to get it: through inventory's public surface, typed
 * as the port the other modules depend on, not by importing its internals.
 */
export function unitConversionsFor(dataSource: DataSource): UnitConversionPort {
  return new UnitConversionService(dataSource);
}
