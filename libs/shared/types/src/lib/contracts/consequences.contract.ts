/**
 * What each action with consequences does before it happens (auditoría V-31).
 *
 * ## Three levels, decided here and nowhere else
 *
 * - `undo`: it can be taken back. It runs at once and the notice offers «Deshacer», which calls
 *   `undoneBy`. A question nobody needs trains people to accept without reading.
 * - `ask`: it cannot be taken back, or it leaves the company. The window says what will happen and
 *   its button names the action; `reason` is the least a written reason may measure (0: optional).
 * - With a password: the route is in the client's `STEP_UP_ACTIONS`. A scope that burns on use is
 *   already a question —its window names the operation and its data—; the reusable ones
 *   (`MANAGE_USERS`…) are not asked every time, so their actions are here as well, as `ask`.
 *
 * Whatever needs none of the three is in {@link NO_WARNING_NEEDED}, with the reason.
 *
 * ## How it holds
 *
 * The method that calls the route takes a `Consent<'id'>`, which only a surface that asked can make:
 * without it the client does not compile. `npm run verify:consequences` checks the rest: that no
 * client calls an acting route that is not declared here, that each declared route exists, and that
 * every language has its texts (`consequences.<id>.title|message|confirm`).
 */
export type ConsequenceTone = 'primary' | 'warning' | 'danger';

interface AskedConsequence {
  /** The server route, as its controller declares it. */
  readonly route: string;
  readonly level: 'ask';
  /** What the message names: the texts and the compiler ask for exactly these. */
  readonly shows: readonly string[];
  readonly tone?: ConsequenceTone;
  /** Asks why, too. The least the reason may measure; 0 when it may stay blank. */
  readonly reason?: number;
  /** Other sentences for the same action: `message_<variant>` instead of `message`. */
  readonly variants?: readonly string[];
  /**
   * The question is a window of its own, with data the catalogue's sentence cannot carry: the
   * entry an invoice will post, the recipients of a message. Its button makes the consent.
   */
  readonly window?: true;
}

interface UndoableConsequence {
  readonly route: string;
  readonly level: 'undo';
  /** The route «Deshacer» calls. */
  readonly undoneBy: string;
  readonly shows: readonly string[];
}

type Consequence = AskedConsequence | UndoableConsequence;

