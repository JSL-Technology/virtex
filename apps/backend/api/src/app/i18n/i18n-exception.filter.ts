import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { STATUS_CODES as STATUS_TITLES } from 'node:http';
import { DataSource, EntityNotFoundError, QueryFailedError } from 'typeorm';
import { I18nService } from './i18n.service';
import { isLocalizedError } from './localized.exception';
import { AmountOutOfRangeError } from '@virtex/shared/money';
import { isErrorCode } from '@virtex/shared/formats';
import { composeKey } from '@virtex/shared/types';
import { remedyFor } from '../shared/remedies/remedies';
import { currentLanguage } from './request-locale';
import { fieldLabel, fieldLabelKey } from './validation-messages';
import { FieldProblem, PROBLEM_MEDIA_TYPE, ProblemDetails, isPublicApiPath } from '../common/public-api/problem-details';

/**
 * The single place an error becomes a sentence.
 *
 * Runs last in the filter chain (registered first — Nest applies global filters in reverse), so
 * everything that has not been handled more specifically passes through here and comes out with:
 *
 *     { statusCode, code, messageKey, params, remedy?, timestamp, path }
 *
 * — `code` stable and machine-readable, `messageKey` the sentence the client words, and `remedy`
 * the place where the reader solves it, when there is one.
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
    /**
     * The entities' metadata, to name the field of a unique index whose violation arrived without
     * its detail (row-level security withholds it; see `describeDuplicateByConstraint`). Optional:
     * without it a duplicate keeps the generic message.
     */
    @Optional() private readonly dataSource?: DataSource,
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
        // Undefined for most, and then it is not sent.
        remedy: remedyFor({ code, messageKey }),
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

  /**
   * Which field is already taken, when PostgreSQL did not say which value.
   *
   * On a table under row-level security — every tenant table, as the application connects — the
   * server leaves the detail out of a unique violation, so that a refusal cannot reveal a row the
   * policy hides. The constraint's name still arrives, and the entities declare which columns each
   * unique index covers: that names the field, though not the value. Only a single-column key
   * beside the tenant column, with a label in the catalogue, is named — the same rule as above.
   */
  private describeDuplicateByConstraint(constraint: string | undefined): Described | null {
    if (!constraint || !this.dataSource?.isInitialized) return null;
    const tenantProperties = new Set(['organizationId', 'tenantId']);
    for (const metadata of this.dataSource.entityMetadatas) {
      const index =
        metadata.indices.find((candidate) => candidate.isUnique && candidate.name === constraint) ??
        metadata.uniques.find((candidate) => candidate.name === constraint);
      if (!index) continue;
      const named = index.columns.filter((column) => !tenantProperties.has(column.propertyName));
      if (named.length !== 1) return null;
      const property = named[0].propertyName;
      if (!this.i18n.has(fieldLabelKey(property))) return null;
      const field = fieldLabel(this.i18n, property, currentLanguage());
      return {
        status: HttpStatus.CONFLICT,
        code: 'UNIQUE_VIOLATION',
        messageKey: 'errors.duplicate_field',
        params: { field },
        extra: { fieldErrors: [{ property, key: 'errors.duplicate_field', params: { field } }] },
      };
    }
    return null;
  }

  private describe(exception: unknown): Described {
    // The pool's own refusal (`connectionTimeoutMillis`), which has no class or code to tell it by.
    if (exception instanceof Error && exception.message === 'timeout exceeded when trying to connect') {
      return { status: HttpStatus.SERVICE_UNAVAILABLE, code: 'SERVER_BUSY', messageKey: 'errors.server_busy', params: {}, extra: {} };
    }

    if (isLocalizedError(exception)) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        messageKey: exception.messageKey,
        params: exception.params,
        extra: {},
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
        isErrorCode(raw) && !REASON_PHRASES.has(raw);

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

    // A quantity and a price each valid whose product no column can hold: the database's own refusal of
    // such a figure, answered before asking it.
    if (exception instanceof AmountOutOfRangeError) {
      return { ...POSTGRES_CODES['22003'], params: {}, extra: {} };
    }

    if (exception instanceof QueryFailedError) {
      const driver = exception.driverError as { code?: string; message?: string; detail?: string } | undefined;
      const mapped = describePostgresFailure(driver?.code, driver?.message ?? exception.message);
      if (mapped) {
        const duplicate =
          driver?.code === '23505'
            ? (this.describeDuplicate(driver.detail) ?? this.describeDuplicateByConstraint((driver as { constraint?: string }).constraint))
            : null;
        return duplicate ?? { ...mapped, params: {}, extra: {} };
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
  // refuses them now (`@IsIsoDate`); this is the net under anything that does not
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
