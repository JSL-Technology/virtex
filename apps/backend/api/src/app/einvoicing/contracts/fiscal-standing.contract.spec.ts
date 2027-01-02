import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { PUBLIC_FISCAL_STATUSES, publicFiscalStatus } from './fiscal-standing.contract';

/**
 * The database announces the changes of standing (`virtex_announce_fiscal_status`), so the words
 * published are written twice: here for what is read, there for what is told (audit 2026-12-18, R-16).
 */
describeWithDb('the published fiscal statuses', () => {
  let db: AppRoleHarness;
  beforeAll(async () => (db = await openAppRoleHarness()));
  afterAll(() => db?.close());

  // The function the application's own triggers call, read as the application: no company in play.
  it('are the same in what the API answers and in what the webhooks say, for every status there is', async () => {
    const internal: Array<{ status: FiscalSubmissionStatus; told: string }> = await db.app.query(
      `SELECT s::text AS status, virtex_public_fiscal_status(s::text) AS told FROM unnest(enum_range(NULL::fiscal_submissions_status_enum)) s`,
    );
    expect(internal.map(({ status }) => status).sort()).toEqual(Object.values(FiscalSubmissionStatus).sort());
    for (const { status, told } of internal) expect({ status, told }).toEqual({ status, told: publicFiscalStatus(status) });
    expect(new Set(internal.map(({ told }) => told))).toEqual(new Set(PUBLIC_FISCAL_STATUSES));
  });
});
