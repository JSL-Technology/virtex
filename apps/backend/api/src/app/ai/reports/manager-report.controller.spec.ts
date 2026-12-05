import { ManagerReportController } from './manager-report.controller';
import { ReportsService } from './reports.service';
import { AuthenticatedUser } from '../../security/principal';

/**
 * A person asks for the manager's report of a month. The month has to be over in the company's
 * own calendar: it was read in UTC, and for the last four hours of a month in Santo Domingo the
 * report of that month, still running there, was accepted.
 */
describe('ManagerReportController.request — the month asked for has ended', () => {
  const user = { id: 'user-1', organizationId: 'org-1' } as unknown as AuthenticatedUser;
  const reports = {
    // As `ReportsService.lastEndedMonth` answers at 23:00 of the 30th of November in Santo Domingo,
    // when it is already December in UTC.
    lastEndedMonth: jest.fn<Promise<string>, [organizationId: string]>(async () => '2026-10'),
    request: jest.fn(async () => ({ id: 'report-1' })),
  };
  const controller = new ManagerReportController(reports as unknown as ReportsService);

  beforeEach(() => jest.clearAllMocks());

  it('is about the last month ended in the company’s calendar when the person names none', async () => {
    await controller.request(user, {});

    expect(reports.lastEndedMonth).toHaveBeenCalledWith('org-1');
    expect(reports.request).toHaveBeenCalledWith('org-1', 'user-1', 'MANAGER_MONTHLY', expect.objectContaining({ period: '2026-10' }));
  });

  it('writes any month that has ended there', async () => {
    await controller.request(user, { period: '2026-03' });

    expect(reports.request).toHaveBeenCalledWith('org-1', 'user-1', 'MANAGER_MONTHLY', expect.objectContaining({ period: '2026-03' }));
  });

  it('refuses a month still running in the company’s calendar, over as it may be in UTC', async () => {
    await expect(controller.request(user, { period: '2026-11' })).rejects.toMatchObject({
      messageKey: 'ai.reports.period_not_closed',
    });
    expect(reports.request).not.toHaveBeenCalled();
  });
});
