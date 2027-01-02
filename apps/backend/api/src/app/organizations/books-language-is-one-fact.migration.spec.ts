import { DataSource, QueryRunner } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from '../common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from '../common/database/testing/migration-probe';
import { BooksLanguageIsOneFact1790203750000 } from '../database/migrations/1790203750000-BooksLanguageIsOneFact';

/**
 * A company's books language is one fact, stated when it is created, and fixed (BooksLanguageIsOneFact1790203750000, L-9d).
 *
 * Runs on a database of its own, migrated to just before this migration: companies are written there
 * as the column allowed them — no language, a language in capitals or with a region, one the product
 * does not write — and the migration runs forward, back and forward again, each step in a
 * transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('BooksLanguageIsOneFact migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  const migration = new BooksLanguageIsOneFact1790203750000();
  const ids: Record<string, string> = {};

  const committed = async (work: () => Promise<unknown>) => {
    await q.startTransaction();
    try {
      await work();
      await q.commitTransaction();
    } catch (error) {
      await q.rollbackTransaction();
      throw error;
    }
  };
  /** A company with its books language stored as the column allowed it. */
  const company = async (
    label: string,
    country: string,
    stored: string | null,
  ) => {
    ids[label] = await createTestOrganization(ds, `QA-l9d ${label}`, {
      country,
      booksLanguage: 'es',
      ...(country === 'ZZ' ? { timezone: 'UTC' } : {}),
    });
    await ds.query(
      `UPDATE organizations SET books_language = $2 WHERE id = $1`,
      [ids[label], stored],
    );
  };
  const languageOf = async (label: string) =>
    (
      (
        await ds.query(
          `SELECT books_language FROM organizations WHERE id = $1`,
          [ids[label]],
        )
      )[0] as { books_language: string | null }
    ).books_language;
  const failure = (error: {
    code?: string;
    column?: string;
    constraint?: string;
  }) => `${error.code}: ${error.constraint ?? error.column ?? ''}`;
  const outcome = (sql: string, values: unknown[]) =>
    ds.query(sql, values).then(() => 'accepted', failure);

  beforeAll(async () => {
    probe = await openMigrationProbe('books_language_is_one_fact', migration);
    ds = probe.dataSource;
    q = ds.createQueryRunner();
    await company('american, never set', 'US', null);
    await company('dominican, never set', 'DO', null);
    await company('brazilian, with its region', 'BR', 'PT-BR');
    await company('american, in capitals', 'US', ' EN ');
    await company('american, chose spanish', 'US', 'es');
    await company('french', 'DO', 'fr');
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('before it, the column takes no language, and any five characters as one', async () => {
    expect(await languageOf('american, never set')).toBeNull();
    expect(await languageOf('brazilian, with its region')).toBe('PT-BR');
    expect(await languageOf('french')).toBe('fr');
  });

  it('stops on a company whose language the product does not write, naming it and changing nothing', async () => {
    await expect(committed(() => migration.up(q))).rejects.toThrow(
      `BooksLanguageIsOneFact: 1 company(ies) keep their books in a language the product does not write (es, en, pt); ` +
        `set it, then run this again: ${ids['french']} («fr»)`,
    );
    expect(await languageOf('brazilian, with its region')).toBe('PT-BR');
    expect(await languageOf('american, never set')).toBeNull();
    await ds.query(
      `UPDATE organizations SET books_language = 'es' WHERE id = $1`,
      [ids['french']],
    );
  });

  it('stops on a company with no language in a market it has no language for', async () => {
    const [{ id }] = await ds.query(
      `INSERT INTO fiscal_regions ("countryCode", "name", "baseCurrency", "dateFormat", "thousandSeparator", "decimalSeparator")
       VALUES ('ZZ', 'Nowhere', 'USD', 'DD/MM/YYYY', ',', '.') RETURNING id`,
    );
    await company('unsold', 'ZZ', null);

    await expect(committed(() => migration.up(q))).rejects.toThrow(
      `BooksLanguageIsOneFact: 1 company(ies) state no books language and are in a market this migration has no ` +
        `language for; set it, then run this again: ${ids['unsold']} (ZZ)`,
    );
    expect(await languageOf('american, never set')).toBeNull();

    await ds.query(`DELETE FROM organizations WHERE id = $1`, [ids['unsold']]);
    await ds.query(`DELETE FROM fiscal_regions WHERE id = $1`, [id]);
  });

  it("reduces a stored value to its language, gives a company with none its market's, and keeps one chosen", async () => {
    await committed(() => migration.up(q));

    expect(await languageOf('american, never set')).toBe('en');
    expect(await languageOf('dominican, never set')).toBe('es');
    expect(await languageOf('brazilian, with its region')).toBe('pt');
    expect(await languageOf('american, in capitals')).toBe('en');
    expect(await languageOf('american, chose spanish')).toBe('es');
  });

  it('refuses a company with no language, or with one the product does not write', async () => {
    const insert = (language: string | null) =>
      outcome(
        `INSERT INTO organizations (legal_name, country, timezone${language === null ? '' : ', books_language'})
         VALUES ($1, 'DO', 'America/Santo_Domingo'${language === null ? '' : ', $2'})`,
        language === null
          ? [`QA-l9d none ${Date.now()}`]
          : [`QA-l9d ${language} ${Date.now()}`, language],
      );
    expect(await insert(null)).toBe('23502: books_language');
    expect(await insert('fr')).toBe('23514: CHK_organizations_books_language');
    expect(await insert('EN')).toBe('23514: CHK_organizations_books_language');
    expect(await insert('es-DO')).toBe(
      '23514: CHK_organizations_books_language',
    );
  });

  it('keeps the language once the company exists, and leaves the rest of the row free', async () => {
    const id = ids['american, never set'];
    expect(
      await outcome(
        `UPDATE organizations SET books_language = 'es' WHERE id = $1`,
        [id],
      ),
    ).toBe('23514: trg_organizations_books_language_fixed');
    expect(
      await outcome(
        `UPDATE organizations SET books_language = 'en' WHERE id = $1`,
        [id],
      ),
    ).toBe('accepted');
    expect(
      await outcome(
        `UPDATE organizations SET legal_name = legal_name || ' (renamed)' WHERE id = $1`,
        [id],
      ),
    ).toBe('accepted');
    expect(await languageOf('american, never set')).toBe('en');
  });

  it('goes back to the column it replaced, keeping the languages it wrote, and forward again', async () => {
    await committed(() => migration.down(q));
    expect(await languageOf('american, never set')).toBe('en');
    expect(
      await outcome(
        `UPDATE organizations SET books_language = NULL WHERE id = $1`,
        [ids['american, chose spanish']],
      ),
    ).toBe('accepted');

    await committed(() => migration.up(q));
    expect(await languageOf('american, chose spanish')).toBe('en');
    const [{ fixed }] = await ds.query(
      `SELECT count(*)::int AS fixed FROM pg_trigger WHERE tgname = 'trg_organizations_books_language_fixed'`,
    );
    expect(fixed).toBe(1);
  });
});
