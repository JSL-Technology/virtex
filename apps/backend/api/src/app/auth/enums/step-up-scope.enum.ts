/**
 * What a step-up token authorises.
 *
 * A scope is part of the token's signed payload and is compared against the scope the route
 * declares, so a token obtained to (say) open the billing portal cannot be replayed against
 * account deletion.
 */
export enum StepUpScope {
  ENABLE_2FA = 'enable_2fa',
  DISABLE_2FA = 'disable_2fa',
  REGENERATE_BACKUP_CODES = 'regenerate_backup_codes',
  CHANGE_PASSWORD = 'change_password',
  CHANGE_EMAIL = 'change_email',
  DELETE_ACCOUNT = 'delete_account',
  MANAGE_PAYMENT = 'manage_payment',
  REVOKE_SESSION = 'revoke_session',
  /**
   * Assuming another user's identity is among the most sensitive actions in the product: it
   * grants full access to their data and is attributable to them in the audit trail. It must
   * therefore require a fresh proof of the operator's own credentials, not merely a live session.
   */
  IMPERSONATE = 'impersonate',
  /** Granting or changing a role rewrites the authorization graph. */
  MANAGE_ROLES = 'manage_roles',
  /** Binding a new passkey adds a credential that can sign in on its own. */
  REGISTER_PASSKEY = 'register_passkey',
  /**
   * Removing a passkey takes away a credential that can sign in on its own. An attacker on a live
   * session could otherwise strip the owner's other factors to finish a takeover, so revocation
   * demands a fresh proof exactly as disabling 2FA does.
   */
  REMOVE_PASSKEY = 'remove_passkey',
  /**
   * Revealing the real IP address a session was opened from. Disclosure of personal data during an
   * incident investigation: irreversible once read, so it is single-use and audited.
   */
  REVEAL_SESSION_ORIGIN = 'reveal_session_origin',

  // ---------------------------------------------------------------------------------------
  // Administration of other people's accounts. Reusable within the token's lifetime (see
  // SINGLE_USE_SCOPES): an administrator onboarding a team should re-authenticate once, not
  // once per invitation. A control people turn off because it is unusable protects nothing.
  // ---------------------------------------------------------------------------------------
  /** Invite a member, edit their profile or role assignment. */
  MANAGE_USERS = 'manage_users',
  /** Activate, deactivate or block a member. */
  MANAGE_USER_STATUS = 'manage_user_status',
  /** Trigger a password reset or force a logout on someone else's account. */
  MANAGE_USER_CREDENTIALS = 'manage_user_credentials',

