import { zonedDate } from '@virtex/shared/formats';
import { browserTimeZone, setTenantTimeZone, tenantToday } from './tenant-today';

describe('tenantToday', () => {
  const evening = new Date('2026-10-29T00:30:00Z'); // 20:30 on 28 Oct in Santo Domingo (UTC−4)

  afterEach(() => setTenantTimeZone(null));

  it('follows the zone of the company once it is known', () => {
    setTenantTimeZone('America/Santo_Domingo');
    expect(tenantToday(evening)).toBe('2026-10-28');
  });

  it('reads the browser clock before that, and when the zone of the company is not one', () => {
    expect(tenantToday(evening)).toBe(zonedDate(browserTimeZone(), evening));
    setTenantTimeZone('Not/AZone');
    expect(tenantToday(evening)).toBe(zonedDate(browserTimeZone(), evening));
  });
});
