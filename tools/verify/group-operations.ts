/**
 * Group operations under the row-level policies, through the API, as production runs them — and
 * run as `virtex_app`, the role production connects as, where the policies apply.
 *
 * A request acts in ONE company. Consolidation and intercompany movements touch others, and no
 * policy lets one company read another's rows: connected as the database owner everything worked,
 * connected as `virtex_app` the parent saw its subsidiaries as empty (finding PLAT-02). And a
 * membership just granted did not work until the identity cache expired (PLAT-03).
 *
 *  - The owner creates a subsidiary (with step-up) and acts in it at once: the new membership is not
 *    held back by the cache (PLAT-03).
 *  - The mapping is written and read with the subsidiary's accounts named from its own books.
 *  - Consolidation reads each member in its own context: the subsidiary's cash is in the group's,
 *    and the statements balance.
 *  - Someone who may consolidate in the parent is refused for a subsidiary they cannot enter, and
 *    for one whose statements they may not read — each named.
 *  - An intercompany movement checks the receiving company in its own context and only for someone
 *    who may transact there; its other half lands in the receiving company's books.
 *
 *     npm run verify:group-operations
 *     DB_USERNAME=virtex_app DB_PASSWORD=… npm run verify:group-operations
 */
import { DataSource } from 'typeorm';
import { bootApplication, QA_OWNER_PASSWORD, qaCompanySession, qaMemberSession } from './support/qa-company-session';
import { runProbe, type ProbeRun } from './support/probe-run';
import { asCompany } from './support/as-company';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

let sequence = 0;
const freshKey = () => ({ 'idempotency-key': `qa-grupo-${Date.now()}-${sequence++}` });

interface Refusal {
  messageKey?: string;
  params?: Record<string, unknown>;
}
interface Line {
  code: string;
  amount: number;
  contributions: Array<{ organizationId: string; amount: number }>;
}
interface Statements {
  entities: Array<{ organizationId: string; role: string; functional: { assets: number } }>;
  balanceSheet: { isBalanced: boolean; totalAssets: number; assets: Line[] };
  warnings: Array<{ code: string }>;
}

