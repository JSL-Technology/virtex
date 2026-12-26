import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { STATUS_CODES as STATUS_TITLES } from 'node:http';
import { EntityNotFoundError, QueryFailedError } from 'typeorm';
import { I18nService } from './i18n.service';
import { isLocalizedError } from './localized.exception';
import { composeKey } from '@virtex/shared/types';
import { currentLanguage } from './request-locale';
import { fieldLabel, fieldLabelKey } from './validation-messages';
import { databaseFailures, isPoolAcquireTimeout } from '../shared/observability/data-access-metrics';
import { FieldProblem, PROBLEM_MEDIA_TYPE, ProblemDetails, isPublicApiPath } from '../common/public-api/problem-details';

/**
 * The single place an error becomes a sentence.
 *
 * Runs last in the filter chain (registered first — Nest applies global filters in reverse), so
 * everything that has not been handled more specifically passes through here and comes out with:
 *
 *     { statusCode, code, message, timestamp, path }
 *
 * — `code` stable and machine-readable, `message` in the reader's language.
 *
 * ## Three kinds of thing arrive here
 *
 * 1. **`LocalizedException`** — a key and its parameters. Translated. The intended path.
 * 2. **A plain `HttpException`** — Nest's own (`ValidationPipe`, `ThrottlerGuard`,
 *    `JwtAuthGuard`) plus the exception classes not yet migrated. Its message is passed through
 *    when it is a sentence, and translated when it happens to name a key the catalogue has;
 *    a generic per-status message is used when it is a bare reason phrase such as
 *    "Unauthorized", which is not something to show anybody.
 * 3. **A TypeORM error** — a unique or foreign-key violation, or a missing entity. Mapped to the
 *    right status and a translated sentence, never to the driver's own text.
 * 4. **Anything else** — a bug. Logged with its stack, answered with a translated generic
 *    message and NOTHING from the original. A stack trace, a SQL fragment or an internal path
 *    reaching the browser is an information-disclosure defect (OWASP ASVS V7.4.1; CWE-209),
 *    and the previous filter shipped `'Error interno del servidor'` as a Spanish literal anyway.
 *
 * ## Why the TypeORM handling lives here rather than in its own filter
 *
 * It had its own, `TypeOrmExceptionFilter`, applied with `@UseFilters` on exactly two of the
 * sixty controllers — so a unique-constraint violation anywhere else came back as a raw 500 with
 * the driver's message in it. Two filters also raise a question about which one wins that has to
 * be re-answered every time either changes. One `@Catch()` filter that branches internally has
 * neither problem.
 */
/**
 * What every failure is reduced to before it is serialised.
 *
 * `messageKey` and `params`, never a sentence: the reader's screen knows the context a sentence
 * needs and the server does not. `code` stays a machine identifier, SCREAMING_SNAKE, because the
 * client branches on it — a two-factor challenge and a blocked account both come back 401 and lead
 * to different screens.
 */
interface Described {
  status: number;
  code: string;
  messageKey: string;
  params: Record<string, unknown>;
  extra: Record<string, unknown>;
}