export const CONSEQUENCES = {
  // ── Sales ───────────────────────────────────────────────────────────────────────────────────
  issue_invoice: { route: 'POST invoices/:id/issue', level: 'ask', shows: [], window: true },
  discard_invoice_draft: { route: 'DELETE invoices/:id', level: 'ask', shows: ['number'], tone: 'danger' },
  issue_credit_note: { route: 'POST invoices/:id/credit-note', level: 'ask', shows: [], window: true },
  issue_debit_note: { route: 'POST invoices/:id/debit-note', level: 'ask', shows: [], window: true },
  void_invoice: { route: 'POST invoices/:id/cancel', level: 'ask', shows: [], window: true },
  void_with_credit_note: { route: 'POST invoices/:id/credit-note', level: 'ask', shows: ['number', 'why'], tone: 'danger', reason: 5 },
  reissue_rejected_invoice: { route: 'POST invoices/:id/rejection/reissue', level: 'ask', shows: [], window: true },
  annul_rejected_invoice: { route: 'POST invoices/:id/rejection/annul', level: 'ask', shows: ['number'], tone: 'danger', reason: 5, variants: ['reusable'] },
  withdraw_unsent_invoice: { route: 'POST invoices/:id/rejection/annul', level: 'ask', shows: ['number'], tone: 'danger', reason: 5 },
  email_invoice: { route: 'POST invoices/:id/send', level: 'ask', shows: [], window: true },
  void_customer_receipt: { route: 'POST customer-payments/:id/void', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  send_quote: { route: 'POST sales/quotes/:id/send', level: 'ask', shows: ['number'] },
  accept_quote: { route: 'POST sales/quotes/:id/accept', level: 'ask', shows: ['number'] },
  reject_quote: { route: 'POST sales/quotes/:id/reject', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  cancel_quote: { route: 'POST sales/quotes/:id/cancel', level: 'ask', shows: ['number'], tone: 'danger', reason: 0 },
  convert_quote: { route: 'POST sales/quotes/:id/convert-to-invoice', level: 'ask', shows: ['number'] },
  send_payment_reminder: { route: 'POST collections/invoices/:invoiceId/reminder/send', level: 'ask', shows: ['number', 'recipient'] },
  discard_reminder_draft: { route: 'DELETE collections/drafts/:id', level: 'undo', undoneBy: 'POST collections/invoices/:invoiceId/reminder/draft', shows: [] },
  delete_customer: { route: 'DELETE customers/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  void_till_sale: { route: 'POST pos/sales/:id/void', level: 'ask', shows: [], window: true },
  return_till_sale: { route: 'POST pos/sales/:id/returns', level: 'ask', shows: [], window: true },
  reissue_till_sale: { route: 'POST pos/sales/:id/rejection/reissue', level: 'ask', shows: [], window: true },
  close_till_shift: { route: 'POST pos/shifts/:id/close', level: 'ask', shows: [], window: true },
  open_till_drawer: { route: 'POST pos/shifts/:id/drawer-openings', level: 'ask', shows: [], window: true },

  // ── Purchasing ──────────────────────────────────────────────────────────────────────────────
  submit_requisition: { route: 'POST procurement/requisitions/:id/submit', level: 'undo', undoneBy: 'POST procurement/requisitions/:id/reopen', shows: ['number'] },
  approve_requisition: { route: 'POST procurement/requisitions/:id/approve', level: 'ask', shows: ['number', 'total'] },
  reject_requisition: { route: 'POST procurement/requisitions/:id/reject', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  reopen_requisition: { route: 'POST procurement/requisitions/:id/reopen', level: 'ask', shows: ['number'] },
  delete_requisition: { route: 'DELETE procurement/requisitions/:id', level: 'ask', shows: ['number'], tone: 'danger' },
  submit_order: { route: 'POST procurement/orders/:id/submit', level: 'undo', undoneBy: 'POST procurement/orders/:id/reopen', shows: ['number'] },
  approve_order: { route: 'POST procurement/orders/:id/approve', level: 'ask', shows: ['number', 'supplier', 'total'] },
  reject_order: { route: 'POST procurement/orders/:id/reject', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  withdraw_order: { route: 'POST procurement/orders/:id/reopen', level: 'ask', shows: ['number'] },
  send_order: { route: 'POST procurement/orders/:id/send', level: 'ask', shows: ['number', 'supplier'] },
  close_order: { route: 'POST procurement/orders/:id/close', level: 'ask', shows: ['number'], tone: 'warning', reason: 3 },
  cancel_order: { route: 'POST procurement/orders/:id/cancel', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  delete_order: { route: 'DELETE procurement/orders/:id', level: 'ask', shows: ['number'], tone: 'danger' },
  send_rfq: { route: 'POST procurement/rfqs/:id/send', level: 'ask', shows: ['number'] },
  cancel_rfq: { route: 'POST procurement/rfqs/:id/cancel', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  award_rfq: { route: 'POST procurement/rfqs/:id/award', level: 'ask', shows: ['supplier', 'total'] },
  award_dearer_rfq: { route: 'POST procurement/rfqs/:id/award', level: 'ask', shows: ['supplier', 'total'], reason: 3 },
  activate_agreement: { route: 'POST procurement/agreements/:id/activate', level: 'ask', shows: ['number'] },
  close_agreement: { route: 'POST procurement/agreements/:id/close', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  void_receipt: { route: 'POST procurement/receipts/:id/void', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  return_receipt: { route: 'POST procurement/receipts/:id/return', level: 'ask', shows: ['quantity', 'description'], tone: 'warning', reason: 3 },
  void_landed_cost: { route: 'POST procurement/landed-costs/:id/void', level: 'ask', shows: [], tone: 'danger', reason: 5 },
  run_replenishment: { route: 'POST procurement/replenishment-agent/run', level: 'ask', shows: [], variants: ['submits'] },
  delete_supplier: { route: 'DELETE suppliers/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  submit_supplier_bill: { route: 'POST accounts-payable/:id/submit-for-approval', level: 'ask', shows: ['number'] },
  release_match_hold: { route: 'POST accounts-payable/:id/release-match-hold', level: 'ask', shows: [], tone: 'warning', reason: 5 },
  reissue_self_issued_document: { route: 'POST accounts-payable/:id/fiscal-document/reissue', level: 'ask', shows: ['number'], reason: 3 },
  answer_received_document: { route: 'POST accounts-payable/received-documents/:id/answer', level: 'ask', shows: [], window: true },
  void_supplier_bill: { route: 'POST accounts-payable/:id/void', level: 'ask', shows: ['number'], tone: 'danger', reason: 10 },
  void_debit_note: { route: 'POST vendor-debit-notes/:id/void', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  void_supplier_payment: { route: 'POST vendor-payments/:id/void', level: 'ask', shows: ['number'], tone: 'danger', reason: 3 },
  approve_document: { route: 'POST approvals/inbox/:source/:id/approve', level: 'ask', shows: ['document', 'total'], variants: ['plain'] },
  reject_document: { route: 'POST approvals/inbox/:source/:id/reject', level: 'ask', shows: ['document'], tone: 'danger', reason: 3 },
  rotate_mailbox: { route: 'POST inbound-mail/mailboxes/:purpose/rotate', level: 'ask', shows: [], tone: 'danger' },
  dismiss_inbound_message: { route: 'POST inbound-mail/:purpose/messages/:id/dismiss', level: 'undo', undoneBy: 'POST inbound-mail/:purpose/messages/:id/restore', shows: [] },

  // ── Inventory ───────────────────────────────────────────────────────────────────────────────
  delete_product: { route: 'DELETE inventory/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_products: { route: 'DELETE inventory/:id', level: 'ask', shows: ['count'], tone: 'danger' },
  delete_product_category: { route: 'DELETE inventory/categories/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  quarantine_lot: { route: 'POST inventory/lots/:id/quarantine', level: 'ask', shows: ['code', 'product'], tone: 'warning', reason: 3 },
  release_lot: { route: 'POST inventory/lots/:id/release', level: 'ask', shows: ['code', 'product'], reason: 3 },
  recall_lot: { route: 'POST inventory/lots/:id/recall', level: 'ask', shows: ['code', 'product'], tone: 'danger', reason: 3 },
  post_adjustment: {
    route: 'POST inventory/adjustments/:id/post',
    level: 'ask',
    shows: ['number', 'lines', 'shortfall', 'surplus', 'revaluation', 'net'],
    tone: 'warning',
    variants: ['unknown'],
  },
  cancel_adjustment: { route: 'POST inventory/adjustments/:id/cancel', level: 'ask', shows: ['number'], tone: 'danger' },
  reverse_adjustment: { route: 'POST inventory/adjustments/:id/reverse', level: 'ask', shows: ['number'], tone: 'warning', reason: 3 },
  post_transfer: { route: 'POST inventory/transfers/:id/post', level: 'ask', shows: ['number', 'from', 'to'] },
  cancel_transfer: { route: 'POST inventory/transfers/:id/cancel', level: 'ask', shows: ['number'], tone: 'danger' },
  delete_warehouse: { route: 'DELETE wms/warehouses/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_unit: { route: 'DELETE units-of-measure/company/:id', level: 'ask', shows: ['name', 'symbol'], tone: 'danger' },
  delete_price_list: { route: 'DELETE price-lists/:id', level: 'ask', shows: ['name'], tone: 'danger' },

  // ── Money, taxes and banks ──────────────────────────────────────────────────────────────────
  delete_tax: { route: 'DELETE taxes/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_currency: { route: 'DELETE currencies/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_exchange_rate: { route: 'DELETE exchange-rates/:id', level: 'ask', shows: ['pair', 'date'], tone: 'danger' },
  delete_bank: { route: 'DELETE treasury/banks/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  match_safe_suggestions: { route: 'POST reconciliation/statements/:id/apply-safe', level: 'undo', undoneBy: 'POST reconciliation/statements/:id/unmatch', shows: ['count'] },
  apply_reconciliation_rules: { route: 'POST reconciliation/statements/:id/apply-rules', level: 'undo', undoneBy: 'POST reconciliation/statements/:id/unmatch', shows: ['count'] },
  undo_automatic_matches: { route: 'POST reconciliation/statements/:id/undo-automatic', level: 'ask', shows: [], tone: 'warning' },
  close_reconciliation: { route: 'POST reconciliation/statements/:id/close', level: 'ask', shows: ['from', 'to'] },
  reopen_reconciliation: { route: 'POST reconciliation/statements/:id/reopen', level: 'ask', shows: [], tone: 'warning', reason: 3 },
  unmatch_transaction: { route: 'DELETE reconciliation/matches/:id', level: 'ask', shows: [], tone: 'warning' },
  delete_tax_jurisdiction: { route: 'DELETE localization/tax-jurisdictions/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_withholding_regime: { route: 'DELETE localization/withholding-regimes/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  // Fiscal documents: with a password as well.
  deactivate_certificate: { route: 'DELETE einvoicing/certificates/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  submit_fiscal_document: { route: 'POST einvoicing/invoices/:invoiceId/submit', level: 'ask', shows: ['number', 'authority'] },
  resume_fiscal_sending: { route: 'POST einvoicing/regime/authority/resume', level: 'ask', shows: [], tone: 'warning' },
  authorize_retransmission: { route: 'POST einvoicing/regime/submissions/:id/authorize-retransmission', level: 'ask', shows: ['authority'], tone: 'danger', reason: 10 },
  replace_paper_document: { route: 'POST einvoicing/contingencies/replacements', level: 'ask', shows: ['number', 'authority'] },
  replace_paper_documents: { route: 'POST einvoicing/contingencies/:id/replacements', level: 'ask', shows: ['count', 'authority'] },
  reissue_paper_replacement: { route: 'POST einvoicing/contingencies/replacements/:submissionId/reissue', level: 'ask', shows: ['number', 'authority'], reason: 3 },
  end_contingency: { route: 'POST einvoicing/contingencies/:id/end', level: 'ask', shows: [], window: true },
  close_unused_numbers: { route: 'POST einvoicing/sequences/void', level: 'ask', shows: [], window: true },
  declare_numbers_again: { route: 'POST einvoicing/sequences/void', level: 'ask', shows: ['first', 'last', 'authority'] },
  stop_offline_till: { route: 'POST pos/offline-signing/devices/:id/revoke', level: 'ask', shows: [], window: true },
  retire_till_numbers: { route: 'POST pos/offline-signing/devices/:id/retire-numbers', level: 'ask', shows: [], window: true },
  record_authority_handle: { route: 'POST einvoicing/regime/submissions/:id/authority-handle', level: 'ask', shows: ['tracking'], reason: 10 },

  // ── People ──────────────────────────────────────────────────────────────────────────────────
  approve_payroll: { route: 'POST payroll/runs/:id/approve', level: 'ask', shows: [], tone: 'warning', variants: ['warnings'] },
  cancel_payroll: { route: 'POST payroll/runs/:id/cancel', level: 'ask', shows: [], tone: 'danger' },
  delete_payroll_concept: { route: 'DELETE payroll/concepts/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_employee: { route: 'DELETE hcm/employees/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_department: { route: 'DELETE hcm/departments/:id', level: 'ask', shows: ['name'], tone: 'danger' },

  // ── The company, its people and its settings ────────────────────────────────────────────────
  delete_user: { route: 'DELETE users/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  block_user: { route: 'POST users/:id/block-and-logout', level: 'ask', shows: ['name'], tone: 'danger' },
  resend_invitation: { route: 'POST users/:id/resend-invitation', level: 'ask', shows: ['name'] },
  reset_user_password: { route: 'POST users/:id/reset-password', level: 'ask', shows: ['name'], tone: 'warning' },
  force_logout: { route: 'POST users/:id/force-logout', level: 'ask', shows: ['name'], tone: 'warning' },
  impersonate_user: { route: 'POST auth/impersonate', level: 'ask', shows: ['name'], tone: 'warning' },
  withdraw_invitation: { route: 'DELETE invitations/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  decline_invitation: { route: 'POST invitations/:id/decline', level: 'ask', shows: ['company'], tone: 'danger' },
  remove_avatar: { route: 'DELETE users/profile/avatar', level: 'ask', shows: [], tone: 'danger' },
  delete_role: { route: 'DELETE roles/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_branch: { route: 'DELETE organizations/branches/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  remove_company_logo: { route: 'DELETE organizations/branding/logo', level: 'ask', shows: [], tone: 'danger' },
  reset_branding: { route: 'DELETE organizations/branding', level: 'ask', shows: [], tone: 'warning' },
  delete_approval_policy: { route: 'DELETE workflows/policies/:policyId', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_identity_provider: { route: 'DELETE auth/sso/admin/providers/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  delete_sso_domain: { route: 'DELETE auth/sso/admin/domains/:id', level: 'ask', shows: ['domain'], tone: 'danger' },
  revoke_api_key: { route: 'POST integrations/api-keys/:id/revoke', level: 'ask', shows: ['name'], tone: 'danger' },
  pause_webhook: { route: 'POST integrations/webhooks/:id/pause', level: 'undo', undoneBy: 'POST integrations/webhooks/:id/resume', shows: ['name'] },
  delete_webhook: { route: 'DELETE integrations/webhooks/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  revoke_extension: { route: 'POST extensions/:name/revoke', level: 'ask', shows: ['name'], tone: 'danger' },

  // ── Documents, processes and assistants ─────────────────────────────────────────────────────
  delete_file: { route: 'DELETE documents/:id', level: 'ask', shows: ['name'], tone: 'danger', variants: ['folder'] },
  publish_process: { route: 'POST workflow-engine/definitions/:id/publish', level: 'ask', shows: ['name', 'version'], variants: ['reactivate', 'restore'] },
  unpublish_process: { route: 'POST workflow-engine/definitions/:id/unpublish', level: 'ask', shows: ['name'], tone: 'warning' },
  delete_process: { route: 'DELETE workflow-engine/definitions/:id', level: 'ask', shows: ['name', 'version'], tone: 'danger', variants: ['draft'] },
  start_process: { route: 'POST workflow-engine/definitions/:id/start', level: 'ask', shows: [], window: true },
  cancel_process_run: { route: 'POST workflow-engine/instances/:id/cancel', level: 'ask', shows: [], tone: 'danger', reason: 3 },
  retry_process_run: { route: 'POST workflow-engine/instances/:id/retry', level: 'ask', shows: [] },
  answer_process_task: { route: 'POST workflow-engine/tasks/:id/complete', level: 'ask', shows: ['task', 'outcome'] },
  complete_process_task: { route: 'POST workflow-engine/tasks/:id/complete', level: 'ask', shows: [], window: true },
  delete_ai_conversation: { route: 'DELETE ai/copilot/conversations/:id', level: 'ask', shows: ['title'], tone: 'danger' },
  delete_ai_data: { route: 'DELETE ai/copilot/my-data', level: 'ask', shows: [], tone: 'danger' },
  disconnect_ai_agent: { route: 'DELETE mcp/oauth/grants/:id', level: 'ask', shows: ['name'], tone: 'danger' },
  judge_anomaly: { route: 'POST ai/anomalies/:id/feedback', level: 'undo', undoneBy: 'POST ai/anomalies/:id/reopen', shows: [] },
} as const satisfies Record<string, Consequence>;

type Table = typeof CONSEQUENCES;
export type ConsequenceId = keyof Table;
type WithLevel<L extends Consequence['level']> = { [K in ConsequenceId]: Table[K]['level'] extends L ? K : never }[ConsequenceId];

/** Actions that ask first. */
export type AskedId = WithLevel<'ask'>;
/** Actions that run at once and offer «Deshacer». */
export type UndoableId = WithLevel<'undo'>;
/** Asked in a window of its own, whose button gives the consent. */
export type WindowedId = { [K in AskedId]: Table[K] extends { readonly window: true } ? K : never }[AskedId];
/** Asked with the catalogue's sentence. */
export type WordedId = Exclude<AskedId, WindowedId>;
/** The action whose route «Deshacer» calls, when that route has a level of its own. */
export type UndoOf<A extends UndoableId> = {
  [K in ConsequenceId]: Table[K]['route'] extends Table[A]['undoneBy'] ? K : never;
}[ConsequenceId];

type ReasonOf<A extends ConsequenceId> = A extends ConsequenceId ? (Table[A] extends { readonly reason: number } ? string : undefined) : never;

declare const GIVEN: unique symbol;

/**
 * The proof that whoever presses knew what would happen: they were asked, or they were given the way
 * back. `shared/ui-consent` makes it, and nothing else does.
 */
export interface Consent<A extends ConsequenceId> {
  readonly action: A;
  /** What they wrote, when the catalogue's window asks why. */
  readonly reason: ReasonOf<A>;
  readonly [GIVEN]: true;
}

/** The names a message needs, each already formatted for reading. */
export type ConsequenceShown<A extends ConsequenceId> = { readonly [name in Table[A]['shows'][number]]: string | number };

export type ConsequenceVariant<A extends ConsequenceId> = Table[A] extends { readonly variants: readonly (infer V extends string)[] } ? V : never;

/** Routes that act and need no warning, and why. */
export const NO_WARNING_NEEDED: readonly { readonly why: string; readonly routes: readonly string[] }[] = [
  {
    why: 'Signing in, signing up and proving who you are: each step is what the person came to do, and nobody else is affected.',
    routes: [
      'POST auth/login', 'POST auth/logout', 'POST auth/refresh', 'POST auth/verify-2fa', 'POST auth/step-up',
      'POST auth/send-phone-otp', 'POST auth/verify-phone', 'POST auth/send-public-verification', 'POST auth/verify-public-code',
      'POST auth/confirm-email-magic-link', 'POST auth/sso/discover', 'POST auth/webauthn/login/options', 'POST auth/webauthn/login/verify',
      'POST auth/forgot-password', 'POST auth/reset-password', 'POST auth/unlock-account', 'POST auth/set-password-from-invitation',
      'POST auth/invitation/details', 'POST auth/desktop/start', 'POST auth/desktop/exchange', 'POST auth/desktop/approve',
      'POST auth/2fa/generate', 'POST auth/2fa/send-email-verification', 'POST auth/2fa/verify-email-verification',
      'POST users/profile/email-change/confirm', 'POST auth/stop-impersonation',
    ],
  },
  {
    why: 'The payment provider charges in its own window, which says what is bought and for how much; these open it or read its outcome.',
    routes: [
      'POST auth/register-checkout', 'POST auth/register-confirm', 'POST auth/add-company-checkout', 'POST payment/checkout/confirm',
      'POST payment/subscription/reconcile',
    ],
  },
  {
    why: 'Computes and shows; nothing is stored or sent.',
    routes: [
      'POST invoices/preview', 'POST invoices/:id/issue/preview', 'POST sales/quotes/preview', 'POST price-lists/resolve',
      'POST payroll/employees/:employeeId/severance/preview', 'POST workflow-engine/definitions/validate', 'POST datasheets/resolve-variables',
      'POST datasheets/import/data', 'POST reconciliation/column-mapping', 'POST data-transfer/datasets/:dataset/column-mapping',
      'POST accounts-payable/quote',
    ],
  },
  {
    why: 'The assistant proposes and the person decides: it writes a text, a reading or a figure on the screen, and changes no record.',
    routes: [
      'POST ai/copilot/conversations/:id/feedback', 'POST ai/products/from-image', 'POST ai/forecasts/runs', 'POST ai/cashflow/runs',
      'POST ai/anomalies/runs', 'POST ai/anomalies/:id/explain', 'POST ai/data-quality/duplicates/scan', 'POST invoices/:id/compose-message',
      'POST collections/invoices/:invoiceId/reminder/compose', 'POST accounts-payable/capture',
      'POST accounts-payable/received-documents/:id/suggestion', 'POST reconciliation/statements/:id/transactions/:transactionId/resolve',
    ],
  },
  {
    why: 'The card of a proposal is the question: it lists what will be written and its buttons confirm or discard it.',
    routes: ['POST ai/copilot/proposals/:id/confirm', 'POST ai/copilot/proposals/:id/reject'],
  },
  {
    why: 'Takes back a decision, or what the system did by itself; the same place offers it again.',
    routes: [
      'POST ai/anomalies/:id/reopen', 'POST ai/data-quality/duplicates/:id/decision', 'POST inbound-mail/:purpose/messages/:id/restore',
      'POST reconciliation/statements/:id/unmatch', 'POST integrations/webhooks/:id/resume',
    ],
  },
  {
    why: 'Creates the address mail will arrive at, where there was none: nothing is sent, and nothing is replaced.',
    routes: ['POST inbound-mail/mailboxes/:purpose'],
  },
  {
    why: 'What each person keeps for themselves: their notices, favourites, tabs, pinned charts and preferences.',
    routes: [
      'POST push/subscribe', 'POST notifications/:id/read', 'POST notifications/read-all', 'DELETE me/preferences/:key', 'DELETE me/favorites',
      'DELETE me/workspace', 'DELETE ai/copilot/charts/:id/pin',
    ],
  },
  {
    why: 'Creates a draft or a copy the person edits next, and can delete.',
    routes: [
      'POST sales/quotes/:id/duplicate', 'POST workflow-engine/definitions/:id/versions', 'POST workflow-engine/definitions/:id/duplicate',
      'POST procurement/orders/from-requisition/:requisitionId', 'POST procurement/agreements/:id/release', 'POST collections/invoices/:invoiceId/reminder/draft', 'POST documents/folders',
      'POST payroll/runs/:id/calculate',
    ],
  },
  {
    why: 'Saves what the person has just typed or chosen in a form that names it: the form is the question.',
    routes: [
      'POST users/invite', 'POST collections/activities', 'POST procurement/rfqs/:id/quotes', 'POST accounts-payable/:id/supplier-fiscal-number',
      'PATCH accounts-payable/:id/fiscal-attributes', 'PATCH documents/:id/rename', 'PATCH documents/:id/move', 'POST pos/shifts',
      'POST notifications/access-request', 'POST legal/market-waitlist', 'POST organizations/mail-settings/test',
      'POST reconciliation/statements/:id/transactions/:transactionId/categorize', 'POST reconciliation/transactions/:id/exclude', 'POST extensions/execute',
    ],
  },
  {
    why: 'Uploads a file to the document being edited, or asks for one to be prepared; it is removed from the same place.',
    routes: ['POST documents/upload', 'POST inventory/images', 'POST accounts-payable/attachments', 'POST data-transfer/exports'],
  },
  {
    why: 'The import shows what it read and what it will do before this last step.',
    routes: ['POST data-transfer/imports', 'POST exchange-rates/import', 'POST treasury/banks/reference-import'],
  },
  {
    why: 'The document was already issued and the system retries by itself: this only brings the next attempt forward.',
    routes: [
      'POST einvoicing/regime/submissions/:id/retry', 'POST einvoicing/invoices/:invoiceId/delivery/retry', 'POST inbound-mail/:purpose/messages/:id/retry',
      'POST accounts-payable/received-documents/:id/answer/resend', 'POST integrations/webhooks/:id/deliveries/:deliveryId/resend',
      'POST integrations/webhooks/:id/deliveries/resend-failed',
    ],
  },
  {
    why: 'Sends the company’s own address a message that says it is a test, and opens the log where it is seen to arrive.',
    routes: ['POST integrations/webhooks/:id/test'],
  },
  {
    why: 'The till does it by itself, with nobody pressing anything: what it needs to go on selling without the server.',
    routes: ['POST pos/offline-numbers/release', 'POST pos/offline-signing/kit'],
  },
  {
    why: 'Joining or changing company: the invitation says which one and with what role, and one can always go back.',
    routes: ['POST invitations/:id/accept', 'POST organizations/switch'],
  },
];
