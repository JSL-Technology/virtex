/**
 * What a restored database needs before the API starts on it (audit 2026-12-18, R-14).
 *
 *   npm run db:after-recovery -- --restored-to 2026-12-23T14:00:00Z --lost-until 2026-12-23T14:06:00Z
 *
 * `--restored-to` is the instant the database holds, `--lost-until` the last moment the old one took
 * documents. Every company's fiscal counters move past the numbers it could have issued in between
 * (apps/backend/api/src/app/einvoicing/recovery/lost-fiscal-numbers.ts), which would otherwise be
 * issued twice. It connects as the migrations do, works on one company at a time, and may be run
 * again if it breaks off. It refuses to run while anything else is connected: stop the API first.
 *
 * `--dry-run` says what it would do and leaves everything as it was.
 *
 * The whole procedure: docs/operacion/recuperacion-ante-desastres.md
 */
import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { AppDataSource } from '../../apps/backend/api/src/app/database/data-source';
import { setAsideLostNumbers } from '../../apps/backend/api/src/app/einvoicing/recovery/lost-fiscal-numbers';

function instant(name: string, value: string | undefined): Date {
  // With its offset: the same clock time in Santo Domingo and in UTC is four hours of documents.
  if (!value || !/T.*(Z|[+-]\d{2}:\d{2})$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`--${name} takes an instant with its offset, such as 2026-12-23T14:00:00Z`);
  }
  return new Date(value);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { 'restored-to': { type: 'string' }, 'lost-until': { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
  });
  const period = { recoveredTo: instant('restored-to', values['restored-to']), lostUntil: instant('lost-until', values['lost-until']) };
  if (period.lostUntil <= period.recoveredTo) throw new Error('--lost-until must be later than --restored-to');

  AppDataSource.setOptions({ entities: [], migrations: [], logging: false });
  await AppDataSource.initialize();
  try {
    const [{ others }]: Array<{ others: number }> = await AppDataSource.query(
      `SELECT count(*)::int AS "others" FROM pg_stat_activity
        WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> pg_backend_pid()`,
    );
    if (others > 0) throw new Error(`${others} other connection(s) to this database: stop the API and the workers first`);

    const companies: Array<{ id: string }> = await AppDataSource.query(`SELECT "id" FROM "organizations" ORDER BY "id"`);
    let numbers = 0;
    let touched = 0;
    for (const { id } of companies) {
      const runner = AppDataSource.createQueryRunner();
      try {
        await runner.startTransaction();
        await runner.query(`SELECT set_config('app.current_organization', $1, true)`, [id]);
        const ranges = await setAsideLostNumbers(runner.manager, id, period);
        if (values['dry-run']) await runner.rollbackTransaction();
        else await runner.commitTransaction();
        for (const range of ranges) {
          numbers += range.count;
          const label = `${id}  ${range.documentType}${range.series ? ` ${range.series}` : ''}`;
          console.log(`  ${label}: ${range.count ? `${range.firstNumber} – ${range.lastNumber}` : 'none left to set aside'}, ${range.left} left`);
          if (range.left === 0) console.warn(`  ${label}: its range has no numbers left; the company needs another one to issue`);
        }
        if (ranges.length) touched++;
      } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
      } finally {
        await runner.release();
      }
    }
    console.log(`${values['dry-run'] ? 'would set aside' : 'set aside'} ${numbers} number(s) in ${touched} of ${companies.length} companies.`);
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch((error: Error) => {
  console.error(`after-recovery: ${error.message}`);
  process.exit(1);
});
