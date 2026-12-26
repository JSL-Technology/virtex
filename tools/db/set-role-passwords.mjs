#!/usr/bin/env node
/**
 * Gives the roles the product connects with the passwords of the environment.
 *
 * The migrations create the roles and give them no password: a role belongs to the whole server and
 * a migration builds one database (F-22). This gives it, after the migrations, in every deploy
 * (`npm run db:deploy`), and again whenever a password changes. It runs where the migrations run,
 * with the same variables.
 *
 * The password does not travel: PostgreSQL receives its SCRAM verifier, so it is not in the server's
 * log either, not even where the statements that change roles are recorded (`log_statement = ddl`).
 */
import 'dotenv/config';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { ownerConnection } from './connection.mjs';

const ROLES = { virtex_app: 'APP_DB_PASSWORD', virtex_ai_engine: 'AI_ENGINE_DB_PASSWORD' };

/** What PostgreSQL stores of a password (RFC 5803). Only for ASCII, whose SASLprep form is itself. */
function scramVerifier(password) {
  const iterations = 4096;
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const key = (name) => createHmac('sha256', salted).update(name).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`;
}

const wanted = Object.entries(ROLES).filter(([, variable]) => process.env[variable]);
const invalid = wanted.filter(([, variable]) => !/^[\x21-\x7e]{16,}$/.test(process.env[variable]));
if (wanted.length === 0 || invalid.length > 0) {
  console.error(
    wanted.length === 0
      ? `set-role-passwords: none of ${Object.values(ROLES).join(', ')} is set.`
      : `set-role-passwords: ${invalid.map(([, variable]) => variable).join(', ')} must have at least 16 characters, ASCII and without spaces.`,
  );
  process.exit(1);
}

const client = ownerConnection();
await client.connect();
try {
  // All or none: a role left with the old one would be found out by its service, minutes later.
  await client.query('BEGIN');
  for (const [role, variable] of wanted) {
    await client.query(`ALTER ROLE ${role} PASSWORD '${scramVerifier(process.env[variable])}'`);
  }
  await client.query('COMMIT');
  console.log(
    `set-role-passwords: ${wanted.map(([role]) => role).join(', ')} updated. Open connections stay; new ones need the new password.`,
  );
} finally {
  await client.end();
}
