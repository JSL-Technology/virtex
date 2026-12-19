import { FormatService, translateOrLiteral } from '@virtex/shared/ui-i18n';
import { Injectable, inject, isDevMode } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import {
  VirtexTranslateStore,
  errorCodeOf,
  errorParamsOf,
  resolveErrorKey,
} from '@virtex/shared/ui-i18n';

/**
 * Turns any HTTP failure into a sentence in the reader's language.
 *
 * ## The contract this reads
 *
 * The API answers a failure with names, never prose:
 *
 *     { statusCode, code, messageKey, params, fieldErrors?, timestamp, path }
 *
 * `code` is a stable machine identifier the client may branch on — a two-factor challenge and a
 * blocked account are both 401 and lead to different screens. `messageKey` and `params` are the
 * catalogue entry for the wording. Nothing in the payload is a sentence, which is the point: the
 * screen knows the context a sentence needs and the server does not.
 *
 * ## What it replaces
 *
 * The server used to send `message` already translated, and this service forwarded it when it had
 * nothing better — so the API carried UI prose, and the same failure was worded in two places. 57
 * keys were defined in both catalogues, 23 of them differently, and which sentence a reader saw
 * depended on whether the lookup here found the key before falling through to the server's text.
 * There is now one definition per key in `libs/shared/locales`, and only the client renders it.
 *
 * ## Resolution order
 *
 *  1. `errors.<code>` — wording chosen for a code the product handles specially. Tried first
 *     because it is the deliberate one.
 *  2. `messageKey` — the specific domain message the server named.
 *  3. `errors.http_<status>` — the generic sentence for the status class.
 *  4. `errors.unexpected`.
 *
 * A raw string from the server is never rendered, and neither is anything from a 5xx: those
 * messages are written for an operator, and a stack fragment or a constraint name reaching the
 * browser is an information-disclosure defect (OWASP ASVS V7.4.1, CWE-209).
 */

/** One field's failure, as the API names it. */
export interface FieldError {
  property: string;
  key: string;
  params?: Record<string, unknown>;
}

/** What a caller catches: identifiers plus the sentence already resolved for display. */
export interface AppError {
  status: number;
  code: string | null;
  message: string;
  /**
   * The catalogue key this failure resolved to.
   *
   * Carried alongside the rendered sentence because a call site that has to BRANCH on which
   * failure happened cannot do it on `message`: that string is translated, so the branch would
   * break the first time somebody switched language or reworded the catalogue. `message` is for
   * showing, this is for deciding.
   *
   * The reset-password page is the case that needed it: the server answers
   * `auth.2_fa_verification_required` when an account has a second factor, and the page turns
   * that into a prompt for the code rather than an error.
   */
  messageKey: string;
  /** Per-field messages, already translated, keyed by the field's dotted path. */
  fieldErrors: Record<string, string[]>;
  /**
   * The parameters the server sent with the key, catalogue keys already rendered.
   *
   * Carried so a screen that stores the KEY (to re-render on a language switch) can render it with
   * its values too — a locked account's minutes remaining, an SMS limit's wait.
   */
  params?: Record<string, unknown>;
  /**
   * How long to wait before retrying, in seconds, when the server said (QA M-14, A-10).
   *
   * From the payload's `params.retryAfterSeconds` when the API states it, else from the
   * `Retry-After` header the throttler sends with every 429. "Too many attempts" without a wait
   * leaves the reader retrying into the same wall.
   */
  retryAfterSeconds?: number | null;
}

interface ErrorBody {
  code?: unknown;
  error?: unknown;
  messageKey?: unknown;
  params?: unknown;
  fieldErrors?: unknown;
}

@Injectable({ providedIn: 'root' })
export class ErrorHandlerService {
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly store = inject(VirtexTranslateStore);

