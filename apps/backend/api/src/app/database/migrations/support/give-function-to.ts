import { QueryRunner } from 'typeorm';

/**
 * Hands a `SECURITY DEFINER` function to the role it must run as, by an owner that need not be a
 * superuser, which no managed PostgreSQL grants (audit 2026-12-18, R-14). PostgreSQL asks for two
 * things of whoever does it: to be able to act as that role, and that the role may create in the
 * schema. Both are lent for the statement and taken back.
 *
 * It goes last: afterwards the function is no longer the owner's to grant.
 */
export async function giveFunctionTo(q: QueryRunner, signature: string, role: string): Promise<void> {
  const [{ superuser }]: Array<{ superuser: boolean }> = await q.query(
    `SELECT rolsuper AS "superuser" FROM pg_roles WHERE rolname = current_user`,
  );
  if (!superuser) await q.query(`GRANT ${role} TO CURRENT_USER WITH SET TRUE, INHERIT FALSE`);
  await q.query(`GRANT CREATE ON SCHEMA public TO ${role}`);
  await q.query(`ALTER FUNCTION ${signature} OWNER TO ${role}`);
  await q.query(`REVOKE CREATE ON SCHEMA public FROM ${role}`);
  if (!superuser) await q.query(`REVOKE SET OPTION FOR ${role} FROM CURRENT_USER`);
}