@Catch()
export class I18nExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(I18nExceptionFilter.name);

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly i18n: I18nService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest();

    const { status, code, messageKey, params, extra } = this.describe(exception);

    const where = `${request?.method ?? '?'} ${httpAdapter.getRequestUrl(request) ?? '?'}`;

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${where} -> ${status} ${code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else if (status >= HttpStatus.BAD_REQUEST) {
      /**
       * A refusal the operator can see afterwards.
       *
       * Client errors were not recorded at all, so a refusal existed in exactly one place — the
       * response — and only for as long as somebody had it on screen. "Customers say the link in
       * the email is broken" was unanswerable: nothing on the server had ever mentioned it.
       *
       * `debug`, not `warn`: an expired token is a 401 on a perfectly healthy system, and a line
       * per such request at warning level trains an operator to ignore the log. This is the
       * detail you switch on while you are looking for something.
       */
      this.logger.debug(`${where} -> ${status} ${code}`);
    }

    const retryAfter = (extra as { retryAfterSeconds?: number }).retryAfterSeconds;
    if (retryAfter) httpAdapter.setHeader(ctx.getResponse(), 'Retry-After', String(retryAfter));
    const path = httpAdapter.getRequestUrl(request) ?? '';
    if (isPublicApiPath(path)) {
      httpAdapter.setHeader(ctx.getResponse(), 'content-type', PROBLEM_MEDIA_TYPE);
      httpAdapter.reply(ctx.getResponse(), this.problemOf({ status, code, messageKey, params, extra }, path, String(request?.id ?? '')), status);
      return;
    }

    httpAdapter.reply(
      ctx.getResponse(),
      {
        statusCode: status,
        code,
        messageKey,
        params,
        ...extra,
        timestamp: new Date().toISOString(),
        path: httpAdapter.getRequestUrl(request),
      },
      status,
    );
  }

  /**
   * The same failure as the public API states it (RFC 9457, ADR-0017).
   *
   * Worded here, unlike for our own screens: a program has no catalogue to resolve a key with, and
   * what reaches a person through it is this sentence.
   */
  private problemOf({ status, code, messageKey, params, extra }: Described, path: string, requestId: string): ProblemDetails {
    const language = currentLanguage();
    const fields = (extra['fieldErrors'] ?? []) as Array<{ property: string; key: string; params?: Record<string, unknown> }>;
    const errors: FieldProblem[] = fields.map(({ property, key, params: of }) => ({ field: property, detail: this.i18n.translate(key, language, of ?? {}) }));
    // Inside, a code is a catalogue key or a constant in capitals. Published, it is written one way.
    const published = code.toLowerCase();
    return {
      type: `urn:virtex:problem:${published.replace(/_/g, '-')}`,
      title: STATUS_TITLES[status] ?? 'Error',
      status,
      detail: this.i18n.translate(messageKey, language, params),
      code: published,
      instance: path.split('?')[0],
      requestId,
      ...(errors.length ? { errors } : {}),
    };
  }

  /**
   * Which value is already taken, said with the field's own label (QA A-17).
   *
   * A duplicate SKU, NCF or code came back as "a record with that data already exists": true, and
   * no help — the form has twelve fields. PostgreSQL's detail names the key's columns and the
   * offending value (`Key (organization_id, sku)=(…, QA-1) already exists.`). Only a column the
   * catalogue has a label for is named, and the value is the one the reader just typed, so nothing
   * about the schema leaks; anything else keeps the generic message.
   */
  private describeDuplicate(detail: string | undefined): Described | null {
    const match = /^Key \((.+)\)=\((.*)\) already exists\.?$/.exec(detail ?? '');
    if (!match) return null;
    const columns = match[1].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const values = splitKeyValues(match[2]);
    if (columns.length !== values.length) return null;

    const tenantColumns = new Set(['organization_id', 'tenant_id']);
    const named = columns
      .map((column, index) => ({ column, value: values[index] }))
      .filter(({ column }) => !tenantColumns.has(column));
    if (named.length !== 1) return null;

    const property = named[0].column.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    const labelKey = fieldLabelKey(property);
    if (!this.i18n.has(labelKey)) return null;

    const language = currentLanguage();
    const field = fieldLabel(this.i18n, property, language);
    const value = named[0].value;
    return {
      status: HttpStatus.CONFLICT,
      code: 'UNIQUE_VIOLATION',
      messageKey: 'errors.duplicate_value',
      params: { field, value },
      extra: { fieldErrors: [{ property, key: 'errors.duplicate_value', params: { field, value } }] },
    };
  }

  private describe(exception: unknown): Described {
    if (isLocalizedError(exception)) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        messageKey: exception.messageKey,
        params: exception.params,
        // A request that waited its whole turn for a connection (`ConnectionTurns`) is told when to
        // try again, as one the pool itself refused is (AUDIT-002).
        extra: exception.code === SERVER_BUSY ? { retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS } : {},
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const raw = typeof body === 'string' ? body : (body as { message?: unknown })?.message;
      // Some exceptions already carry a machine code as their message — the whole `AuthError`
      // enum does (`new UnauthorizedException(AuthError.USER_NOT_FOUND)`), and the client has
      // switched on those codes since before any of this existed. Recognising the shape means
      // that contract keeps working, and the sentence comes from `errors.auth_user_not_found`
      // instead of the code being shown to a reader as if it were prose.
      const messageIsCode =
        typeof raw === 'string' && /^[A-Z][A-Z0-9_]{2,}$/.test(raw) && !REASON_PHRASES.has(raw);

      const code =
        (typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string'
          ? (body as { code: string }).code
          : null) ??
        (messageIsCode ? (raw as string) : null) ??
        this.codeForStatus(status);

      // `ValidationPipe` answers with one entry per failed field, each naming its key. They travel
      // as their own field rather than folded into the message: a form needs them per field, and a
      // wall of concatenated rules is not something to show a reader.
      const fieldErrors = (body as { fieldErrors?: unknown })?.fieldErrors;
      const extra = Array.isArray(fieldErrors) ? { fieldErrors } : {};

      return {
        status,
        code,
        messageKey: this.keyFor(messageIsCode ? undefined : raw, status, code, body),
        params: (body as { params?: Record<string, unknown> })?.params ?? {},
        extra,
      };
    }

    // The database could not serve the request at all — saturated pool, server unreachable or
    // restarting, statement cut off by its timeout. Not a bug in a query and not the reader's input:
    // a 503 the client may retry, each with its own code (AUDIT-002).
    const availability = describeDatabaseAvailability(exception);
    if (availability) {
      databaseFailures.inc({ family: availability.family });
      return {
        status: availability.status,
        code: availability.code,
        messageKey: availability.messageKey,
        params: {},
        extra: availability.retryAfterSeconds ? { retryAfterSeconds: availability.retryAfterSeconds } : {},
      };
    }

    if (exception instanceof QueryFailedError) {
      const driver = exception.driverError as { code?: string; message?: string; detail?: string } | undefined;
      const mapped = describePostgresFailure(driver?.code, driver?.message ?? exception.message);
      if (mapped) {
        const duplicate = driver?.code === '23505' ? this.describeDuplicate(driver.detail) : null;
        return duplicate ?? { ...mapped, params: {}, extra: {} };
      }
      // A write refused by row-level security is a unit of work that ran without its tenant, or as
      // the wrong one: a defect, so it stays a 500 — but a counted one, because an isolation
      // failure must be visible as such and not as one more internal error.
      if (driver?.code === '42501' && /row-level security/i.test(driver?.message ?? '')) {
        databaseFailures.inc({ family: 'rls_denied' });
      }
      // An unmapped database failure is a bug in a query, not something a reader can act on.
      // Falling through deliberately: the generic branch logs the stack and says nothing more.
    }

    if (exception instanceof EntityNotFoundError) {
      return {
        status: HttpStatus.NOT_FOUND,
        code: 'NOT_FOUND',
        messageKey: 'errors.not_found',
        params: {},
        extra: {},
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.internal',
      params: {},
      extra: {},
    };
  }

  /**
   * The catalogue key for a failure that did not arrive as one.
   *
   * Nest's own exceptions, and the handful of throws not yet migrated, carry a message rather than
   * a key. This maps what they carry onto something the client can resolve, in the order that
   * loses the least:
   *
   *  1. The message IS a key the catalogue knows — several throws already name one.
   *  2. `errors.<code>`, for a code the catalogue words specifically.
   *  3. `errors.http_<status>`, the generic sentence for the status class.
   *  4. `errors.unexpected`.
   *
   * A raw sentence is never forwarded. It used to be, and the sentences were 197 Spanish literals,
   * so an English-speaking reader hit Spanish the moment anything failed. A 5xx message is not
   * forwarded either, under any circumstance: those are written for an operator, and a stack
   * fragment or a constraint name reaching the browser is an information-disclosure defect
   * (OWASP ASVS V7.4.1, CWE-209).
   */
  private keyFor(raw: unknown, status: number, code: string, body: unknown): string {
    const declared = (body as { messageKey?: unknown })?.messageKey;
    if (typeof declared === 'string' && declared.trim()) return declared;

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) return 'errors.internal';

    const candidate = Array.isArray(raw) ? raw[0] : raw;
    if (typeof candidate === 'string' && candidate.trim() && this.i18n.has(candidate)) {
      return candidate;
    }

    const byCode = composeKey('errors', code);
    if (this.i18n.has(byCode)) return byCode;

    const byStatus = `errors.http_${status}`;
    if (this.i18n.has(byStatus)) return byStatus;

    return 'errors.unexpected';
  }

  private codeForStatus(status: number): string {
    return STATUS_CODES[status] ?? `HTTP_${status}`;
  }
}

