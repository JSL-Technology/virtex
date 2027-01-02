import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { RangeSecretIsItsMarkets1790204000000 } from './database/migrations/1790204000000-RangeSecretIsItsMarkets';
import { allMarkets } from './markets/registry';

/**
 * A range carries what its market's authority issues with it, and nothing else
 * (RangeSecretIsItsMarkets1790204000000, F-47): the SII's CAF in Chile, the DIAN's technical key in
 * Colombia, nothing elsewhere, and never a kind without its ciphertext.
 *
 * Runs on a database of its own, migrated to just before this migration, each step in a transaction
 * of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('RangeSecretIsItsMarkets migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let organizationId: string;
  const migration = new RangeSecretIsItsMarkets1790204000000();
  const KINDS = [null, 'AUTHORISED_FOLIOS', 'TECHNICAL_KEY'] as const;

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  let type = 0;
  /** A range of a market, with a kind, a ciphertext and a vault key as given; returns its id. */
  const range = async (
    country: string,
    kind: string | null,
    secret: string | null,
    keyId: string | null = null,
  ) =>
    (
      await ds.query(
        `INSERT INTO fiscal_document_ranges (organization_id, country_code, document_type, starts_at, ends_at, current_sequence,
                                             secret_kind, encrypted_secret, encryption_key_id, is_active)
         VALUES ($1, $2, $3, 1, 10, 0, $4, $5, $6, false) RETURNING id`,
        [organizationId, country, `T${++type}`, kind, secret, keyId],
      )
    )[0].id as string;
  const remove = (id: string) =>
    ds.query(`DELETE FROM fiscal_document_ranges WHERE id = $1`, [id]);

  /** Whether the database takes the row, leaving nothing behind either way. */
  const takes = async (
    country: string,
    kind: string | null,
    secret: string | null,
    keyId: string | null = null,
  ): Promise<boolean> => {
    const runner = ds.createQueryRunner();
    await runner.startTransaction();
    try {
      await runner.query(
        `INSERT INTO fiscal_document_ranges (organization_id, country_code, document_type, starts_at, ends_at, current_sequence,
                                             secret_kind, encrypted_secret, encryption_key_id, is_active)
         VALUES ($1, $2, 'X', 1, 10, 0, $3, $4, $5, false)`,
        [organizationId, country, kind, secret, keyId],
      );
      return true;
    } catch (error) {
      if (
        !/CK_fiscal_document_ranges_secret_(of_market|sealed)/.test(
          (error as Error).message,
        )
      )
        throw error;
      return false;
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  };

  beforeAll(async () => {
    probe = await openMigrationProbe('range_secret_of_market', migration);
    ds = probe.dataSource;
    organizationId = await createTestOrganization(ds, 'QA-f47 rangos', {
      country: 'CL',
    });
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it.each<[string, () => Promise<string>, RegExp]>([
    [
      'a Chilean range without its CAF',
      () => range('CL', null, null),
      /1 rango\(s\) no llevan lo que su autoridad emite/,
    ],
    [
      'a Colombian range without its technical key',
      () => range('CO', null, null),
      /1 rango\(s\) no llevan lo que su autoridad emite/,
    ],
    [
      'a secret on a range of a market whose authority issues none',
      () => range('DO', 'TECHNICAL_KEY', 'v2:k:iv:tag:ct', 'k'),
      /1 rango\(s\) no llevan/,
    ],
    [
      'a kind without its ciphertext',
      () => range('CL', 'AUTHORISED_FOLIOS', null),
      /1 rango\(s\) tienen un tipo de material sin su cifrado/,
    ],
  ])(
    'stops, naming how many, on %s, and changes nothing',
    async (_case, write, message) => {
      const id = await write();
      try {
        await expect(run('up')).rejects.toThrow(message);
        expect(
          (
            await ds.query(
              `SELECT count(*)::int AS n FROM pg_constraint WHERE conname LIKE 'CK_fiscal_document_ranges_secret%'`,
            )
          )[0].n,
        ).toBe(0);
      } finally {
        await remove(id);
      }
    },
  );

  it('then holds, for every market in the registry, exactly the kind its authority issues', async () => {
    // What the ranges already hold is each market's own: the migration runs.
    await range('CL', 'AUTHORISED_FOLIOS', 'v2:k:iv:tag:ct', 'k');
    await range('CO', 'TECHNICAL_KEY', 'v2:k:iv:tag:ct', 'k');
    await range('DO', null, null);
    await run('up');

    const markets = allMarkets();
    expect(markets.length).toBeGreaterThan(10);
    for (const market of markets) {
      const issued = market.einvoicing.rangeSecret;
      for (const kind of KINDS) {
        const taken = await takes(
          market.code,
          kind,
          kind ? 'v2:k:iv:tag:ct' : null,
          kind ? 'k' : null,
        );
        expect([market.code, kind, taken]).toEqual([
          market.code,
          kind,
          kind === issued,
        ]);
      }
    }
  });

  it('refuses a kind without its ciphertext, a ciphertext without its kind, and a vault key without a ciphertext', async () => {
    expect(await takes('CL', 'AUTHORISED_FOLIOS', null)).toBe(false);
    expect(await takes('DO', null, 'v2:k:iv:tag:ct', 'k')).toBe(false);
    expect(await takes('DO', null, null, 'k')).toBe(false);
    // A ciphertext sealed before the keyring names no key.
    expect(await takes('CL', 'AUTHORISED_FOLIOS', 'iv:tag:ct', null)).toBe(
      true,
    );
  });

  it('goes back without changing a row, and forward again', async () => {
    const before = await ds.query(
      `SELECT id, secret_kind, encrypted_secret, encryption_key_id FROM fiscal_document_ranges ORDER BY id`,
    );
    await run('down');
    expect(await takes('CL', null, null)).toBe(true);
    expect(
      await ds.query(
        `SELECT id, secret_kind, encrypted_secret, encryption_key_id FROM fiscal_document_ranges ORDER BY id`,
      ),
    ).toEqual(before);
    await run('up');
    expect(await takes('CL', null, null)).toBe(false);
  });
});
