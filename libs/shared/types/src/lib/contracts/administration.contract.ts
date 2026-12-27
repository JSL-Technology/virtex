/** What the settings, the plan and who may sign in can be. */

/** Whether a person can sign in, and if not, why. */
export enum UserStatus {
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  ARCHIVED = 'ARCHIVED',
  BLOCKED = 'BLOCKED',
}
export type UserStatusValue = `${UserStatus}`;

/** The roles every company is opened with. A company's own have the names it gave them. */
export enum RoleEnum {
  ADMINISTRATOR = 'ADMINISTRATOR',
  MEMBER = 'MEMBER',
  SELLER = 'SELLER',
  ACCOUNTANT = 'ACCOUNTANT',
}

/** What the audit trail says somebody did. */
export enum ActionType {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
  LOGIN = 'LOGIN',
  LOGOUT = 'LOGOUT',
  LOGIN_FAILED = 'LOGIN_FAILED',
  REFRESH = 'REFRESH',
  IMPERSONATE = 'IMPERSONATE',
  /**
   * Somebody looked at financial data.
   *
   * There was no way to express this, so there was no audit of access to financial information at
   * all — only of changes to it. In an accounting product that is half the requirement: who read
   * the payroll journal, who opened the ledger of a subsidiary they do not work on, who pulled the
   * customer list the week before resigning. None of it left a trace.
   *
   * Recorded only where a decorator asks for it, never on every GET: an audit trail that logs
   * every list refresh is one nobody can read.
   */
  READ = 'READ',
  /**
   * Financial data left the system — a CSV, a PDF, a fiscal return file.
   *
   * Distinguished from `READ` because it is a different event to an auditor and to a data
   * protection officer: reading a report is looking at it on screen; exporting it is taking a copy
   * away, and the copy outlives every access control this product has.
   */
  EXPORT = 'EXPORT',
}
export type ActionTypeValue = `${ActionType}`;

/**
 * Which credential the server will accept to re-authenticate this account.
 *
 * `sso` is the case that used to be reported as `none`: an account with no local password and no
 * TOTP secret is not un-verifiable, it is verifiable somewhere else.
 */
export const STEP_UP_FACTORS = ['otp', 'password', 'sso', 'none'] as const;
export type StepUpFactor = (typeof STEP_UP_FACTORS)[number];

/** What can be made to wait for somebody's approval. */
export enum DocumentTypeForApproval {
  VENDOR_BILL = 'VENDOR_BILL',
  PAYMENT_BATCH = 'PAYMENT_BATCH',
  JOURNAL_ENTRY = 'JOURNAL_ENTRY',
  PERIOD_REOPENING = 'PERIOD_REOPENING',
  AUDIT_ADJUSTMENT = 'AUDIT_ADJUSTMENT',
}
export type DocumentTypeForApprovalValue = `${DocumentTypeForApproval}`;

/**
 * What a posting past its budget line does, per company (`OrganizationSettings.budgetControlMode`).
 *
 * - `block`: refused, and the person posting is told why. The default: it is what the control did
 *   before it could be configured, and loosening a control is a decision, not a default.
 * - `warn`: posted, and whoever looks after budgets is told (`BUDGET_EXCEEDED`).
 * - `none`: posted; the budget only measures, in the variance report.
 */
export const BUDGET_CONTROL_MODES = ['block', 'warn', 'none'] as const;
export type BudgetControlMode = (typeof BUDGET_CONTROL_MODES)[number];

/** The typefaces the client can draw. Anything else would fall back silently to the default. */
export const BRANDING_FONTS = [
  'Inter',
  'Roboto Slab',
  'Source Code Pro',
  'Lato',
  'Montserrat',
  'Merriweather',
  'Poppins',
  'Roboto',
  'Open Sans',
  'Playfair Display',
  'Nunito',
] as const;
export type BrandingFont = (typeof BRANDING_FONTS)[number];

/**
 * Who manages a subscription: the payment provider; the platform itself (a plan granted, a trial,
 * a subscription recorded before the provider was connected), with no card to change; or the
 * parent company it is billed through, whose billing this company can see but not manage.
 */
export const BILLING_MANAGERS = ['provider', 'platform', 'parent_organization'] as const;
export type BillingManager = (typeof BILLING_MANAGERS)[number];

/**
 * How often a subscription is charged.
 *
 * `Plan.annualPriceId` existed on the entity from the beginning and was never written, never read
 * and never offered, so every customer was billed monthly whatever the product said. Making the
 * period an explicit value — rather than "whichever price id happened to be non-null" — is what
 * lets the signup, the in-app upgrade and the boot-time price verification agree on what is being
 * charged.
 */
