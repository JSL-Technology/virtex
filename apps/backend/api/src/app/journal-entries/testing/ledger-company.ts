import { DataSource } from 'typeorm';
import { ensureFiscalYearWithPeriods } from '../../accounting/provisioning/fiscal-calendar';
import { auditTrailFor } from '../../audit/contracts/audit-trail.testing';
import { defaultFxTreatment } from '../../contracts/accounting/fx-treatment.contract';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import { AccountCategory, AccountNature, AccountType } from '../../chart-of-accounts/enums/account-enums';
import { createTestOrganization, createTestParties, newId } from '../../common/database/testing/integration-db';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { SYSTEM_JOURNALS } from '../../contracts/ledger-posting/system-journals';
import type { CreateJournalEntryDto } from '../dto/create-journal-entry.dto';

const ACCOUNTS = {
  cash: ['1101', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.CASH],
  receivable: ['1201', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.ACCOUNTS_RECEIVABLE],
  inventory: ['1301', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.INVENTORY],
  prepaid: ['1401', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, null],
  payable: ['2101', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, AccountRole.ACCOUNTS_PAYABLE],
  accrued: ['2201', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, null],
  loan: ['2501', AccountType.LIABILITY, AccountCategory.NON_CURRENT_LIABILITY, AccountNature.CREDIT, null],
  capital: ['3101', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT, null],
  retained: ['3201', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT, AccountRole.RETAINED_EARNINGS],
  revenue: ['4101', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT, AccountRole.SALES_REVENUE],
  expense: ['5101', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT, null],
  forex: ['5901', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT, AccountRole.FOREX_GAIN_LOSS],
} as const;

export type LedgerAccountKey = keyof typeof ACCOUNTS;

/** A line as these suites write it: the account by its name, one side, and whom it concerns. */
export interface TestLine {
  account: LedgerAccountKey;
  debit?: number;
  credit?: number;
  customerId?: string;
  supplierId?: string;
  dimensions?: Record<string, string>;
}

export interface LedgerCompany {
  organizationId: string;
  ledgerId: string;
  /** Its journals, by their name in `SYSTEM_JOURNALS`. */
  journal: Record<keyof typeof SYSTEM_JOURNALS, string>;
  account: Record<LedgerAccountKey, string>;
  customerId: string;
  supplierId: string;
  /** The last year that has ended whole: all of it is open, and none of it is in the future. */
  year: number;
  audit: ReturnType<typeof auditTrailFor>;
  /** An entry in the general journal; `date` is `MM-DD` of {@link year}, or a whole date. */
  entry(date: string, lines: TestLine[], more?: Partial<CreateJournalEntryDto>): CreateJournalEntryDto;
}

/**
 * A company with its books ready to post: ledger, journals, a chart small enough to read, a customer,
 * a supplier, and two fiscal years open — the last whole one and the one in progress.
 *
 * Every suite that posts used to build this by hand, some two hundred lines each, and each copy
 * drifted from what signup really creates.
 */
export async function createLedgerCompany(dataSource: DataSource, label: string, options: { currency?: string } = {}): Promise<LedgerCompany> {
  const organizationId = await createTestOrganization(dataSource, label);
  const currency = options.currency ?? 'DOP';
  const ledgerId = await newId(dataSource);
  await dataSource.query(
    `INSERT INTO "ledgers" ("id", "organization_id", "name", "currency", "is_default") VALUES ($1, $2, 'Principal', $3, true)`,
    [ledgerId, organizationId, currency],
  );
  const journal = {} as LedgerCompany['journal'];
  for (const [name, definition] of Object.entries(SYSTEM_JOURNALS) as [keyof typeof SYSTEM_JOURNALS, (typeof SYSTEM_JOURNALS)[keyof typeof SYSTEM_JOURNALS]][]) {
    journal[name] = await newId(dataSource);
    await dataSource.query(
      `INSERT INTO "journals" ("id", "organization_id", "code", "name", "type", "accepts_manual_entries") VALUES ($1, $2, $3, $3, $4, $5)`,
      [journal[name], organizationId, definition.code, definition.type, definition.manual],
    );
  }
  const account = {} as LedgerCompany['account'];
  for (const [key, [code, type, category, nature, systemRole]] of Object.entries(ACCOUNTS) as [LedgerAccountKey, (typeof ACCOUNTS)[LedgerAccountKey]][]) {
    const repository = dataSource.getRepository(Account);
    const saved = await repository.save(
      repository.create({
        organizationId,
        code,
        name: { es: code },
        type,
        category,
        nature,
        systemRole,
        isPostable: true,
        isActive: true,
        fxTreatment: defaultFxTreatment(type, systemRole),
      }),
    );
    account[key] = saved.id;
  }
  await dataSource.query(
    `INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_retained_earnings_account_id", "default_forex_gain_loss_account_id")
     VALUES ($1, $2, $3, $4)`,
    [organizationId, currency, account.retained, account.forex],
  );
  const year = new Date().getUTCFullYear() - 1;
  await ensureFiscalYearWithPeriods(dataSource.manager, organizationId, `${year}-01-01`, 12);
  await ensureFiscalYearWithPeriods(dataSource.manager, organizationId, `${year + 1}-01-01`, 12);

  return {
    organizationId,
    ledgerId,
    journal,
    account,
    ...(await createTestParties(dataSource, organizationId)),
    year,
    audit: auditTrailFor(dataSource),
    entry: (date, lines, more = {}) =>
      ({
        date: date.length === 5 ? `${year}-${date}` : date,
        description: 'Asiento de prueba',
        journalId: journal.general,
        lines: lines.map(({ account: key, debit = 0, credit = 0, ...rest }) => ({ accountId: account[key], debit, credit, ...rest })),
        ...more,
      }) as CreateJournalEntryDto,
  };
}
