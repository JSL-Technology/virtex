import { ConfigService } from '@nestjs/config';
import { randomBytes, createCipheriv, scryptSync } from 'crypto';
import { DataSource } from 'typeorm';
import { CryptoUtil, SEALED_VALUE_PATTERN, sealedValueCheck } from '../../shared/utils/crypto.util';
import { encryptedColumnTransformer, SEALED_COLUMN_PATTERN, sealedColumnCheck } from './encrypted-column.transformer';
import { describeWithDb, openTestDataSource } from './testing/integration-db';

/**
 * Every column that holds a secret refuses anything but the shape its cipher writes
 * (SealedColumnsHoldOnlySealedValues1790203100000, L-1, L-2).
 *
 * The code and the database hold the same pattern: the code reads with it, and the column's CHECK is
 * it. These tests keep the two from drifting and run the pattern the way PostgreSQL reads it, over
 * what the ciphers write and over the shapes no version may store any more.
 */
// AUDIT-005: administrator by design — reads the catalogue and evaluates expressions; it writes nothing.
describeWithDb('sealed columns', () => {
  let ds: DataSource;

  /**
   * The columns `CryptoUtil` seals, each where its service writes it. The transformer's come from the
   * entities themselves; these are sealed by a service, so they are named here.
   */
  const CIPHER_COLUMNS = [
    'fiscal_regime_settings.credential_ciphertext',
    'identity_providers.client_secret_encrypted',
    'refresh_tokens.encrypted_ip',
    'user_security.pending_two_factor_secret',
    'user_security.two_factor_secret',
  ];

  /** Each column of the database with a sealed-shape CHECK, and the pattern the CHECK holds. */
  const sealedChecks = async () =>
    (await ds.query(
      `SELECT c.relname || '.' || a.attname AS "column", k.convalidated AS "validated",
              substring(pg_get_constraintdef(k.oid) from '~ ''(.*)''::text') AS "pattern"
         FROM pg_constraint k
         JOIN pg_class c ON c.oid = k.conrelid
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
        WHERE k.contype = 'c' AND k.conname LIKE 'CHK\\_%\\_sealed' AND cardinality(k.conkey) = 1
          AND k.conname = 'CHK_' || c.relname || '_' || a.attname || '_sealed'
        ORDER BY 1`,
    )) as { column: string; validated: boolean; pattern: string }[];

  const matches = async (value: string, pattern: string) =>
    (await ds.query(`SELECT $1::text ~ $2::text AS "matches"`, [value, pattern]))[0].matches as boolean;

  beforeAll(async () => {
    ds = await openTestDataSource();
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  it('every column the transformer maps, and every column CryptoUtil seals, has its validated CHECK, and no other column has one', async () => {
    const transformed = ds.entityMetadatas
      .flatMap((entity) =>
        entity.columns
          .filter((column) => column.transformer === encryptedColumnTransformer)
          .map((column) => `${entity.tableName}.${column.databaseName}`),
      )
      .sort();
    const expected = [
      ...transformed.map((column) => ({ column, validated: true, pattern: SEALED_COLUMN_PATTERN })),
      ...CIPHER_COLUMNS.map((column) => ({ column, validated: true, pattern: SEALED_VALUE_PATTERN })),
    ].sort((a, b) => a.column.localeCompare(b.column));
    expect(transformed.length).toBeGreaterThan(0);
    expect(await sealedChecks()).toEqual(expected);

    // And each entity declares the CHECK of its sealed columns, with the code's pattern.
    const declared = ds.entityMetadatas
      .flatMap((entity) =>
        entity.checks
          .filter((check) => /^CHK_.+_sealed$/.test(check.name) && check.name !== 'CHK_fiscal_submissions_sealed')
          .map((check) => ({ name: check.name, expression: check.expression })),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
    expect(declared).toEqual(
      expected
        .map(({ column, pattern }) => {
          const [table, name] = column.split('.');
          return { name: `CHK_${table}_${name}_sealed`, expression: pattern === SEALED_VALUE_PATTERN ? sealedValueCheck(name) : sealedColumnCheck(name) };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  });

  it('the cipher pattern, as PostgreSQL reads it, admits what CryptoUtil writes and nothing it used to read', async () => {
    const util = new CryptoUtil(new ConfigService());
    for (const value of ['203.0.113.7', '', 'JBSWY3DPEHPK3PXP']) {
      expect(await matches(util.encrypt(value), SEALED_VALUE_PATTERN)).toBe(true);
    }
    const iv = randomBytes(12).toString('hex');
    const ct = randomBytes(9).toString('hex');
    const tag = randomBytes(16).toString('hex');
    for (const value of [
      'JBSWY3DPEHPK3PXP', // plaintext
      `${iv}:${tag}:${ct}`, // the unversioned shape this class wrote
      `${iv}:${ct}:${tag}`, // the one SecretEncryptionService and TokenService wrote
      `${randomBytes(16).toString('hex')}:${ct}`, // AES-256-CBC, unauthenticated
      `v2:${iv.toUpperCase()}:${ct}:${tag}`, // not what the code writes
      `v2:${iv}:${ct}:${tag.slice(0, 8)}`, // a truncated tag
      `v2:${iv}:${ct}:${tag}\n`,
    ]) {
      expect({ value, matches: await matches(value, SEALED_VALUE_PATTERN) }).toEqual({ value, matches: false });
    }
  });

  it('the column pattern, as PostgreSQL reads it, admits what the transformer writes and nothing it used to read', async () => {
    for (const value of ['001-1234567-8', '0123456789', 'x']) {
      expect(await matches(encryptedColumnTransformer.to(value) as string, SEALED_COLUMN_PATTERN)).toBe(true);
    }
    // The unversioned three-part shape the transformer used to accept, sealed under the same key.
    const key = scryptSync(process.env['ENCRYPTION_SECRET'] as string, 'virtex-pii-column-salt', 32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update('001-1234567-8', 'utf8'), cipher.final()]);
    const unversioned = [iv, data, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.');
    const sealed = encryptedColumnTransformer.to('001-1234567-8') as string;
    for (const value of ['001-1234567-8', unversioned, sealed.replace(/^v1\./, 'v0.'), `${sealed}=`, '']) {
      expect({ value, matches: await matches(value, SEALED_COLUMN_PATTERN) }).toEqual({ value, matches: false });
    }
  });
});