  // ---------------------------------------------------------------------------------------
  // Actions that were left uncovered by the first pass of this mechanism. Each one is
  // irreversible, moves money, or grants access the operator does not otherwise hold — the same
  // test every scope above satisfies.
  // ---------------------------------------------------------------------------------------
  /**
   * Configuring the tenant's identity provider.
   *
   * An IdP decides who may sign in and, through `defaultRoleId`, with what rights. It is a change
   * to the authorization graph exactly as `MANAGE_ROLES` is, and it was reachable with a live
   * session and `settings:edit_company` alone.
   */
  MANAGE_SSO = 'manage_sso',
  /**
   * Publishing or revoking an extension.
   *
   * Publishing puts code into the sandbox and into other people's browsers; revoking withdraws it
   * from every tenant at once. Both are platform-wide and irreversible in effect.
   */
  PUBLISH_EXTENSION = 'publish_extension',
  /**
   * Approving or paying a payroll run.
   *
   * It moves money and settles the salary data of every employee in the tenant. Reusable within
   * the token's lifetime would mean one re-authentication covering an unbounded number of runs, so
   * this one burns.
   */
  APPROVE_PAYROLL = 'approve_payroll',
  /**
   * Reading payroll data: runs, payslips, individual salaries.
   *
   * Deliberately NOT single-use. Payroll is a job people do for hours at a time, and a control
   * that prompts on every row is a control people route around. Re-authenticating once per
   * ten-minute window is the trade the rest of this enum already makes for routine administration.
   */
  VIEW_PAYROLL_DATA = 'view_payroll_data',
  /**
   * Rebuilding the shared analytical view.
   *
   * `synchronizeView` DROPs `analytical_report_data` and recreates it for the whole installation.
   * It is destructive, it is platform-wide, and until this audit it was reachable with nothing but
   * a live session and a permission every tenant administrator holds. Single-use: one
   * re-authentication must not cover an unbounded number of rebuilds of a view every customer
   * reports from.
   */
  REBUILD_ANALYTICAL_VIEW = 'rebuild_analytical_view',
  // ---------------------------------------------------------------------------------------
  // The second pass. The same data and the same money were behind step-up on one route and a
  // bare session on its neighbour: payslips asked for it, the salary history and the bank
  // account of the same employee did not; approving payroll asked for it, paying a supplier or
  // moving money between banks did not. The level of a control is set by its weakest route, so
  // every route that reads or moves the same thing now asks the same question.
  // ---------------------------------------------------------------------------------------
  /**
   * Changing what someone is paid or where it is paid to: compensation history, payroll inputs,
   * statutory parameters, and an employee's bank account. Reusable within the token's lifetime —
   * the same trade `VIEW_PAYROLL_DATA` makes for work that runs for hours.
   */
  MANAGE_COMPENSATION = 'manage_compensation',
  /**
   * Money leaving or moving between the tenant's accounts: supplier payments and bank transfers.
   * Single-use, like `APPROVE_PAYROLL`: one proof must not cover an unbounded number of payments.
   */
  MOVE_FUNDS = 'move_funds',
  /**
   * Creating or editing a bank account the tenant pays from or into. Rewriting an account number
   * redirects every payment that follows, so it is single-use.
   */
  MANAGE_BANK_ACCOUNTS = 'manage_bank_accounts',
  /**
   * Setting the credential the company signs its fiscal documents in with (a PAC token, the
   * authority's user and password). Whoever holds it files documents with legal effect in the
   * company's name, so it is single-use (FAC-EINV-04).
   */
  MANAGE_FISCAL_CREDENTIALS = 'manage_fiscal_credentials',
  /**
   * Settling by hand the fate of a fiscal document the authority could not be asked about
   * (audit 2026-12-13, H-02): authorizing it to be sent again, or recording the handle found at the
   * authority's portal. Either files — or claims filed — a document with legal effect, and a wrong
   * one leaves a sale with two comprobantes; single-use.
   */
  RECONCILE_FISCAL_DOCUMENT = 'reconcile_fiscal_document',
  /**
   * Issuing or rotating an API key, or a webhook's secret. The value shown opens the company to a
   * program for months, long after the session that asked for it ended. Single-use: one proof, one
   * credential.
   */
  MANAGE_INTEGRATIONS = 'manage_integrations',
  /**
   * Deciding on the taxpayer registry: letting a held load through, bringing a version back, turning
   * the registry on for the companies. It changes what every company of a market is told about whoever
   * it trades with; single-use.
   */
  DECIDE_REFERENCE_DATA = 'decide_reference_data',
  /**
   * Answering for sending electronic documents while the authority lists the company as suspended, or
   * worse. Whoever does it takes the consequence for the company; single-use.
   */
  OVERRIDE_ISSUER_STANDING = 'override_issuer_standing',
}

/**
 * Scopes whose token is burned the first time it is presented.
 *
 * The distinction is about blast radius, not convenience. Everything here is irreversible, or
 * grants access to data the operator does not otherwise hold, so a token that leaked must not be
 * replayable even inside its ten-minute window. Everything NOT here is routine administration
 * that is visible in the audit trail and can be undone, and is reusable until the token expires
 * so that a re-authentication prompt per click does not train people to click through it.
 */
