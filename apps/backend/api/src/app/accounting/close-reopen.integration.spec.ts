import { DataSource } from 'typeorm';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { ledgerServiceFor } from '../journal-entries/journal-entries.testing';
import { createLedgerCompany, type LedgerAccountKey, type LedgerCompany } from '../journal-entries/testing/ledger-company';
import { AccountingPeriod } from './entities/accounting-period.entity';
import { AccountPeriodLock } from './entities/account-period-lock.entity';
import { PeriodClosingService } from './period-closing.service';
import { ResultTransferService } from './result-transfer.service';
import { YearEndCloseService } from './year-end-close.service';

const ACTOR = '11111111-1111-4111-8111-111111111111';

/**
 * Closing a year, reopening it to correct something and closing it again must leave what a single close
 * would have (audit 2026-12-21, C-42).
 *
 * The transfer read the year's result leaving out every closing entry, and with them the reversal of
 * the first close: the second one moved the whole result again, and 20,000 of profit became 40,000 of
 * retained earnings.
 */
describeWithDb('close, reopen and close again', () => {
  let ds: DataSource;
  let company: LedgerCompany;
  let entries: JournalEntriesService;
  let balances: AccountBalancesService;
  let periods: PeriodClosingService;
  let years: YearEndCloseService;
  let fiscalYearId: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    company = await createLedgerCompany(ds, 'reapertura');
    entries = ledgerServiceFor(ds, { audit: company.audit });
    balances = new AccountBalancesService(ds);
    const transfer = new ResultTransferService(entries, balances);
    periods = new PeriodClosingService(ds.getRepository(AccountingPeriod), ds.getRepository(AccountPeriodLock), transfer, balances, ds, company.audit, {
      runPreClosingTasks: async () => undefined,
    } as never);
    years = new YearEndCloseService(ds, company.audit, transfer);
    [{ id: fiscalYearId }] = await ds.query(`SELECT id FROM fiscal_years WHERE organization_id = $1 AND start_date = $2`, [
      company.organizationId,
      `${company.year}-01-01`,
    ]);
  });
  afterAll(() => dropTestOrganization(ds, company?.organizationId));

  const post = (date: string, debit: LedgerAccountKey, credit: LedgerAccountKey, amount: number) =>
    entries.create(company.entry(date, [{ account: debit, debit: amount }, { account: credit, credit: amount }]), company.organizationId, { actorUserId: ACTOR });
  const balance = (key: LedgerAccountKey, asOf = `${company.year}-12-31`) =>
    balances.balanceOf(company.account[key], { organizationId: company.organizationId, ledgerId: company.ledgerId, asOf });
  const closeMonths = async () => {
    const open = await ds.query(
      `SELECT id FROM accounting_periods WHERE organization_id = $1 AND end_date <= $2 AND status = 'OPEN' ORDER BY start_date`,
      [company.organizationId, `${company.year}-12-31`],
    );
    for (const { id } of open) await periods.closePeriod(id, company.organizationId, ACTOR);
  };
  const closeYear = () => years.closeFiscalYear({ fiscalYearId } as never, company.organizationId, ACTOR);
  const reopenYear = () => years.reopenFiscalYear({ fiscalYearId, reason: 'Faltaba un gasto' }, company.organizationId, ACTOR);

  it('gives the same result as closing once, with the correction in it', async () => {
    await post('03-10', 'cash', 'revenue', 50_000);
    await post('04-10', 'expense', 'cash', 30_000);
    await closeMonths();
    await closeYear();
    expect(await balance('retained')).toBe(-20_000);

    await reopenYear();
    expect(await balance('retained')).toBe(0);
    expect(await balance('revenue')).toBe(-50_000);

    await closeMonths();
    await closeYear();
    expect(await balance('retained')).toBe(-20_000);
    expect([await balance('revenue'), await balance('expense')]).toEqual([0, 0]);

    // What reopening is for: something was missing. The second close carries it, once.
    await reopenYear();
    const [december] = await ds.query(`SELECT id FROM accounting_periods WHERE organization_id = $1 AND start_date = $2`, [company.organizationId, `${company.year}-12-01`]);
    await periods.reopenPeriod({ periodId: december.id, reason: 'Faltaba un gasto' }, company.organizationId, ACTOR);
    await post('12-20', 'expense', 'accrued', 5_000);
    await closeMonths();
    await closeYear();
    expect(await balance('retained')).toBe(-15_000);
    expect([await balance('revenue'), await balance('expense')]).toEqual([0, 0]);

    // The next year opens with nothing of this one in its income statement.
    expect(await balance('revenue', `${company.year + 1}-01-01`)).toBe(0);
  });

  it('each transfer names the year it closes, and each reversal the same', async () => {
    const rows = await ds.query(
      `SELECT "entryType" AS type, source_type, source_id, reverses_entry_id IS NOT NULL AS reversal FROM journal_entries
        WHERE organization_id = $1 AND "entryType" = 'CLOSING_ENTRY' ORDER BY posted_at`,
      [company.organizationId],
    );
    expect(rows.map((row: { reversal: boolean }) => row.reversal)).toEqual([false, true, false, true, false]);
    expect(new Set(rows.map((row: { source_type: string; source_id: string }) => `${row.source_type}:${row.source_id}`))).toEqual(new Set([`FISCAL_YEAR:${fiscalYearId}`]));
  });
});
