import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
  ServiceUnavailableException,
} from '@nestjs/common';

/**
 * An error that names a message instead of writing one.
 *
 * ## Why the call site must not hold a sentence
 *
 * Every domain error in this application was thrown with a Spanish literal:
 *
 *     throw new BadRequestException('El asiento contable no está balanceado.');
 *
 * which the client displayed verbatim, so an English-speaking accountant in a Dominican tenant
 * got a Spanish sentence at the one moment they needed to understand what had gone wrong. Fixing
 * that by injecting a translation service into 511 call sites would mean each of them resolving a
 * language it has no business knowing about, deep inside a transaction.
 *
 * Instead the call site names a key and hands over the values:
 *
 *     throw new UnprocessableEntityError('JOURNAL_ENTRIES.UNBALANCED', { difference });
 *
 * and `I18nExceptionFilter` translates once, at the edge, in the language resolved for the
 * request. The message is built exactly where the language is known and nowhere else.
 *
 * ## Why each class extends its Nest counterpart
 *
 * `BadRequestError` **is** a 400. Anything that reasonably asks `err instanceof
 * BadRequestException` — Nest's own machinery, a caller catching selectively, a test — must keep
 * getting the right answer. A parallel hierarchy would have quietly broken every one of those
 * checks, which is a much worse outcome than the translation problem being solved.
 *
 * The localised payload is carried on a branded property rather than by class identity, so the
 * filter recognises these without the inheritance having to be single-rooted.
 *
 * ## The `code` is part of the contract
 *
 * The client keys its own copy off it (`ERRORS.<code>`), so a screen can phrase a failure in its
 * own context — "that account is locked" reads differently in a picker than in a form. The
 * translated `message` travels alongside for the cases the client has no specific wording for.
 *
 * A 5xx a person must understand needs its own code. The client never shows a 5xx's message key
 * (`resolveErrorKey`: those are written for an operator, and some carry what a reader must not
 * see), so without a code it falls back to the generic sentence for the status. A failure the
 * product answers on purpose — a dependency it will not work without, down for a while — names its
 * key and a code that resolves to it:
 *
 *     new ServiceUnavailableError('errors.storage_unavailable', {}, 'STORAGE_UNAVAILABLE')
 *
 * `errors.<code in lower case>` is the key, so the two cannot drift apart.
 */

/** Brand. A symbol so nothing can collide with it accidentally, and it never serialises. */
export const LOCALIZED_ERROR = Symbol.for('virtex.i18n.localizedError');

export interface LocalizedError {
  readonly [LOCALIZED_ERROR]: true;
  /** Catalogue key, e.g. `USERS.EMAIL_IN_USE`. */
  readonly messageKey: string;
  readonly params: Record<string, unknown>;
  /** Stable machine code. Defaults to the key. */
  readonly code: string;
}

export function isLocalizedError(value: unknown): value is LocalizedError & HttpException {
  return (
    value instanceof HttpException &&
    (value as unknown as Record<symbol, unknown>)[LOCALIZED_ERROR] === true
  );
}

/**
 * Attach the localised payload to an exception instance.
 *
 * A mixin rather than a base class because each subclass has to extend a DIFFERENT Nest
 * exception, and TypeScript has one `extends` per class.
 */
function localize<T extends HttpException>(
  exception: T,
  messageKey: string,
  params: Record<string, unknown>,
  code?: string,
): T & LocalizedError {
  return Object.assign(exception, {
    [LOCALIZED_ERROR]: true as const,
    messageKey,
    params,
    code: code ?? messageKey,
  });
}

/* -------------------------------------------------------------------------- */
/*  The status-shaped subclasses the call sites use.                           */
/*                                                                            */
/*  Named `…Error` rather than `…Exception` so that a literal-carrying throw   */
/*  and a key-carrying throw do not look the same in a diff.                   */
/* -------------------------------------------------------------------------- */

export class BadRequestError extends BadRequestException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class UnauthorizedError extends UnauthorizedException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class ForbiddenError extends ForbiddenException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class NotFoundError extends NotFoundException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class ConflictError extends ConflictException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class UnprocessableEntityError
  extends UnprocessableEntityException
  implements LocalizedError
{
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

/**
 * 413: what was sent is larger than this route takes — one file, the number of files, or the form.
 *
 * Its own status rather than a 400 because the request is not malformed and nothing about it is
 * wrong except its size; the screen says the limit, and a client may check it before sending.
 */
export class PayloadTooLargeError extends PayloadTooLargeException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

/** 415: the body is not in a form this route reads — a JSON body where a file is expected, say. */
export class UnsupportedMediaTypeError extends UnsupportedMediaTypeException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class ServiceUnavailableError extends ServiceUnavailableException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

export class InternalServerError extends InternalServerErrorException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey);
    localize(this, messageKey, params, code);
  }
}

/**
 * 423 Locked: the resource exists and the request was right, but it is held for a while.
 *
 * Used for an account under a sign-in lockout that presented the CORRECT password (QA C-09). It
 * is a distinct status rather than another 401 because the person is not unauthenticated — they
 * proved who they are — and the client must tell them to wait, not to retype.
 */
export class LockedError extends HttpException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey, HttpStatus.LOCKED);
    localize(this, messageKey, params, code);
  }
}

/**
 * 421 Misdirected Request: the request reached a server that cannot answer for what it names.
 *
 * Used when the company a request acts in lives in another cell (ADR-0011). This cell holds none of
 * its data, so no other answer would be true: a 403 would say the person may not, and a 404 that
 * the company does not exist. RFC 9110 §15.5.20.
 */
export class MisdirectedRequestError extends HttpException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey, HttpStatus.MISDIRECTED);
    localize(this, messageKey, params, code);
  }
}

/**
 * 429 with a reason of our own, and how long to wait.
 *
 * The throttler answers 429 for request floods; this is for a domain limit the person can do
 * something about — "this number has had too many codes, try again in N minutes" — where the
 * wait belongs in `params` so the screen can say it.
 */
export class TooManyRequestsError extends HttpException implements LocalizedError {
  declare readonly [LOCALIZED_ERROR]: true;
  declare readonly messageKey: string;
  declare readonly params: Record<string, unknown>;
  declare readonly code: string;

  constructor(messageKey: string, params: Record<string, unknown> = {}, code?: string) {
    super(messageKey, HttpStatus.TOO_MANY_REQUESTS);
    localize(this, messageKey, params, code);
  }
}
