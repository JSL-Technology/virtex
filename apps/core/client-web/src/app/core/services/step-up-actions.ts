import { HttpContext, HttpContextToken } from '@angular/common/http';

/**
 * Actions that require a fresh proof of identity. Mirrors `StepUpScope` on the server; the
 * server rejects a token whose scope does not match the route, so a value that drifts here fails
 * loudly rather than silently authorising the wrong thing.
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
  IMPERSONATE = 'impersonate',
  MANAGE_ROLES = 'manage_roles',
  REGISTER_PASSKEY = 'register_passkey',
  REMOVE_PASSKEY = 'remove_passkey',
  MANAGE_USERS = 'manage_users',
  MANAGE_USER_STATUS = 'manage_user_status',
  MANAGE_USER_CREDENTIALS = 'manage_user_credentials',
  REVEAL_SESSION_ORIGIN = 'reveal_session_origin',
  MANAGE_SSO = 'manage_sso',
  PUBLISH_EXTENSION = 'publish_extension',
  APPROVE_PAYROLL = 'approve_payroll',
  VIEW_PAYROLL_DATA = 'view_payroll_data',
  REBUILD_ANALYTICAL_VIEW = 'rebuild_analytical_view',
  MANAGE_COMPENSATION = 'manage_compensation',
  MOVE_FUNDS = 'move_funds',
  MANAGE_BANK_ACCOUNTS = 'manage_bank_accounts',
  MANAGE_FISCAL_CREDENTIALS = 'manage_fiscal_credentials',
  RECONCILE_FISCAL_DOCUMENT = 'reconcile_fiscal_document',
}

/**
 * Mirrors `SINGLE_USE_SCOPES` on the server: a proof for these is spent by the action it
 * authorises, so two actions need two proofs and their prompts cannot be shared.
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
  StepUpScope.REBUILD_ANALYTICAL_VIEW,
  StepUpScope.MOVE_FUNDS,
  StepUpScope.MANAGE_BANK_ACCOUNTS,
  StepUpScope.MANAGE_FISCAL_CREDENTIALS,
  StepUpScope.RECONCILE_FISCAL_DOCUMENT,
]);

interface StepUpActionDefinition {
  /** The server route it protects, as the controller declares it. */
  readonly route: string;
  readonly scope: StepUpScope;
  /** The data a person needs to recognise THIS operation, not just its kind. */
  readonly shows: readonly string[];
}

/**
 * Every operation that asks for the password again, and what its window says (auditoría V-37).
 *
 * The window used to read «Protected action» for all of them. A name per scope would not have fixed
 * it either: `MOVE_FUNDS` covers paying a supplier and changing the account they are paid to. So the
 * table is by route: whoever raises the prompt, the window knows the operation from the request.
 *
 * `npm run verify:step-up-coverage` compares it with the server's controllers, both ways, and
 * requires a text in each language. The keys are `auth.step_up.action.<id>` and
 * `auth.step_up.detail.<name in shows>`.
 */