/** Reason phrases Nest uses as a default message. Never shown to a reader. */
const REASON_PHRASES = new Set([
  'Bad Request',
  'Unauthorized',
  'Payment Required',
  'Forbidden',
  'Not Found',
  'Method Not Allowed',
  'Not Acceptable',
  'Request Timeout',
  'Conflict',
  'Gone',
  'Payload Too Large',
  'Unsupported Media Type',
  'Unprocessable Entity',
  'Too Many Requests',
  'Internal Server Error',
  'Not Implemented',
  'Bad Gateway',
  'Service Unavailable',
  'Gateway Timeout',
]);

/**
 * The PostgreSQL failures a customer can actually do something about.
 *
 * Everything else stays a 500 with no detail: a constraint name or a column name in an error
 * message tells an attacker about the schema and tells the reader nothing.
 */
const POSTGRES_CODES: Readonly<Record<string, { status: number; code: string; messageKey: string }>> = {
  '23505': {
    status: HttpStatus.CONFLICT,
    code: 'UNIQUE_VIOLATION',
    messageKey: 'errors.record_with_data_already_exists',
  },
  '23503': {
    status: HttpStatus.BAD_REQUEST,
    code: 'FOREIGN_KEY_VIOLATION',
    messageKey: 'errors.operation_references_record_does_not_exist',
  },
  // A value the column cannot hold: a 5000 "rate" into numeric(5,4) used to come back as a 500
  // (QA M-04). It is the reader's input that is wrong, and saying so is the whole fix.
  '22003': {
    status: HttpStatus.BAD_REQUEST,
    code: 'VALUE_OUT_OF_RANGE',
    messageKey: 'errors.value_out_of_range',
  },
  // A day the calendar does not have («2026-02-30»), or a date the column cannot read. Every DTO
  // refuses them now (`verify:date-validators`); this is the net under anything that does not
  // (FINB-14: registering an asset bought on the 30th of February answered a 500).
  '22008': {
    status: HttpStatus.BAD_REQUEST,
    code: 'INVALID_DATE',
    messageKey: 'errors.invalid_date',
  },
  '22007': {
    status: HttpStatus.BAD_REQUEST,
    code: 'INVALID_DATE',
    messageKey: 'errors.invalid_date',
  },
  // A text longer than its column. Most DTOs cap lengths already; this is the net under the ones
  // that do not (QA A-17: a 300-character product name).
  '22001': {
    status: HttpStatus.BAD_REQUEST,
    code: 'VALUE_TOO_LONG',
    messageKey: 'errors.value_too_long',
  },
  '23514': {
    status: HttpStatus.BAD_REQUEST,
    code: 'CHECK_VIOLATION',
    messageKey: 'errors.request_not_valid_check_data_try',
  },
  '23502': {
    status: HttpStatus.BAD_REQUEST,
    code: 'REQUIRED_VALUE_MISSING',
    messageKey: 'errors.request_not_valid_check_data_try',
  },
  // Two writers raced on the same rows under SERIALIZABLE / a detected deadlock. Retrying is the
  // correct response, and 409 is what tells the client so.
  '40001': {
    status: HttpStatus.CONFLICT,
    code: 'CONCURRENT_UPDATE',
    messageKey: 'errors.concurrent_update',
  },
  '40P01': {
    status: HttpStatus.CONFLICT,
    code: 'CONCURRENT_UPDATE',
    messageKey: 'errors.concurrent_update',
  },
};

