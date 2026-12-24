import { DataSource } from 'typeorm';
import { AccountBalancesService } from '../../chart-of-accounts/account-balances.service';
import { describeWithDb, dropTestOrganization, newId, openTestDataSource } from '../../common/database/testing/integration-db';
import { testExchangeRateResolver } from '../../currencies/exchange-rate-resolver.testing';
import { Journal } from '../../journal-entries/entities/journal.entity';
import { JournalEntriesService } from '../../journal-entries/journal-entries.service';
import { ledgerServiceFor, testPosting } from '../../journal-entries/journal-entries.testing';
import { JournalLookupService } from '../../journal-entries/services/journal-lookup.service';
import { createLedgerCompany, type LedgerCompany } from '../../journal-entries/testing/ledger-company';
import { CurrencyRevaluationService } from './currency-revaluation.service';
import { orgSettingsFor } from '../../organizations/contracts/org-settings.testing';

const ACTOR = '11111111-1111-4111-8111-111111111111';
/** Of this suite's own: the table of rates is shared by every company. A digit is never an ISO code. */
const FOREIGN = 'V1R';

/**
 * The receivables of the ledger are the sum of what each customer owes, in pesos too (audit
 * 2026-12-21, C-08): a revaluation booked as one lump on 1201 left nobody owing the difference, and
 * the ageing could never agree with the balance sheet again.
 */
describeWithDb('a revaluation restates what each customer and supplier owes', () => {
  let ds: DataSource;
  let company: LedgerCompany;
  let entries: JournalEntriesService;
  let revaluation: CurrencyRevaluationService;
  let secondCustomer: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    company = await createLedgerCompany(ds, 'revaluación');
    entries = ledgerServiceFor(ds, { audit: company.audit });
    revaluation = new CurrencyRevaluationService(
      entries,
      new AccountBalancesService(ds),
      testExchangeRateResolver(ds),
      ds,
      orgSettingsFor(ds),
      new JournalLookupService(ds.getRepository(Journal)),
    );
    secondCustomer = await newId(ds);
    await ds.query(`INSERT INTO customers (id, organization_id) VALUES ($1, $2)`, [secondCustomer, company.organizationId]);
    for (const [day, rate] of [['03-31', 60], ['04-30', 60]] as const) {
      await ds.query(`INSERT INTO exchange_rate ("fromCurrency", "toCurrency", rate, date) VALUES ($1, 'DOP', $2, $3)`, [FOREIGN, rate, `${company.year}-${day}`]);
    }
  });
  afterAll(async () => {
    await ds?.query(`DELETE FROM exchange_rate WHERE "fromCurrency" = $1`, [FOREIGN]);
    await dropTestOrganization(ds, company?.organizationId);
  });

  /** A sale of `foreign` at `rate`, on credit to `customerId`. */
  const sell = (date: string, customerId: string, foreign: number, rate: number) =>
    ds.transaction((manager) =>
      entries.createWithManager(
        manager,
        {
          ...company.entry(date, []),
          lines: [
            { accountId: company.account.receivable, customerId, debit: foreign * rate, credit: 0, currencyCode: FOREIGN, foreignCurrencyDebit: foreign, foreignCurrencyCredit: 0, exchangeRate: rate },
            { accountId: company.account.revenue, debit: 0, credit: foreign * rate },
          ],
        } as never,
        company.organizationId,
        testPosting(ACTOR),
      ),
    );
  const owedBy = async (asOf: string) =>
    Object.fromEntries(
      (
        await ds.query(
          `SELECT l.customer_id, sum(l.debit - l.credit)::float AS owed FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
            WHERE e.organization_id = $1 AND l.account_id = $2 AND e.date <= $3 GROUP BY l.customer_id`,
          [company.organizationId, company.account.receivable, asOf],
        )
      ).map((row: { customer_id: string; owed: number }) => [row.customer_id, row.owed]),
    );
  const forex = async () =>
    (await ds.query(`SELECT coalesce(sum(debit - credit), 0)::float AS balance FROM journal_entry_lines WHERE account_id = $1`, [company.account.forex]))[0].balance;

  it('books on each customer the part that is theirs', async () => {
    await sell('03-05', company.customerId, 100, 58);
    await sell('03-06', secondCustomer, 50, 59);

    expect(await revaluation.run(`${company.year}-03-31`, company.organizationId)).toMatchObject([{ positions: 2, adjusted: 2 }]);
    expect(await owedBy(`${company.year}-03-31`)).toEqual({ [company.customerId]: 6_000, [secondCustomer]: 3_000 });
    expect(await forex()).toBe(-250);
    expect(await revaluation.run(`${company.year}-03-31`, company.organizationId)).toMatchObject([{ positions: 2, adjusted: 0 }]);
  });

  it('two that offset each other to the cent are booked, with no line for a difference there is not', async () => {
    await sell('04-05', company.customerId, 100, 59);
    await sell('04-06', secondCustomer, 100, 61);
    expect(await revaluation.run(`${company.year}-04-30`, company.organizationId)).toMatchObject([{ positions: 2, adjusted: 2 }]);
    expect(await owedBy(`${company.year}-04-30`)).toEqual({ [company.customerId]: 12_000, [secondCustomer]: 9_000 });
    expect(await forex()).toBe(-250);
  });
});
