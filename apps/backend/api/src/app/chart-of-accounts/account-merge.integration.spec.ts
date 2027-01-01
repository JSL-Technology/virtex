import { Job } from 'bullmq';
import { AccountJobsProcessor } from './account-jobs.processor';
import { JournalQueryService } from '../journal-entries/services/journal-query.service';
import { LedgerPostingRequest } from '../contracts/ledger-posting/ledger-posting.contract';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';

/**
 * Merging an account never rewrites a posted line (FIN-COA-02).
 *
 * The job repointed `journal_entry_lines.account_id` for every line it found. The immutability
 * triggers refuse that for a posted entry, so the merge of any account with a single posted
 * movement failed — after the API had answered 200 and told the person it had started. What a
 * merge does now: drafts are repointed, posted lines stay where they are for ever, and the posted
 * BALANCE moves with a dated reclassification entry.
 *
 * Against the migrated schema with the triggers live, because the triggers are what made the old
 * code impossible and a mocked repository would have let it pass.
 */
describeWithDb('merging an account leaves posted history alone', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let sourceId: string;
  let destinationId: string;
  let postedLineId: string;
  let draftLineId: string;
  let postedEntryId: string;
  let posted: Array<{ request: LedgerPostingRequest; idempotencyKey?: string; tagsFromLedger?: boolean }>;
  let processor: AccountJobsProcessor;

  const MERGED_BY = '7d0c2a8e-4b1f-4c3a-9e57-1f2b3c4d5e6f';
  const job = (over: Record<string, unknown> = {}) =>
    ({
      id: 'job-merge-1',
      name: 'merge-accounts',
      // A person's id is a uuid: the merge's audit row stores it, and PostgreSQL refuses anything else.
      data: { dto: { sourceAccountId: sourceId, destinationAccountId: destinationId, reason: 'duplicada' }, organizationId, userId: MERGED_BY },
      updateProgress: jest.fn(async () => undefined),
      ...over,
    }) as unknown as Job;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'account-merge');
    const one = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params))[0].id as string;

    const account = (code: string, name: string) =>
      one(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, "isPostable", version, effective_from)
         VALUES ($1, $2, $3::jsonb, 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT', true, 1, '2000-01-01') RETURNING id`,
        [organizationId, code, JSON.stringify({ es: name })],
      );
    sourceId = await account('6200', 'Gastos varios');
    destinationId = await account('6000', 'Gastos generales');

    const ledgerId = await one(
      `INSERT INTO ledgers (organization_id, name, currency, is_default) VALUES ($1, 'Principal', 'DOP', true) RETURNING id`,
      [organizationId],
    );
    const journalId = await one(
      `INSERT INTO journals (organization_id, code, name, type) VALUES ($1, 'GENERAL', 'Diario general', 'GENERAL') RETURNING id`,
      [organizationId],
    );
    // An entry, its two lines and their valuations go in one transaction: the schema defers both
    // the "every line is valued in a ledger" and the "the entry balances" checks to commit.
    const entryWithLines = (status: string, description: string, amount: number, tags: Record<string, string> | null = null) =>
      db.admin.transaction(async (manager) => {
        const [entry] = await manager.query(
          `INSERT INTO journal_entries (organization_id, ledger_id, journal_id, date, description, status)
           VALUES ($1, $2, $3, $6, $4, $5) RETURNING id`,
          [organizationId, ledgerId, journalId, description, status, await organizationToday(manager, organizationId)],
        );
        const line = async (accountId: string, debit: number, credit: number, dimensions: Record<string, string> | null = null) => {
          const [row] = await manager.query(
            `INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit, dimensions) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
            [entry.id, accountId, debit, credit, dimensions ? JSON.stringify(dimensions) : null],
          );
          await manager.query(
            `INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) VALUES ($1, $2, $3, $4)`,
            [row.id, ledgerId, debit, credit],
          );
          return row.id as string;
        };
        return { entryId: entry.id as string, sourceLineId: await line(sourceId, amount, 0, tags), destinationLineId: await line(destinationId, 0, amount) };
      });

    // Posted under two cost centres: 700 on A and 300 on B. A merge that moved 1 000 as one
    // untagged lump would leave both centres with their balances on the retired account.
    const postedEntry = await entryWithLines('Posted', 'QA asiento contabilizado', 700, { 'Centro de costo': 'A' });
    postedEntryId = postedEntry.entryId;
    postedLineId = postedEntry.sourceLineId;
    await entryWithLines('Posted', 'QA asiento contabilizado, otro centro', 300, { 'Centro de costo': 'B' });
    draftLineId = (await entryWithLines('Draft', 'QA asiento borrador', 50)).sourceLineId;

    posted = [];
    const ledger = {
      describeAll: async (_m: unknown, _o: string, words: Record<string, { key: string }>) =>
        Object.fromEntries(Object.entries(words).map(([name, word]) => [name, word.key])),
      post: async (
        _m: unknown,
        _o: string,
        request: LedgerPostingRequest,
        context: { idempotencyKey?: string; tagsFromLedger?: boolean },
      ) => {
        posted.push({ request, idempotencyKey: context.idempotencyKey, tagsFromLedger: context.tagsFromLedger });
        return { id: 'reclass-1' };
      },
    };
    processor = new AccountJobsProcessor(
      db.uow,
      { sendToUser: jest.fn(async () => undefined) } as never,
      // The real trail: the merge's row is part of what this suite proves (in the company's trail,
      // in the merge's transaction).
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      new JournalQueryService(db.uow),
      ledger as never,
    );
  });

  afterAll(async () => {
    await dropTestOrganization(db.admin, organizationId);
  });

  afterAll(() => db?.close());

  it('the posted line keeps its account, and the draft one moves', () =>
    db.asTenant(organizationId, async () => {
      await expect(processor.process(job())).resolves.toMatchObject({ messageKey: 'chart_of_accounts.merge_completed' });

      const [stayed] = await db.admin.query(`SELECT account_id FROM journal_entry_lines WHERE id = $1`, [postedLineId]);
      expect(stayed.account_id).toBe(sourceId);

      const [moved] = await db.admin.query(`SELECT account_id FROM journal_entry_lines WHERE id = $1`, [draftLineId]);
      expect(moved.account_id).toBe(destinationId);
    }));

  it('the posted balance is reclassified instead, centre by centre, carrying each balance\'s own tags', () => {
    expect(posted).toHaveLength(1);
    const { request, idempotencyKey, tagsFromLedger } = posted[0];
    expect(request.journalCode).toBe('GENERAL');

    // One pair of lines per dimension combination, each with the tags of the balance it moves:
    // the source is squared off BY CENTRE (a net debit is cleared with a credit), and the
    // destination receives each centre's share attributed to it. The drafts are not in the ledger
    // and are not part of the balance.
    const byAmount = [...request.lines].sort((a, b) => a.debit + a.credit - (b.debit + b.credit) || a.debit - b.debit);
    expect(byAmount).toEqual([
      { accountId: sourceId, debit: 0, credit: 300, dimensions: { 'Centro de costo': 'B' } },
      { accountId: destinationId, debit: 300, credit: 0, dimensions: { 'Centro de costo': 'B' } },
      { accountId: sourceId, debit: 0, credit: 700, dimensions: { 'Centro de costo': 'A' } },
      { accountId: destinationId, debit: 700, credit: 0, dimensions: { 'Centro de costo': 'A' } },
    ]);
    // The tags came out of the ledger: they travel as they are, so a value retired since, or a
    // mandatory rule on either account, cannot refuse the reclassification.
    expect(tagsFromLedger).toBe(true);
    // Three queue attempts, one entry.
    expect(idempotencyKey).toBe('account-merge:job-merge-1');
  });

  it('the source is closed and blocked, not deleted: its history is still addressable', () =>
    db.asTenant(organizationId, async () => {
      const [source] = await db.admin.query(
        `SELECT "isActive", is_blocked_for_posting, description FROM accounts WHERE id = $1`,
        [sourceId],
      );
      expect(source.isActive).toBe(false);
      expect(source.is_blocked_for_posting).toBe(true);
      expect(source.description.es).toContain('→ 6000');

      const [{ count }] = await db.admin.query(`SELECT COUNT(*)::int AS count FROM journal_entry_lines WHERE journal_entry_id = $1`, [postedEntryId]);
      expect(count).toBe(2);
    }));

  it("records the merge in the company's own trail", () =>
    db.asTenant(organizationId, async () => {
      // The row used to be written with no company, so the company's trail never showed a merge.
      // Read as the company (the policy of `audit_logs` shows it its own rows and no others).
      const rows = await db.uow.getRepository(AuditLog).find({ where: { entity: 'accounts', entityId: sourceId } });
      const merge = rows.filter((row) => (row.newValue as { status?: string } | null)?.status === 'MERGED');
      expect(merge).toHaveLength(1);
      expect(merge[0]).toMatchObject({ organizationId, userId: MERGED_BY, previousValue: { status: 'ACTIVE' } });
      expect(merge[0].newValue).toMatchObject({ mergedInto: destinationId, reclassificationId: 'reclass-1' });
    }));
});