/**
 * What a PostgreSQL failure means to a reader.
 *
 * A foreign-key violation has two very different causes that share SQLSTATE 23503:
 *
 *   - an INSERT/UPDATE naming a row that does not exist — the request is wrong (400);
 *   - a DELETE of a row that other rows still point at — the request is valid but the record is
 *     IN USE (409). This is the net under every delete in the product: with the cascades on
 *     fiscal documents replaced by RESTRICT (QA C-03), deleting a customer that has invoices is
 *     refused by the database even if a service forgets to check first, and the reader is told
 *     why instead of seeing a generic error.
 *
 * PostgreSQL words the second case "update or delete on table … violates foreign key constraint
 * … on table …"; that prefix is stable across versions and locales of the server's C messages.
 */
export function describePostgresFailure(
  driverCode: string | undefined,
  message: string | undefined,
): { status: number; code: string; messageKey: string } | null {
  if (driverCode === '23503' && /update or delete on table/i.test(message ?? '')) {
    return { status: HttpStatus.CONFLICT, code: 'RECORD_IN_USE', messageKey: 'errors.record_in_use' };
  }
  return POSTGRES_CODES[driverCode ?? ''] ?? null;
}

/** The code of «the server is busy, try again»: a pool that ran out, or a turn that ran out. */
const SERVER_BUSY = 'SERVER_BUSY';
const BUSY_RETRY_AFTER_SECONDS = 5;

