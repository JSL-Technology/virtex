import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A column that holds a secret holds it sealed, in the one shape its cipher writes, and the database
 * refuses anything else (L-1, L-2).
 *
 * ## What was wrong
 *
 * The two ciphers read more than they wrote:
 *   - `CryptoUtil.decrypt` read its current shape, `v2:iv:ct:tag`, and also two unversioned
 *     three-part shapes (resolved by trial), the unauthenticated AES-256-CBC `iv:ct`, and keys
 *     derived from the literal salt `'salt'`.
 *   - The column transformer read an unversioned three-part shape and returned any value without a
 *     sealed shape untouched: a plaintext cédula or account number in the column read back as if
 *     it had been sealed.
 * Nothing in the database said what these columns may hold, so a fixture, a seed or SQL by hand
 * could store plaintext in them, and the readers were kept to read it.
 *
 * ## What changes
 *
 * Each sealed column gets a CHECK with its cipher's pattern: `CHK_<table>_<column>_sealed`. The
 * patterns are the ones the code reads with (`SEALED_VALUE_PATTERN` in `shared/utils/crypto.util.ts`,
 * `SEALED_COLUMN_PATTERN` in `common/database/encrypted-column.transformer.ts`), copied here so this
 * migration stays what it was when it ran; `sealed-columns.integration.spec.ts` holds the code and the
 * database to the same text. With it the code reads its one shape and nothing else.
 *
 * ## Deploy and recovery
 *
 *   - Before adding anything, up counts the values in each column that do not have the shape. No
 *     published version wrote another shape, so there should be none. If there are, it stops and names
 *     each column and how many: no version can read those values (a fixture, or SQL by hand), and the
 *     remedy is to enter each secret again (two-factor enrolment, the identity provider's client
 *     secret, the fiscal credential, the webhook secret, the account number), or set the column to
 *     NULL where it admits one, then run the migration again. It never rewrites a value.
 *   - Each CHECK is added `NOT VALID` and then validated: the validation reads the table under a lock
 *     that lets writes go on, instead of holding every writer while it scans.
 *   - Down drops the CHECKs. It does not bring back the readers of the other shapes: they are code, and
 *     going back to them means going back to the image that had them.
 */
export class SealedColumnsHoldOnlySealedValues1790203100000 implements MigrationInterface {
  name = 'SealedColumnsHoldOnlySealedValues1790203100000';

  public async up(q: QueryRunner): Promise<void> {
    const unsealed: string[] = [];
    for (const { table, column, pattern } of SEALED_COLUMNS) {
      const [{ count }] = await q.query(
        `SELECT count(*)::int AS count FROM public."${table}" WHERE "${column}" IS NOT NULL AND "${column}" !~ $1`,
        [pattern],
      );
      if (count > 0) unsealed.push(`${table}.${column}: ${count}`);
    }
    if (unsealed.length > 0) {
      throw new Error(
        `Columns that hold secrets hold values that are not sealed (${unsealed.join(', ')}). ` +
          'No version of the application can read them. Enter each secret again, or set the column to ' +
          'NULL where it admits one, and run this migration again.',
      );
    }
    for (const { table, column, pattern } of SEALED_COLUMNS) {
      await q.query(
        `ALTER TABLE public."${table}" ADD CONSTRAINT "${constraintOf(table, column)}"
           CHECK ("${column}" ~ '${pattern}') NOT VALID`,
      );
      await q.query(`ALTER TABLE public."${table}" VALIDATE CONSTRAINT "${constraintOf(table, column)}"`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const { table, column } of [...SEALED_COLUMNS].reverse()) {
      await q.query(`ALTER TABLE public."${table}" DROP CONSTRAINT "${constraintOf(table, column)}"`);
    }
  }
}

/** `CryptoUtil`: `v2:`, the IV (12 bytes), the ciphertext and the tag (16 bytes), lower-case hex. */
const CIPHER = '^v2:([0-9a-f]{24}):((?:[0-9a-f]{2})*):([0-9a-f]{32})$';
/** The column transformer: `v1.`, the IV (12 bytes), the ciphertext and the tag (16 bytes), base64url. */
const COLUMN = '^v1\\.([A-Za-z0-9_-]{16})\\.([A-Za-z0-9_-]+)\\.([A-Za-z0-9_-]{22})$';

const SEALED_COLUMNS: readonly { table: string; column: string; pattern: string }[] = [
  { table: 'user_security', column: 'two_factor_secret', pattern: CIPHER },
  { table: 'user_security', column: 'pending_two_factor_secret', pattern: CIPHER },
  { table: 'refresh_tokens', column: 'encrypted_ip', pattern: CIPHER },
  { table: 'identity_providers', column: 'client_secret_encrypted', pattern: CIPHER },
  { table: 'fiscal_regime_settings', column: 'credential_ciphertext', pattern: CIPHER },
  { table: 'employees', column: 'identity_document', pattern: COLUMN },
  { table: 'employees', column: 'bank_account_number', pattern: COLUMN },
  { table: 'webhook_endpoints', column: 'secret', pattern: COLUMN },
  { table: 'webhook_endpoints', column: 'previous_secret', pattern: COLUMN },
  { table: 'supplier_bank_accounts', column: 'account_number', pattern: COLUMN },
];

function constraintOf(table: string, column: string): string {
  return `CHK_${table}_${column}_sealed`;
}