  handleError(operation: string, error: HttpErrorResponse): Observable<never> {
    const described = this.describe(error);

    if (isDevMode()) {
      // Status, code and key only. The body can carry a customer's data, and a console log is the
      // easiest place to leak it from.
      console.error(`[http] ${operation} failed`, {
        status: described.status,
        code: described.code,
      });
    }

    return throwError(() => described);
  }

  /** Everything a caller needs about a failure, for the call sites that catch it themselves. */
  describe(error: HttpErrorResponse | AppError): AppError {
    // Already described — `AuthService` and others rethrow the AppError from `handleError`.
    if (isAppError(error)) return error;
    return {
      status: error?.status ?? 0,
      code: this.extractCode(error),
      message: this.resolveMessage(error),
      messageKey: this.keyFor(error),
      fieldErrors: this.resolveFieldErrors(error),
      params: this.paramsFor(error),
      retryAfterSeconds: retryAfterOf(error),
    };
  }

  /** The sentence alone, for a call site that only needs to show something. */
  messageFor(error: HttpErrorResponse | AppError): string {
    if (isAppError(error)) return error.message;
    return this.resolveMessage(error);
  }

  /**
   * The catalogue KEY a failure resolves to, for a call site that stores it and lets the template
   * translate.
   *
   * Preferred over {@link messageFor} wherever the message is held in state: a key re-renders in
   * the new language when the reader switches, and a resolved sentence does not. Same order as
   * {@link resolveMessage}.
   */
  keyFor(error: HttpErrorResponse | AppError): string {
    // An error already described carries its key. Re-resolving it as if it were the raw response
    // found no body, fell back to the status and told a mistyped password "your session expired"
    // (QA M-12): `AuthService.login` rethrows the described error, not the HttpErrorResponse.
    if (isAppError(error)) return error.messageKey;
    return resolveErrorKey(error, (key) => this.has(key));
  }

  /**
   * Whether the loaded catalogue can actually render a key.
   *
   * This used to ask `instant(key) !== key`, which is the documented `@ngx-translate` behaviour —
   * and is wrong here, because this product replaces that behaviour. `VirtexMissingTranslationHandler`
   * returns `[[key]]` in development and a humanised last segment in production, and neither of
   * those equals the key. So the check answered "yes, I can render it" for every key that does not
   * exist, the resolution order below it never reached steps 2 to 4, and the first candidate won
   * whether or not the catalogue held it. A cashier shown `[[errors.internal_error]]` was seeing
   * exactly that: a key the catalogue does not define, accepted by a check that could not fail.
   *
   * `VirtexTranslateStore.hasKey` asks the funnel every lookup already passes through — the pipe,
   * the directive, `instant`, `get` and the fallback-language retry all reach it — so the check and
   * the later render walk the same normalisation and cannot disagree about what exists.
   */
  private has(key: string): boolean {
    for (const language of [this.translate.getCurrentLang(), this.translate.getFallbackLang()]) {
      if (!language) continue;
      if (this.store.hasKey(language, key)) return true;
    }
    return false;
  }

  /**
   * The stable identifier the API sends alongside the message key.
   *
   * `code` is what the domain exceptions set; `error` is where a default NestJS filter puts its
   * own. Both are read because both are on the wire. A reason phrase ("Bad Request") is a status
   * name rather than a domain code, so requiring the screaming-snake shape keeps it out.
   */
  private extractCode(error: HttpErrorResponse): string | null {
    return errorCodeOf(error);
  }

  private resolveMessage(error: HttpErrorResponse): string {
    return this.translate.instant(this.keyFor(error), this.paramsFor(error));
  }