/** A database failure that is about availability, not about the request. */
export interface DatabaseAvailabilityFailure {
  family: 'pool_saturated' | 'unavailable' | 'statement_timeout' | 'lock_unavailable';
  status: number;
  code: string;
  messageKey: string;
  retryAfterSeconds?: number;
}

/** SQLSTATEs that mean the server cannot serve this connection now (class 08, 53300, 57P0x). */
const UNAVAILABLE_SQLSTATES = new Set(['08000', '08001', '08003', '08004', '08006', '53300', '57P01', '57P02', '57P03']);
const UNAVAILABLE_ERRNO = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH']);

/**
 * Which availability failure `exception` is, or null.
 *
 * Kept apart from `POSTGRES_CODES` on purpose: those are answers about the reader's data; these are
 * answers about the platform, and every one of them is counted on `db_failures_total`. Distinguished
 * from each other because the remedies differ — a saturated pool is load (scale, or find the request
 * holding connections), an unreachable server is an outage, a statement timeout is one slow query.
 */
export function describeDatabaseAvailability(exception: unknown): DatabaseAvailabilityFailure | null {
  // The pool's own refusal (`connectionTimeoutMillis`), which has no class or code to tell it by.
  // The same answer as a request that waited its whole turn (`ConnectionTurns`): the server is
  // busy, which is load and not a fault, and a client may try again.
  if (isPoolAcquireTimeout(exception)) {
    return {
      family: 'pool_saturated',
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: SERVER_BUSY,
      messageKey: 'errors.server_busy',
      retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS,
    };
  }
  const driver =
    exception instanceof QueryFailedError
      ? (exception.driverError as { code?: string } | undefined)
      : (exception as { code?: unknown } | undefined);
  const code = typeof driver?.code === 'string' ? driver.code : undefined;
  const message = exception instanceof Error ? exception.message : '';
  if (
    (code && (UNAVAILABLE_SQLSTATES.has(code) || UNAVAILABLE_ERRNO.has(code))) ||
    /^Connection terminated/i.test(message)
  ) {
    return {
      family: 'unavailable',
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_UNAVAILABLE',
      messageKey: 'errors.database_unavailable',
      retryAfterSeconds: 15,
    };
  }
  if (code === '57014') {
    return {
      family: 'statement_timeout',
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_TIMEOUT',
      messageKey: 'errors.database_timeout',
      retryAfterSeconds: 5,
    };
  }
  if (code === '55P03') {
    return {
      family: 'lock_unavailable',
      status: HttpStatus.CONFLICT,
      code: 'CONCURRENT_UPDATE',
      messageKey: 'errors.concurrent_update',
    };
  }
  return null;
}

/** `a, "b, c", d` → `['a', 'b, c', 'd']`: PostgreSQL quotes a key value that contains a comma. */
function splitKeyValues(raw: string): string[] {
  const out: string[] = [];
  let current = '';
  let quoted = false;
  for (const char of raw) {
    if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) {
      out.push(current.trim());
      current = '';
    } else current += char;
  }
  out.push(current.trim());
  return out;
}

const STATUS_CODES: Readonly<Record<number, string>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};