async function main(run: ProbeRun): Promise<number> {
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const [{ role }] = await ds.query(`SELECT current_user AS role`);
  console.log(`  conectado como ${role}`);

  const parent = await qaCompanySession(app, run, 'Grupo', 'pro', 'DO');
  check('a group parent on a plan with consolidation is provisioned and its owner signs in', parent.signedIn, parent.organizationId);
  const [{ today }] = await ds.query(`SELECT to_char((now() AT TIME ZONE 'America/Santo_Domingo')::date, 'YYYY-MM-DD') AS today`);

  // ── The subsidiary, created through the API with the step-up it asks for ───────────────────
  const stepUp = await parent.call('POST', '/api/v1/auth/step-up', { scope: 'manage_roles', password: QA_OWNER_PASSWORD });
  const stamp = Date.now() + 4242;
  const created = await parent.call(
    'POST',
    '/api/v1/organizations/subsidiaries',
    { legalName: `QA-FILIAL ${stamp}`, taxId: await run.unusedTaxId('DO'), taxpayerKind: 'company', country: 'DO', ownership: 100 },
    freshKey(),
  );
  const subsidiaryId = created.statusCode === 201 ? run.adopt(created.json<{ subsidiaryOrganizationId: string }>().subsidiaryOrganizationId) : '';
  const inSubsidiary = <T>(sql: string, params: unknown[] = []) => asCompany(app, subsidiaryId, (db) => db.query(sql, params)) as Promise<T[]>;
  const [provisioned] = subsidiaryId
    ? await inSubsidiary<{ accounts: number; journals: number }>(
        `SELECT (SELECT count(*) FROM accounts WHERE organization_id = $1)::int AS accounts,
                (SELECT count(*) FROM journals WHERE organization_id = $1)::int AS journals`,
        [subsidiaryId],
      )
    : [{ accounts: 0, journals: 0 }];
  check(
    'the owner creates a subsidiary through the API, after a step-up, and it is provisioned with its chart and journals',
    stepUp.statusCode === 200 && created.statusCode === 201 && provisioned.accounts > 0 && provisioned.journals > 0,
    `step-up ${stepUp.statusCode}, alta ${created.statusCode} ${created.statusCode !== 201 ? created.body.slice(0, 200) : ''}, ${JSON.stringify(provisioned)}`,
  );
  const asSubsidiary = { 'x-virtex-organization': subsidiaryId };

  // ── PLAT-03: the membership just granted works now, not in fifteen minutes ─────────────────
  const switched = await parent.call('GET', '/api/v1/journal-entries?page=1', undefined, asSubsidiary);
  check(
    'the owner acts in the new subsidiary at once: the membership granted with it is not held back by the identity cache (PLAT-03)',
    switched.statusCode === 200,
    `HTTP ${switched.statusCode} ${switched.statusCode !== 200 ? switched.body.slice(0, 160) : ''}`,
  );

  // ── Each company's opening capital, posted in its own books ────────────────────────────────
  const accountsOf = async (organizationId: string, headers: Record<string, string> = {}) => {
    const read = (sql: string) => asCompany(app, organizationId, (db) => db.query(sql, [organizationId]));
    const [cash] = await read(`SELECT id FROM accounts WHERE organization_id = $1 AND system_role = 'CASH'`);
    const [bank] = await read(`SELECT id FROM accounts WHERE organization_id = $1 AND system_role = 'BANK'`);
    const [capital] = await read(`SELECT id FROM accounts WHERE organization_id = $1 AND code = '3100'`);
    const [receivable] = await read(`SELECT id FROM accounts WHERE organization_id = $1 AND code = '1160'`);
    const [payable] = await read(`SELECT id FROM accounts WHERE organization_id = $1 AND code = '2120'`);
    const [general] = await read(`SELECT id FROM journals WHERE organization_id = $1 AND code = 'GENERAL'`);
    return { cash: cash?.id, bank: bank?.id, capital: capital?.id, receivable: receivable?.id, payable: payable?.id, general: general?.id, headers };
  };
  const ofParent = await accountsOf(parent.organizationId);
  const ofSubsidiary = await accountsOf(subsidiaryId, asSubsidiary);
  const capitalize = (books: typeof ofParent, amount: number) =>
    parent.call(
      'POST',
      '/api/v1/journal-entries',
      {
        date: today,
        description: 'QA aporte de capital',
        journalId: books.general,
        lines: [
          { accountId: books.cash, debit: amount, credit: 0 },
          { accountId: books.capital, debit: 0, credit: amount },
        ],
      },
      { ...books.headers, ...freshKey() },
    );
  const parentCapital = await capitalize(ofParent, 100_000);
  const subsidiaryCapital = await capitalize(ofSubsidiary, 25_000);
  check(
    'each company records its capital in its own books, the subsidiary through the API in its own context',
    parentCapital.statusCode === 201 && subsidiaryCapital.statusCode === 201,
    `HTTP ${parentCapital.statusCode}/${subsidiaryCapital.statusCode} ${subsidiaryCapital.statusCode !== 201 ? subsidiaryCapital.body.slice(0, 200) : ''}`,
  );

  // ── The mapping: the subsidiary's accounts checked and named from its own books ────────────
  const mapped = await parent.call(
    'POST',
    '/api/v1/consolidation/mapping',
    { subsidiaryOrganizationId: subsidiaryId, mappings: [{ subsidiaryAccountId: ofSubsidiary.cash, parentAccountId: ofParent.cash }] },
    freshKey(),
  );
  const mapRead = await parent.call('GET', `/api/v1/consolidation/mapping/${subsidiaryId}`);
  const mapRows = mapRead.statusCode === 200 ? mapRead.json<Array<{ subsidiaryAccount?: { code: string }; parentAccount?: { code: string } }>>() : [];
  check(
    'the mapping is written, and read back with the subsidiary\'s account named from its own books',
    mapped.statusCode === 201 && mapRows.length === 1 && mapRows[0].subsidiaryAccount?.code === '1110' && mapRows[0].parentAccount?.code === '1110',
    `HTTP ${mapped.statusCode}/${mapRead.statusCode} ${mapped.statusCode !== 201 ? mapped.body.slice(0, 200) : JSON.stringify(mapRows)}`,
  );

  // ── Consolidation: each member read in its own context ─────────────────────────────────────
  const consolidated = await parent.call('POST', '/api/v1/consolidation/run', { asOfDate: today }, freshKey());
  const statements = consolidated.statusCode === 201 ? consolidated.json<Statements>() : null;
  const groupCash = statements?.balanceSheet.assets.find((line) => line.code === '1110');
  const fromSubsidiary = groupCash?.contributions.find((part) => part.organizationId === subsidiaryId)?.amount;
  check(
    'consolidation reads the subsidiary from its own books: 125 000 of cash in the group, 25 000 from the subsidiary, balanced',
    consolidated.statusCode === 201 &&
      statements?.entities.find((entity) => entity.role === 'SUBSIDIARY')?.functional.assets === 25_000 &&
      groupCash?.amount === 125_000 &&
      fromSubsidiary === 25_000 &&
      statements.balanceSheet.isBalanced === true,
    `HTTP ${consolidated.statusCode} ${consolidated.statusCode !== 201 ? consolidated.body.slice(0, 240) : JSON.stringify({ groupCash: groupCash?.amount, fromSubsidiary, balanced: statements?.balanceSheet.isBalanced })}`,
  );

  // ── Who may consolidate in the parent is not thereby a member of its subsidiaries ──────────
  // May consolidate and transact in the parent, and has no access to the subsidiary at all.
  const outsider = await qaMemberSession(app, parent, 'GrupoFuera', ['financials:consolidate', 'reports:view_financial', 'intercompany:transact']);
  const outsiderRun = await outsider.call('POST', '/api/v1/consolidation/run', { asOfDate: today }, freshKey());
  const limited = await qaMemberSession(app, parent, 'GrupoLimitado', ['financials:consolidate', 'reports:view_financial'], [
    { organizationId: subsidiaryId, permissions: ['invoices:view'] },
  ]);
  const limitedRun = await limited.call('POST', '/api/v1/consolidation/run', { asOfDate: today }, freshKey());
  const refusedOutside = outsiderRun.json<Refusal>();
  const refusedLimited = limitedRun.json<Refusal>();
  check(
    'someone who may consolidate in the parent is refused for a subsidiary they cannot enter, and for one whose statements they may not read, each named',
    outsider.signedIn &&
      limited.signedIn &&
      outsiderRun.statusCode === 403 &&
      refusedOutside.messageKey === 'auth.group_member_not_accessible' &&
      String(refusedOutside.params?.['member'] ?? '').startsWith('QA-FILIAL') &&
      limitedRun.statusCode === 403 &&
      refusedLimited.messageKey === 'auth.group_member_not_permitted',
    `HTTP ${outsiderRun.statusCode} ${refusedOutside.messageKey} / ${limitedRun.statusCode} ${refusedLimited.messageKey}`,
  );

  // ── An intercompany movement: the receiving company checked in its own context ─────────────
  const parentAccounts = await parent.call('PATCH', '/api/v1/organizations/settings/intercompany', { accounts: { defaultIntercompanyReceivableAccountId: ofParent.receivable } }, freshKey());
  const subsidiaryAccounts = await parent.call(
    'PATCH',
    '/api/v1/organizations/settings/intercompany',
    { accounts: { defaultIntercompanyPayableAccountId: ofSubsidiary.payable } },
    { ...asSubsidiary, ...freshKey() },
  );
  const movement = { toOrganizationId: subsidiaryId, date: today, amount: 5_000, currencyCode: 'DOP', description: 'QA préstamo a la filial', fromAccountId: ofParent.bank, toAccountId: ofSubsidiary.bank };
  const outsiderMove = await outsider.call('POST', '/api/v1/intercompany/transactions', movement, freshKey());
  const moved = await parent.call('POST', '/api/v1/intercompany/transactions', movement, freshKey());
  const transactionId = moved.statusCode === 201 ? moved.json<{ id: string }>().id : '';
  // The receiving company's half is posted by its own job, in its own context.
  let landed: { destination_journal_entry_id: string | null; status: string } | undefined;
  for (let attempt = 0; attempt < 40 && transactionId; attempt++) {
    // Read by the issuer, one of its two parties (`intercompany_transactions` policies).
    [landed] = await asCompany(app, parent.organizationId, (db) =>
      db.query(`SELECT destination_journal_entry_id, status FROM intercompany_transactions WHERE id = $1`, [transactionId]),
    );
    if (landed?.destination_journal_entry_id) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const [destinationEntry] = landed?.destination_journal_entry_id
    ? await inSubsidiary<{ organization_id: string }>(`SELECT organization_id FROM journal_entries WHERE id = $1`, [landed.destination_journal_entry_id])
    : [];
  check(
    'an intercompany movement checks the receiving company in its own context, only for someone who may transact there, and its other half lands in the receiving books',
    parentAccounts.statusCode === 200 &&
      subsidiaryAccounts.statusCode === 200 &&
      outsiderMove.statusCode === 403 &&
      outsiderMove.json<Refusal>().messageKey === 'auth.group_member_not_accessible' &&
      moved.statusCode === 201 &&
      destinationEntry?.organization_id === subsidiaryId,
    `ajustes ${parentAccounts.statusCode}/${subsidiaryAccounts.statusCode}, ajeno ${outsiderMove.statusCode} ${outsiderMove.json<Refusal>().messageKey}, movimiento ${moved.statusCode} ${moved.statusCode !== 201 ? moved.body.slice(0, 200) : ''}, destino ${landed?.status ?? '—'}`,
  );

  await app.close();
  if (failures.length) {
    console.error(`\nOperaciones de grupo: ${failures.length} comprobación(es) fallaron.`);
    return 1;
  }
  console.log('\nOperaciones de grupo: todas las comprobaciones pasaron.');
  return 0;
}

void runProbe('verify:group-operations', main);