export const STEP_UP_ACTIONS = {
  // Your own account
  change_password: { route: 'POST auth/change-password', scope: StepUpScope.CHANGE_PASSWORD, shows: [] },
  change_email: { route: 'POST users/profile/email-change/request', scope: StepUpScope.CHANGE_EMAIL, shows: ['new_email'] },
  enable_2fa: { route: 'POST auth/2fa/enable', scope: StepUpScope.ENABLE_2FA, shows: [] },
  disable_2fa: { route: 'POST auth/2fa/disable', scope: StepUpScope.DISABLE_2FA, shows: [] },
  regenerate_backup_codes: { route: 'POST auth/2fa/backup-codes/generate', scope: StepUpScope.REGENERATE_BACKUP_CODES, shows: [] },
  register_passkey: { route: 'POST auth/webauthn/register/verify', scope: StepUpScope.REGISTER_PASSKEY, shows: [] },
  remove_passkey: { route: 'DELETE auth/webauthn/credentials/:id', scope: StepUpScope.REMOVE_PASSKEY, shows: ['passkey'] },
  revoke_session: { route: 'POST auth/sessions/:id/revoke', scope: StepUpScope.REVOKE_SESSION, shows: ['device'] },
  revoke_other_sessions: { route: 'POST auth/sessions/revoke-others', scope: StepUpScope.REVOKE_SESSION, shows: [] },
  reveal_session_origin: { route: 'GET auth/sessions/:id/origin', scope: StepUpScope.REVEAL_SESSION_ORIGIN, shows: [] },
  // Other people, their roles and their companies
  impersonate: { route: 'POST auth/impersonate', scope: StepUpScope.IMPERSONATE, shows: ['person'] },
  invite_user: { route: 'POST users/invite', scope: StepUpScope.MANAGE_USERS, shows: ['person', 'role'] },
  resend_invitation: { route: 'POST users/:id/resend-invitation', scope: StepUpScope.MANAGE_USERS, shows: ['person'] },
  edit_user: { route: 'PATCH users/:id', scope: StepUpScope.MANAGE_USERS, shows: ['person', 'role'] },
  delete_user: { route: 'DELETE users/:id', scope: StepUpScope.DELETE_ACCOUNT, shows: ['person'] },
  change_user_status: { route: 'PATCH users/:id/status', scope: StepUpScope.MANAGE_USER_STATUS, shows: [] },
  block_user: { route: 'POST users/:id/block-and-logout', scope: StepUpScope.MANAGE_USER_STATUS, shows: ['person'] },
  reset_user_password: { route: 'POST users/:id/reset-password', scope: StepUpScope.MANAGE_USER_CREDENTIALS, shows: ['person'] },
  force_logout: { route: 'POST users/:id/force-logout', scope: StepUpScope.MANAGE_USER_CREDENTIALS, shows: ['person'] },
  change_user_email: { route: 'POST users/:id/email-change', scope: StepUpScope.MANAGE_USER_CREDENTIALS, shows: [] },
  set_branch_access: { route: 'PUT organizations/branches/access/:userId', scope: StepUpScope.MANAGE_ROLES, shows: ['person'] },
  create_role: { route: 'POST roles', scope: StepUpScope.MANAGE_ROLES, shows: ['role'] },
  clone_role: { route: 'POST roles/clone/:id', scope: StepUpScope.MANAGE_ROLES, shows: ['role'] },
  edit_role: { route: 'PATCH roles/:id', scope: StepUpScope.MANAGE_ROLES, shows: ['role'] },
  delete_role: { route: 'DELETE roles/:id', scope: StepUpScope.MANAGE_ROLES, shows: ['role'] },
  create_subsidiary: { route: 'POST organizations/subsidiaries', scope: StepUpScope.MANAGE_ROLES, shows: ['company'] },
  link_subsidiary: { route: 'POST organizations/subsidiaries/link', scope: StepUpScope.MANAGE_ROLES, shows: ['company'] },
  edit_subsidiary: { route: 'PATCH organizations/subsidiaries/:subsidiaryId', scope: StepUpScope.MANAGE_ROLES, shows: ['company'] },
  grant_portal_account: { route: 'POST customer-portal/accounts', scope: StepUpScope.MANAGE_ROLES, shows: [] },
  create_identity_provider: { route: 'POST auth/sso/admin/providers', scope: StepUpScope.MANAGE_SSO, shows: ['identity_provider'] },
  edit_identity_provider: { route: 'PATCH auth/sso/admin/providers/:id', scope: StepUpScope.MANAGE_SSO, shows: ['identity_provider'] },
  delete_identity_provider: { route: 'DELETE auth/sso/admin/providers/:id', scope: StepUpScope.MANAGE_SSO, shows: ['identity_provider'] },
  add_sso_domain: { route: 'POST auth/sso/admin/domains', scope: StepUpScope.MANAGE_SSO, shows: ['domain'] },
  verify_sso_domain: { route: 'POST auth/sso/admin/domains/:id/verify', scope: StepUpScope.MANAGE_SSO, shows: ['domain'] },
  delete_sso_domain: { route: 'DELETE auth/sso/admin/domains/:id', scope: StepUpScope.MANAGE_SSO, shows: ['domain'] },
  // Money
  pay_suppliers: { route: 'POST accounts-payable/payments', scope: StepUpScope.MOVE_FUNDS, shows: ['amount', 'from_account', 'supplier'] },
  transfer_funds: { route: 'POST treasury/bank-transfers', scope: StepUpScope.MOVE_FUNDS, shows: ['amount', 'from_account', 'to_account'] },
  add_supplier_account: { route: 'POST suppliers/:id/bank-accounts', scope: StepUpScope.MOVE_FUNDS, shows: ['supplier', 'account_number'] },
  change_supplier_account: { route: 'PATCH suppliers/:id/bank-accounts/:accountId', scope: StepUpScope.MOVE_FUNDS, shows: ['supplier', 'account_number'] },
  remove_supplier_account: { route: 'DELETE suppliers/:id/bank-accounts/:accountId', scope: StepUpScope.MOVE_FUNDS, shows: ['supplier', 'account_number'] },
  edit_bank: { route: 'PATCH treasury/banks/:id', scope: StepUpScope.MANAGE_BANK_ACCOUNTS, shows: ['bank'] },
  create_bank_account: { route: 'POST treasury/bank-accounts', scope: StepUpScope.MANAGE_BANK_ACCOUNTS, shows: ['own_account', 'account_number'] },
  edit_bank_account: { route: 'PATCH treasury/bank-accounts/:id', scope: StepUpScope.MANAGE_BANK_ACCOUNTS, shows: ['own_account', 'account_number'] },
  change_plan: { route: 'POST payment/plan-change', scope: StepUpScope.MANAGE_PAYMENT, shows: ['plan'] },
  open_billing_portal: { route: 'POST payment/portal-session', scope: StepUpScope.MANAGE_PAYMENT, shows: [] },
  // Payroll and employees
  approve_payroll: { route: 'POST payroll/runs/:id/approve', scope: StepUpScope.APPROVE_PAYROLL, shows: ['period', 'net_pay', 'people'] },
  pay_payroll: { route: 'POST payroll/runs/:id/pay', scope: StepUpScope.APPROVE_PAYROLL, shows: ['period', 'net_pay', 'from_account'] },
  view_payroll_inputs: { route: 'GET payroll/runs/:id/inputs', scope: StepUpScope.VIEW_PAYROLL_DATA, shows: ['period'] },
  edit_payroll_inputs: { route: 'PUT payroll/runs/:id/inputs', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['period'] },
  view_payslips: { route: 'GET payroll/runs/:id/payslips', scope: StepUpScope.VIEW_PAYROLL_DATA, shows: ['period'] },
  set_payroll_contribution: { route: 'PUT payroll/parameters/contributions', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['parameter', 'effective_from'] },
  set_payroll_reference: { route: 'PUT payroll/parameters/references', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['parameter', 'effective_from'] },
  replace_tax_scale: { route: 'PUT payroll/parameters/tax-brackets', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['effective_from'] },
  set_company_parameter: { route: 'POST payroll/company-parameters', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['parameter', 'effective_from'] },
  toggle_company_parameter: { route: 'PATCH payroll/company-parameters/:id', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['parameter'] },
  view_employee_sensitive: { route: 'GET hcm/employees/:id/sensitive', scope: StepUpScope.VIEW_PAYROLL_DATA, shows: ['employee'] },
  create_employee: { route: 'POST hcm/employees', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['employee'] },
  change_payout_account: { route: 'PATCH hcm/employees/:id', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['employee'] },
  view_compensation: { route: 'GET hcm/employees/:id/compensation', scope: StepUpScope.VIEW_PAYROLL_DATA, shows: ['employee'] },
  add_compensation: { route: 'POST hcm/employees/:id/compensation', scope: StepUpScope.MANAGE_COMPENSATION, shows: ['employee', 'salary', 'effective_from'] },
  // Fiscal documents
  save_fiscal_credentials: { route: 'PUT einvoicing/regime/transmission', scope: StepUpScope.MANAGE_FISCAL_CREDENTIALS, shows: [] },
  change_fiscal_environment: { route: 'PUT einvoicing/regime/environment', scope: StepUpScope.MANAGE_FISCAL_CREDENTIALS, shows: ['environment'] },
  resume_fiscal_sending: { route: 'POST einvoicing/regime/authority/resume', scope: StepUpScope.MANAGE_FISCAL_CREDENTIALS, shows: [] },
  authorize_retransmission: { route: 'POST einvoicing/regime/submissions/:id/authorize-retransmission', scope: StepUpScope.RECONCILE_FISCAL_DOCUMENT, shows: ['document'] },
  record_authority_handle: { route: 'POST einvoicing/regime/submissions/:id/authority-handle', scope: StepUpScope.RECONCILE_FISCAL_DOCUMENT, shows: ['document', 'tracking'] },
  // The platform
  register_extension: { route: 'POST extensions', scope: StepUpScope.PUBLISH_EXTENSION, shows: ['extension'] },
  revoke_extension: { route: 'POST extensions/:name/revoke', scope: StepUpScope.PUBLISH_EXTENSION, shows: ['extension'] },
  rebuild_analytical_view: { route: 'POST analytical-reporting/synchronize-view', scope: StepUpScope.REBUILD_ANALYTICAL_VIEW, shows: [] },
} as const satisfies Record<string, StepUpActionDefinition>;