  /**
   * The failure's parameters, with the ones that are catalogue keys rendered.
   *
   * A refused delete names what is in the way as `dependents: [{ label, count }]`, where `label` is
   * a key ("invoices.plural") rather than a word, because the server does not write prose. It is
   * joined here into `summary` — "2 facturas, 1 cobro" — so the sentence can say what blocks the
   * delete in the reader's language (QA C-03).
   */
  private paramsFor(error: HttpErrorResponse): Record<string, unknown> {
    const params = { ...errorParamsOf(error) };
    const dependents = params['dependents'];
    if (Array.isArray(dependents)) {
      params['summary'] = dependents
        .filter((d): d is { label: string; count: number } =>
          !!d && typeof d.label === 'string' && typeof d.count === 'number')
        .map((d) => `${this.translate.instant(d.label)}: ${d.count}`)
        .join(', ');
    }
    // A list of catalogue keys — what is missing before invoicing, for instance — read as one
    // phrase in the reader's language. The server sends keys, never prose (QA A-17).
    for (const [name, value] of Object.entries(params)) {
      if (name !== 'dependents' && Array.isArray(value) && value.every((item) => typeof item === 'string')) {
        params[name] = (value as string[]).map((item) => translateOrLiteral(this.translate, item)).join('; ');
      } else if (isNestedMessage(value)) {
        // A message that cites another one — a return the authority does not ask for, and why its
        // file could not be built anyway (QA-13) — gets that one worded here, in the same language.
        params[name] = this.translate.instant(value.messageKey, this.format.localizeParams({ ...(value.params ?? {}) }));
      }
    }
    // Quantities and calendar dates as the reader writes them: «hay 18,75», «(30/10/2026)».
    return this.format.localizeParams(params);
  }

  /**
   * Per-field messages, grouped by the field they belong to.
   *
   * A form that failed three rules needs them per input, not concatenated: the old shape was a flat
   * array of sentences with nothing saying which field each described, and the forms were matching
   * them up by position.
   */
  private resolveFieldErrors(error: HttpErrorResponse): Record<string, string[]> {
    const raw = (error?.error as ErrorBody | null | undefined)?.fieldErrors;
    if (!Array.isArray(raw)) return {};

    const out: Record<string, string[]> = {};
    for (const entry of raw as FieldError[]) {
      if (!entry || typeof entry.key !== 'string') continue;
      const params = { ...(entry.params ?? {}) };
      // `property` carries the field's own label KEY, so it is translated before interpolation —
      // otherwise the sentence reads "validation.fields.tax_id is required".
      // A label key when the API has one, otherwise the field already said in words: shown as it
      // is. `instant` on a non-key returned «[[taxRate]]» (QA A-17).
      if (typeof params['property'] === 'string') {
        params['property'] = translateOrLiteral(this.translate, params['property'] as string);
      }
      const message = this.translate.instant(entry.key, params);
      const field = entry.property || '_';
      (out[field] ??= []).push(message);
    }
    return out;
  }

}

/**
 * Seconds to wait before retrying, from the error payload or the `Retry-After` header.
 *
 * `Retry-After` may be a number of seconds or an HTTP date (RFC 9110 §10.2.3); both are read.
 */
export function retryAfterOf(error: HttpErrorResponse | AppError | null | undefined): number | null {
  if (!error) return null;
  if (isAppError(error)) return error.retryAfterSeconds ?? null;
  const fromBody = Number(errorParamsOf(error)['retryAfterSeconds']);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
  const header = error.headers?.get?.('Retry-After');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - Date.now()) / 1000)) : null;
}

/** An error `ErrorHandlerService.handleError` has already described and rethrown. */
export function isAppError(value: unknown): value is AppError {
  return (
    !!value &&
    typeof value === 'object' &&
    !(value instanceof HttpErrorResponse) &&
    typeof (value as AppError).messageKey === 'string' &&
    typeof (value as AppError).status === 'number' &&
    'fieldErrors' in (value as object)
  );
}

/** A parameter that is itself a message: `{ messageKey, params }`, as the server names one. */
function isNestedMessage(value: unknown): value is { messageKey: string; params?: Record<string, unknown> } {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as { messageKey?: unknown }).messageKey === 'string' &&
    ((value as { params?: unknown }).params === undefined ||
      (typeof (value as { params?: unknown }).params === 'object' && (value as { params?: unknown }).params !== null))
  );
}
