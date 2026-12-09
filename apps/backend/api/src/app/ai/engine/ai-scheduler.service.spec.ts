import { MONTHLY_REPORTS_CRON } from './ai-scheduler.service';
import { previousMonth } from '../reports/manager-report.builder';
import { endOfLastEndedMonth, toIsoMonth } from '../../common/dates';
import { fiscalDate } from '../../shared/fiscal-clock';

/**
 * The manager's monthly report is about the month that ended. It fired at 06:41 UTC on the 1st,
 * while that month was still running for every company west of UTC−6:41.
 */
describe('the monthly reports job', () => {
  const [minute, hour, dayOfMonth, month, dayOfWeek] = MONTHLY_REPORTS_CRON.split(' ');

  it('fires on the 1st, once the month has ended in every calendar', () => {
    expect([dayOfMonth, month, dayOfWeek]).toEqual(['1', '*', '*']);
    // Noon UTC is midnight at UTC−12, the westernmost calendar there is.
    expect(Number(hour) * 60 + Number(minute)).toBeGreaterThanOrEqual(12 * 60);
  });

  it('at that hour, the month that ended in UTC is the month that ended in each company’s calendar', () => {
    for (const firstOf of [Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 1), Date.UTC(2028, 2, 1)]) {
      const firing = new Date(firstOf + (Number(hour) * 60 + Number(minute)) * 60_000);
      for (const zone of ['Etc/GMT+12', 'Pacific/Honolulu', 'America/Tijuana', 'America/Santo_Domingo', 'Europe/Madrid', 'Pacific/Kiritimati']) {
        expect({ zone, month: toIsoMonth(endOfLastEndedMonth(fiscalDate(zone, firing))) }).toEqual({ zone, month: previousMonth(firing) });
      }
    }
  });

  it('the hour it used to fire at gave some companies a month not yet over', () => {
    const before = new Date(Date.UTC(2026, 11, 1, 6, 41));
    expect(previousMonth(before)).toBe('2026-11');
    // In Tijuana it was 22:41 on the 30th of November: November was still running.
    expect(toIsoMonth(endOfLastEndedMonth(fiscalDate('America/Tijuana', before)))).toBe('2026-10');
  });
});
