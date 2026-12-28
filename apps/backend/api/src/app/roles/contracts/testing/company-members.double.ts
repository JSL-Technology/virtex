/** A person of a company, for a test that needs somebody to answer «who may…». */
export interface MemberDouble {
  id: string;
  language?: string | null;
  /** What they hold in the company, comma-separated as the table keeps it. */
  permissions?: string;
  roleIds?: string[];
  branches?: string[];
  firstName?: string;
  lastName?: string;
  email?: string;
}

/**
 * A `query` that knows who is in one company and nothing else: it answers `loadMembers` with the
 * people the filter leaves, as the database would. The query itself is proven against a database in
 * `member-access.contract.spec.ts`; a test of what is done with the answer uses this instead of
 * looking at the SQL.
 */
export function answerMembers(members: readonly MemberDouble[]) {
  return async (sql: string, params: unknown[] = []): Promise<unknown[]> => {
    if (sql.includes('user_branch_access')) {
      return members.flatMap((member) => (member.branches ?? []).map((branch) => ({ user_id: member.id, branch_id: branch })));
    }
    if (!sql.includes('user_organizations')) throw new Error(`This double only knows who is in a company, and was asked:\n${sql}`);
    const [, ids, except] = params as [string, string[] | null, string | null];
    return members
      .filter((member) => (!ids || ids.includes(member.id)) && member.id !== except)
      .map((member) => ({
        id: member.id,
        first_name: member.firstName ?? '',
        last_name: member.lastName ?? '',
        email: member.email ?? `${member.id}@example.test`,
        language: member.language ?? null,
        permissions: member.permissions ?? null,
        role_ids: member.roleIds ?? null,
      }));
  };
}