export type StepUpActionId = keyof typeof STEP_UP_ACTIONS;

/** The data an action shows, already formatted for reading. */
export type StepUpShown<A extends StepUpActionId> = {
  readonly [name in (typeof STEP_UP_ACTIONS)[A]['shows'][number]]: string | null | undefined;
};

/** What the person is about to authorise. */
export interface StepUpSubject {
  readonly action: StepUpActionId;
  readonly details: readonly { readonly name: string; readonly value: string }[];
}

/**
 * Names an operation and its data. The compiler asks for every datum the action declares; one that
 * is not known at that moment is passed as `null` and the window leaves it out.
 */
export function authorization<A extends StepUpActionId>(
  action: A,
  ...[shown]: (typeof STEP_UP_ACTIONS)[A]['shows'] extends readonly [] ? [] : [shown: StepUpShown<A>]
): StepUpSubject {
  const values = (shown ?? {}) as Readonly<Record<string, string | null | undefined>>;
  return {
    action,
    details: STEP_UP_ACTIONS[action].shows.flatMap((name) => {
      const value = values[name]?.trim();
      return value ? [{ name, value }] : [];
    }),
  };
}

const SUBJECT = new HttpContextToken<StepUpSubject | null>(() => null);

/** The same, attached to a request: the HTTP layer raises the prompt only if the server asks. */
export function authorizing<A extends StepUpActionId>(...args: Parameters<typeof authorization<A>>): { context: HttpContext } {
  return { context: new HttpContext().set(SUBJECT, authorization<A>(...args)) };
}

const ROUTES = (Object.entries(STEP_UP_ACTIONS) as [StepUpActionId, StepUpActionDefinition][]).map(([action, { route }]) => {
  const [method, path] = route.split(' ');
  return { action, method, segments: path.split('/') };
});

/** What a request does: what the screen said, or else what its route says. */
export function subjectOf(request: { method: string; url: string; context: HttpContext }, apiUrl: string): StepUpSubject | null {
  const said = request.context.get(SUBJECT);
  if (said) return said;
  const path = request.url.replace(apiUrl, '').split('?')[0].split('/').filter(Boolean);
  const matches = ROUTES.filter(
    ({ method, segments }) =>
      method === request.method &&
      segments.length === path.length &&
      segments.every((segment, index) => segment.startsWith(':') || segment === path[index]),
  );
  // `sessions/revoke-others/…` and `sessions/:id/…`: the literal one is the route.
  const literal = matches.sort((a, b) => wildcards(a.segments) - wildcards(b.segments))[0];
  return literal ? { action: literal.action, details: [] } : null;
}

const wildcards = (segments: readonly string[]) => segments.filter((segment) => segment.startsWith(':')).length;
