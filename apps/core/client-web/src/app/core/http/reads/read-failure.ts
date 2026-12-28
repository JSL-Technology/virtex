import { HttpContext, HttpContextToken, HttpErrorResponse, HttpRequest } from '@angular/common/http';

/**
 * Why a read did not answer, as far as the person in front of the screen is concerned.
 *
 * - `denied`: the answer exists and this person may not have it. Asking again changes nothing.
 * - `offline`: the request never reached the server.
 * - `failed`: the server could not answer. Asking again may work.
 * - `absent`: there is no such thing. That IS an answer, and nothing is missing from the screen; it
 *   is kept only so that a record that does not exist is never explained as a lack of access.
 */
export type ReadFailureKind = 'denied' | 'offline' | 'failed' | 'absent';

export interface ReadFailure {
  /** The path that was read, without host, version or query: what identifies «the same read». */
  readonly resource: string;
  readonly kind: ReadFailureKind;
  readonly status: number;
}

/**
 * Reads that belong to the application around the screens, not to a screen: the session, the bell,
 * the bar at the bottom. When one of them fails, no window is missing anything.
 */
const AMBIENT = [
  // Not all of `/auth`: the sessions, the passkeys and the single sign-on are what a settings section
  // draws, and «no hay proveedores configurados» was read from here after a failure.
  /^\/auth\/session$/,
  /^\/auth\/webauthn\/register\/options$/,
  // Not how the person arranged a screen: that screen shows the usual arrangement, and says why.
  /^\/me\/(?!preferences\/)/,
  /^\/notifications\b/,
  /^\/push\b/,
  /^\/geo\b/,
  /^\/localization\/(countries|config)\b/,
  /^\/lifecycles\b/,
  /^\/organizations\/branding\b/,
  /^\/organizations\/branches\/mine\b/,
  /^\/accounting\/current-period\b/,
  /^\/ai\/(conversations|messages)\b/,
];

/** A read by the shell of something a screen also reads: the search box in the top bar. */
const AMBIENT_READ = new HttpContextToken<boolean>(() => false);

/** Marks a request as the shell's own: its failure is told where it was asked, not by a window. */
export const ambientRead = (): HttpContext => new HttpContext().set(AMBIENT_READ, true);

/** `https://api.example/api/v1/wms/warehouses?active=1` → `/wms/warehouses`. */
export function resourceOf(url: string): string {
  const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '').split(/[?#]/, 1)[0];
  return path.replace(/^\/?(api\/)?v\d+(?=\/)/, '').replace(/\/+$/, '') || '/';
}

/** A read whose answer a screen draws. A download is an action, and it reports its own failure. */
export function isScreenRead(request: HttpRequest<unknown>): boolean {
  if (request.method !== 'GET' || request.responseType !== 'json' || request.context.get(AMBIENT_READ)) return false;
  return !AMBIENT.some((pattern) => pattern.test(resourceOf(request.url)));
}

/**
 * The failure a response means, or `null` when it is an answer.
 *
 * A 401 belongs to the session, which either renews itself or asks the person to sign in.
 */
export function failureKindOf(error: unknown): ReadFailureKind | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  if (error.status === 401) return null;
  if (error.status === 403) return 'denied';
  if (error.status === 404) return 'absent';
  return error.status === 0 ? 'offline' : 'failed';
}

/**
 * What a resource is called on the screen, for the ones a screen reads beside its own subject.
 *
 * The names are the screens' own (`page_titles.*`), so a person can find the thing that is missing.
 * One without a name is not hidden: the message says a part is missing without saying which.
 */
const NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\/warehouses\b/, 'page_titles.warehouses'],
  [/^\/units-of-measure\b/, 'page_titles.units_of_measure'],
  [/^\/customers\b/, 'page_titles.customers'],
  [/^\/customer-payments\b/, 'page_titles.customer_receipts'],
  [/^\/suppliers\b/, 'page_titles.suppliers'],
  [/^\/inventory\/categories\b|^\/product-categories\b/, 'page_titles.categories'],
  [/^\/inventory\/(stock|lots|movements|reservations)\b/, 'page_titles.stock_on_hand'],
  [/^\/inventory\b/, 'page_titles.products'],
  [/^\/price-lists\b/, 'page_titles.price_lists'],
  [/^\/taxes\b/, 'page_titles.taxes'],
  [/^\/currencies\/rates\b|^\/exchange-rates\b/, 'page_titles.exchange_rates'],
  [/^\/currencies\b/, 'page_titles.currencies'],
  [/^\/treasury\/bank-accounts\b/, 'treasury.bank_accounts'],
  [/^\/treasury\/payment-methods\b/, 'page_titles.payment_methods'],
  [/^\/payment-terms\b|^\/accounting\/payment-terms\b/, 'page_titles.payment_terms'],
  [/^\/treasury\b/, 'page_titles.treasury'],
  [/^\/dimensions\b/, 'page_titles.dimensions'],
  [/^\/chart-of-accounts\b/, 'page_titles.chart_of_accounts'],
  [/^\/journals\b/, 'page_titles.journals'],
  [/^\/ledgers\b/, 'page_titles.ledgers'],
  [/^\/accounting\/periods\b/, 'page_titles.accounting_periods'],
  [/^\/invoices\b/, 'page_titles.invoices'],
  [/^\/sales\/quotes\b/, 'page_titles.quotes'],
  [/^\/procurement\/purchase-orders\b/, 'page_titles.purchase_orders'],
  [/^\/procurement\/requisitions\b/, 'page_titles.purchase_requisitions'],
  [/^\/procurement\/receipts\b|^\/procurement\/goods-receipts\b/, 'page_titles.goods_receipts'],
  [/^\/hcm\/employees\b/, 'page_titles.employees'],
  [/^\/hcm\/departments\b/, 'page_titles.departments'],
  [/^\/payroll\b/, 'page_titles.payroll_runs'],
  [/^\/me\/preferences\b/, 'window_reads.own_arrangement'],
];

export function resourceNameKey(resource: string): string | null {
  return NAMES.find(([pattern]) => pattern.test(resource))?.[1] ?? null;
}
