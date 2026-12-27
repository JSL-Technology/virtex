/**
 * Gives the roles the product connects with the passwords of the environment.
 *
 * The migrations do it once, when they create each role. After that there was no way to change one
 * without writing SQL by hand on production, with the password in it; and in a private network there
 * is nowhere to write it from. This runs where the migrations run, with the same variables.
 *
 * The password does not travel: PostgreSQL receives its SCRAM verifier, so it is not in the server's
 * log either, not even where the statements that change roles are recorded (`log_statement = ddl`).
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { processEnvironment } from '../../apps/backend/api/src/app/config/environment';
import { ownerConnection } from './connection';

const ROLES = { virtex_app: 'APP_DB_PASSWORD', virtex_ai_engine: 'AI_ENGINE_DB_PASSWORD' } as const;

/** What PostgreSQL stores of a password (RFC 5803). Only for ASCII, whose SASLprep form is itself. */
function scramVerifier(password: string): string {
  const iterations = 4096;
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const key = (name: string) => createHmac('sha256', salted).update(name).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`;
}

async function main(): Promise<void> {
  const environment = processEnvironment();
  const wanted = Object.entries(ROLES).flatMap(([role, variable]) => {
    const password = environment.get(variable);
    return password ? [{ role, variable, password }] : [];
  });
  const invalid = wanted.filter(({ password }) => !/^[\x21-\x7e]{16,}$/.test(password));
  if (wanted.length === 0) throw new Error(`none of ${Object.values(ROLES).join(', ')} is set.`);
  if (invalid.length > 0) {
    throw new Error(`${invalid.map(({ variable }) => variable).join(', ')} must have at least 16 characters, ASCII and without spaces.`);
  }

  const client = ownerConnection();
  await client.connect();
  try {
    // All or none: a role left with the old one would be found out by its service, minutes later.
    await client.query('BEGIN');
    for (const { role, password } of wanted) {
      await client.query(`ALTER ROLE ${role} PASSWORD '${scramVerifier(password)}'`);
    }
    await client.query('COMMIT');
    console.log(
      `set-role-passwords: ${wanted.map(({ role }) => role).join(', ')} updated. Open connections stay; new ones need the new password.`,
    );
  } finally {
    await client.end();
  }
}

main().catch((error: Error) => {
  console.error(`set-role-passwords: ${error.message}`);
  process.exit(1);
});
