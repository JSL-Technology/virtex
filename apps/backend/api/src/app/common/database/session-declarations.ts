/**
 * What every connection of this version says about itself when it opens.
 *
 * The person policies (AUDIT-008: `audit_logs`, `notification`, `push_subscription`,
 * `user_organizations`) read the person of a unit of work from `app.current_user_id` (ADR-0043). This
 * version stamps it in every unit of work that has a person; when it is empty there is none, and
 * those policies admit nobody's rows. The previous version never stamps it: from its connections an
 * empty value means «not said», not «nobody», and the policies closed to it what its own schema let it
 * read and write — its sign-in left no trail, its inbox was empty, a person could not switch
 * company. A rollback starts the previous image over this schema (docs/operacion/
 * releases-y-reversion.md), so that had to keep working without opening anything to this version.
 *
 * So each connection says which it is, once, as a startup parameter: before any statement can run
 * on it, and kept by `RESET` and `DISCARD ALL`, which return a setting to its value at connection.
 * The database holds a connection that does not say it — the previous version's — to that version's
 * own guarantees on those four tables, and nothing more, until the next version drops the policies
 * that admit it. A connection of this version that does not say it would be held to the same, which
 * is why `TenantIsolationCheck` refuses to start without it: a pooler that drops startup parameters
 * must stop the service, not quietly loosen it.
 */
export const DECLARES_PERSON_SETTING = 'app.declares_person';

/**
 * The startup options of a connection of this version: the libpq `options` parameter, as `pg` sends
 * it. `role` sets the role the session acts as from its first statement (the test harness's
 * application role); it must be a plain role name.
 */
export function sessionStartupOptions(role?: string): string {
  const options = [`-c ${DECLARES_PERSON_SETTING}=on`];
  if (role !== undefined) {
    if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`Not a role name: ${role}`);
    options.push(`-c role=${role}`);
  }
  return options.join(' ');
}

/** The statement that says whether a connection made the declaration: one row, `declares`. */
export const DECLARES_PERSON_SQL = `SELECT coalesce(current_setting('${DECLARES_PERSON_SETTING}', true), '') = 'on' AS "declares"`;
