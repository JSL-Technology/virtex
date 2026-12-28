/**
 * Why a sign-in with another account (Google, Microsoft, the company's own provider) did not happen.
 *
 * The provider sends the person back to the server, and the server sends them to the sign-in screen
 * with one of these in the address. One list for both sides: the server decides which, the screen has a
 * sentence for each (`login.errors.social.<reason>`), and neither can name one the other does not know.
 */
export const SIGN_IN_REFUSALS = [
  /** The person closed the provider's window or said no there. */
  'cancelled',
  /** The answer does not belong to this attempt: it took too long, or it began in another tab. */
  'expired',
  /** The provider is not configured, does not answer, or the company switched it off. */
  'unavailable',
  'email_not_verified',
  /** There is an account with that email, and it was never linked to this provider. */
  'account_exists',
  /** The account is linked, but to somebody else's identity at that provider. */
  'other_identity',
  'account_inactive',
  /** The account belongs to a company other than the one whose provider was used. */
  'other_company',
  'domain_not_allowed',
  /** The company has no role it can safely give to someone who arrives for the first time. */
  'company_not_ready',
  'failed',
] as const;

export type SignInRefusal = (typeof SIGN_IN_REFUSALS)[number];

/** What an address says, which anyone can write: a reason we know, or the general one. */
export function readSignInRefusal(value: string | null | undefined): SignInRefusal {
  return SIGN_IN_REFUSALS.find((reason) => reason === value) ?? 'failed';
}