export const BILLING_PERIODS = ['monthly', 'annual'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

/** Whether what a plan allows is counted afresh every month, or once and for all. */
export enum QuotaPeriod {
  LIFETIME = 'lifetime',
  MONTHLY = 'monthly',
}
export type QuotaPeriodValue = `${QuotaPeriod}`;

/** Whether an extension runs, was turned off, or was withdrawn. */
export enum PluginStatus {
  ACTIVE = 'ACTIVE',
  DISABLED = 'DISABLED',
  REVOKED = 'REVOKED',
}
export type PluginStatusValue = `${PluginStatus}`;

/** Who publishes an extension. */
export const PLUGIN_PUBLISHERS = ['platform', 'organization', 'third_party'] as const;
export type PluginPublisher = (typeof PLUGIN_PUBLISHERS)[number];

/** `OWNER_WITHOUT_ACCESS`: live, but it stands for someone who no longer works in this company. */
export const API_KEY_STATUSES = ['ACTIVE', 'EXPIRED', 'REVOKED', 'OWNER_WITHOUT_ACCESS'] as const;
export type ApiKeyStatus = (typeof API_KEY_STATUSES)[number];

/**
 * Whether events are sent to an address: they are, a person paused them, or the platform gave up on
 * it.
 */
export enum WebhookEndpointStatus {
  ACTIVE = 'ACTIVE',
  /** Stopped by a person. Its events are kept, and go out when it is resumed. */
  PAUSED = 'PAUSED',
  /** Stopped by the product, because the server stopped taking them. */
  DISABLED = 'DISABLED',
}
export type WebhookEndpointStatusValue = `${WebhookEndpointStatus}`;

/** Why the platform gave up on an address: it said it was gone, or it never answered. */
export enum WebhookDisabledReason {
  /** The server answered 410: that address is gone for good. */
  GONE = 'GONE',
  /** Nothing got through for as long as a delivery is retried. */
  UNREACHABLE = 'UNREACHABLE',
}
export type WebhookDisabledReasonValue = `${WebhookDisabledReason}`;

/** What became of one event sent to an address. */
export enum WebhookDeliveryStatus {
  PENDING = 'PENDING',
  DELIVERED = 'DELIVERED',
  /** Retried for as long as it is worth it, without an answer that took it. */
  FAILED = 'FAILED',
}
export type WebhookDeliveryStatusValue = `${WebhookDeliveryStatus}`;

/**
 * Mail a company receives at one of its Virtex addresses, handed to the module that owns its
 * purpose: supplier bills to Purchases, customer orders to Sales.
 *
 * The inbound-mail module receives, authenticates, stores and queues each message; it knows no
 * domain. A domain registers a handler for its purpose and turns the message into drafts — never
 * into anything posted, sent or paid: what arrives by mail is written by someone outside the
 * company, so a person reviews it before it counts.
 */
export const INBOUND_MAIL_PURPOSES = ['BILLS', 'ORDERS'] as const;
export type InboundMailPurpose = (typeof INBOUND_MAIL_PURPOSES)[number];

/** What became of an e-mail the company received at one of its addresses. */
export const INBOUND_MESSAGE_STATUSES = [
  'RECEIVED',
  'PROCESSING',
  'PROCESSED',
  'NEEDS_REVIEW',
  'REJECTED',
  'FAILED',
  'DISMISSED',
] as const;
export type InboundMessageStatus = (typeof INBOUND_MESSAGE_STATUSES)[number];

/** What a connected agent may do: read, and prepare drafts for a person to confirm. */
export const MCP_SCOPES = ['erp:read', 'erp:draft'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** Whether a company may be opened in the market today. */
export const MARKET_STATUSES = ['available', 'preview'] as const;
export type MarketStatus = (typeof MARKET_STATUSES)[number];

/** Whether a till's shift is still open. */
export enum PosShiftStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}
export type PosShiftStatusValue = `${PosShiftStatus}`;

/** Whether a sale of the till stands or was cancelled. */
export enum PosSaleStatus {
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
}
export type PosSaleStatusValue = `${PosSaleStatus}`;

/** Why no sale can carry the receipt its market requires (`PosFiscalReceipt.blocker`). */
export const POS_RECEIPT_BLOCKERS = ['issuer_tax_id', 'fiscal_attributes', 'no_range'] as const;
export type PosReceiptBlocker = (typeof POS_RECEIPT_BLOCKERS)[number];

/** How running an extension ended. */
export const EXTENSION_RUN_STATUSES = ['success', 'execution_failed'] as const;
export type ExtensionRunStatus = (typeof EXTENSION_RUN_STATUSES)[number];

/** What the search in the header looks among, each a group of its own in what it finds. */
export const SEARCH_GROUPS = ['Invoices', 'Products', 'Customers'] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

/**
 * Where a subscription stands, as the product acts on it. One definition, read by the entitlement
 * guard, by the plan change, by every adapter that records what the provider says and by the billing screen.
 */
export const SubscriptionStanding = {
  /** In force: the tenant is entitled, and the plan the subscription bills is the tenant's plan. */
  IN_FORCE: new Set<string>(['active', 'trialing', 'past_due']),
  /**
   * Exists at the provider and still owes something — a first payment, an unpaid renewal, a trial
   * that ended without a payment method. It is settled before it can change; buying a second
   * subscription beside it would bill the customer twice.
   */
  UNSETTLED: new Set<string>(['incomplete', 'unpaid', 'paused']),
  /** The customer is in good standing: an open dunning window closes. */
  GOOD_STANDING: new Set<string>(['active', 'trialing']),
  /** A charge failed: it opens the dunning window when none is running. */
  IN_ARREARS: new Set<string>(['past_due', 'unpaid']),
} as const;

/** Where a background job stands, as the queue tells it. */
export const JOB_STATES = ['waiting', 'active', 'completed', 'failed', 'delayed', 'unknown'] as const;
export type JobState = (typeof JOB_STATES)[number];