export const SINGLE_USE_SCOPES: ReadonlySet<StepUpScope> = new Set([
  StepUpScope.DISABLE_2FA,
  StepUpScope.REGENERATE_BACKUP_CODES,
  StepUpScope.CHANGE_PASSWORD,
  StepUpScope.CHANGE_EMAIL,
  StepUpScope.DELETE_ACCOUNT,
  StepUpScope.MANAGE_PAYMENT,
  StepUpScope.IMPERSONATE,
  StepUpScope.REVOKE_SESSION,
  StepUpScope.REGISTER_PASSKEY,
  StepUpScope.REMOVE_PASSKEY,
  StepUpScope.ENABLE_2FA,
  StepUpScope.MANAGE_ROLES,
  StepUpScope.REVEAL_SESSION_ORIGIN,
  StepUpScope.MANAGE_SSO,
  StepUpScope.PUBLISH_EXTENSION,
  StepUpScope.APPROVE_PAYROLL,
  StepUpScope.MANAGE_INTEGRATIONS,
  StepUpScope.REBUILD_ANALYTICAL_VIEW,
  StepUpScope.MOVE_FUNDS,
  StepUpScope.MANAGE_BANK_ACCOUNTS,
  StepUpScope.MANAGE_FISCAL_CREDENTIALS,
  StepUpScope.RECONCILE_FISCAL_DOCUMENT,
  StepUpScope.DECIDE_REFERENCE_DATA,
  StepUpScope.OVERRIDE_ISSUER_STANDING,
]);

/**
 * Scopes a proof for another scope already covers.
 *
 * Whoever just re-authenticated to CHANGE a salary or APPROVE a payroll run has, by the same
 * gesture, shown what viewing payroll data asks for. Asking again for the weaker scope inside the
 * same window was pure friction: creating one salary took three password prompts (QA A-02).
 * Only strictly weaker, read-only scopes appear on the right-hand side.
 */
export const IMPLIED_SCOPES: Readonly<Partial<Record<StepUpScope, readonly StepUpScope[]>>> = {
  [StepUpScope.MANAGE_COMPENSATION]: [StepUpScope.VIEW_PAYROLL_DATA],
  [StepUpScope.APPROVE_PAYROLL]: [StepUpScope.VIEW_PAYROLL_DATA],
};

/**
 * The claims of a step-up proof.
 *
 * `scope` is the action the proof was minted for. `grants` carries the REUSABLE scopes the caller
 * had already proven within their own windows (scope → expiry, epoch seconds): the proof lives in
 * one cookie, and minting a new one for scope B used to overwrite the proof for scope A, so a
 * screen that needs both (view the payroll, then change a salary) asked for the password over and
 * over. Single-use scopes are never carried: they are spent by the action they were minted for.
 */
export interface StepUpClaims {
  sub: string;
  stepup: boolean;
  scope: StepUpScope;
  jti: string;
  exp?: number;
  grants?: Partial<Record<StepUpScope, number>>;
}

/** Whether a proof authorises `required` right now (`nowSec`, epoch seconds). */
export function stepUpCovers(claims: StepUpClaims, required: StepUpScope, nowSec: number): boolean {
  if (claims.scope === required) return true;
  if ((IMPLIED_SCOPES[claims.scope] ?? []).includes(required)) return true;
  if (SINGLE_USE_SCOPES.has(required)) return false;
  const carried = claims.grants?.[required];
  return typeof carried === 'number' && carried > nowSec;
}

/** The reusable grants a new proof inherits from the caller's current one. */
export function carriedGrants(
  previous: StepUpClaims | null,
  nowSec: number,
): Partial<Record<StepUpScope, number>> {
  if (!previous?.stepup) return {};
  const grants: Partial<Record<StepUpScope, number>> = {};
  for (const [scope, exp] of Object.entries(previous.grants ?? {})) {
    if (typeof exp === 'number' && exp > nowSec && !SINGLE_USE_SCOPES.has(scope as StepUpScope)) {
      grants[scope as StepUpScope] = exp;
    }
  }
  if (previous.exp && previous.exp > nowSec) {
    const own = [previous.scope, ...(IMPLIED_SCOPES[previous.scope] ?? [])];
    for (const scope of own) {
      if (!SINGLE_USE_SCOPES.has(scope)) {
        grants[scope] = Math.max(grants[scope] ?? 0, previous.exp);
      }
    }
  }
  return grants;
}

