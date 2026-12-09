/**
 * Whether resolving a principal for a company failed because the person is not a member of it.
 *
 * The stable code is read, never the message: the message is localized and changes language.
 * The principal resolution refuses a non-member with `INVALID_CREDENTIALS`. Only that reason means
 * «not yours»; any other — an account disabled or locked between two requests — speaks of who is
 * asking, not of the company, and must keep its own answer. Shared by the active-company guard and
 * the group scope so both read a refusal the same way.
 */
export function isMembershipDenial(error: unknown): boolean {
  const response = (error as { response?: unknown })?.response;
  const code =
    typeof response === 'object' && response !== null
      ? (response as { code?: unknown; message?: unknown }).code ??
        (response as { message?: unknown }).message
      : response;
  return code === 'AUTH_INVALID_CREDENTIALS';
}
