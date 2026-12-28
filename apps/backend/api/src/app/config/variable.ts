import * as crypto from 'crypto';
import * as Joi from 'joi';
import { parseDuration } from './duration';

/**
 * One environment variable: what it is for, what it may be and what it is worth when nobody sets it.
 *
 * Declared once (`variables/`), and everything else comes from the declaration: the check at
 * start-up, the type whoever reads it gets (`Environment`) and `.env.example`, which
 * `npm run docs:environment` writes. Before, a default lived where it was read, in as many places
 * as readers, and the four descriptions of a deployment disagreed (audit 2026-12-27, FU-24, FU-25).
 */
export interface Variable<T = unknown> {
  readonly schema: Joi.Schema;
  /** For whoever runs the product, in `.env.example`: what it does and when to touch it. */
  readonly about: string;
  /** What `.env.example` shows when the default says nothing: the shape of a value. */
  readonly example?: string;
  /** An empty value says something. For all the others, an empty one is one that is not set (`variables.ts`). */
  readonly emptyIsAValue?: true;
  /** Exists only for the compiler. */
  readonly value?: T;
}

/** The process always has a value for it: its default, or it does not start. */
export function given<T>(about: string, schema: Joi.AnySchema<T>, example?: string): Variable<T> {
  return { about, schema, example };
}

/** It may be unset, and whoever reads it says what happens then. */
export function perhaps<T>(about: string, schema: Joi.AnySchema<T>, example?: string): Variable<T | undefined> {
  return { about, schema, example };
}

/** The process always has a value for it, and an empty one is a value like any other. */
export function givenEvenEmpty<T>(about: string, schema: Joi.AnySchema<T>, example?: string): Variable<T> {
  return { about, schema, example, emptyIsAValue: true };
}

/**
 * The two environments that are allowed to fall back to generated values.
 *
 * `.required()` is load-bearing and is not about NODE_ENV being mandatory (it is, separately). A
 * Joi schema accepts `undefined` unless told otherwise, so `Joi.valid('development', 'test')` alone
 * matched an ABSENT NODE_ENV, and every rule built on it took the development branch: generated
 * secrets, localhost database credentials, reCAPTCHA off. With it, an absent NODE_ENV matches
 * nothing and every branch falls to `otherwise`, which is the strict one.
 */
export const DEV_LIKE = Joi.string().valid('development', 'test').required();

/** One rule in development and test, and another everywhere else. */
export const byEnvironment = <T>(development: Joi.AnySchema<T>, deployment: Joi.AnySchema<T>): Joi.AnySchema<T> =>
  Joi.when('NODE_ENV', { is: DEV_LIKE, then: development, otherwise: deployment });

/** Third-party credentials: mandatory in a deployment, absent and degraded in development. */
export const optionalInDevelopment = (): Joi.AnySchema<string> => byEnvironment(Joi.string().optional(), Joi.string().required());

/** Required in a deployment, with a working local default in development. */
export const developmentDefault = (value: string, base: Joi.StringSchema = Joi.string()): Joi.AnySchema<string> =>
  byEnvironment(base.default(value), base.required());

/** A switch. Joi converts it: every variable is text, and the text `false` is truthy. */
export const flag = (byDefault: boolean): Joi.BooleanSchema => Joi.boolean().default(byDefault);

/** A switch only development and test may turn on: elsewhere it is refused, not ignored. */
export const developmentOnly = (because?: string): Joi.AnySchema<boolean> =>
  byEnvironment(flag(false), Joi.boolean().valid(false).default(false).messages(because ? { 'any.only': because } : {}));

/** A whole number between two bounds. */
export const whole = (byDefault: number, { min, max }: { min: number; max?: number }): Joi.NumberSchema => {
  const schema = Joi.number().integer().min(min).default(byDefault);
  return max === undefined ? schema : schema.max(max);
};

/** A closed list of words. */
export const oneOf = <const V extends string>(...values: readonly V[]): Joi.StringSchema<V> => Joi.string<V>().valid(...values);

/**
 * A text that stands for something else: a duration, a list, an object. It is converted here and
 * whoever reads the variable gets the value, never the text. `parse` throws what is wrong with it,
 * worded to follow the name of the variable («… names unknown kinds»), and without repeating what
 * was written when that may be a secret.
 */
export const converted = <T>(parse: (written: string) => T, byDefault?: string): Joi.AnySchema<T> => {
  const schema = Joi.any()
    .custom((written: unknown) => parse(String(written)))
    .messages({ 'any.custom': '{{#label}} {{#error.message}}' });
  if (byDefault === undefined) return schema;
  const value = parse(byDefault);
  // In a function because Joi calls a default that is one, and what a text stands for may be a function.
  return schema.default(() => value as string).meta({ written: byDefault });
};

/** A text of a form the product has a name for: a key id, a slug. `what` says it in the refusal. */
export const formatted = <T extends string>(accepts: (written: unknown) => written is T, what: string, byDefault: string): Joi.AnySchema<T> =>
  converted((written) => {
    if (!accepts(written)) throw new Error(`takes ${what}`);
    return written;
  }, byDefault);

/** `15m`, `7d`, `1h30m`. Whoever reads it gets milliseconds. */
export const duration = (byDefault: string): Joi.AnySchema<number> => converted(parseDuration, byDefault);

/** Several, separated by commas; spaces and a trailing comma say nothing. `what` names them in the refusal. */
export const list = (what: string, item: RegExp, byDefault?: string): Joi.AnySchema<readonly string[]> =>
  converted((written) => {
    const items = written.split(',').map((one) => one.trim()).filter(Boolean);
    const wrong = items.filter((one) => !item.test(one));
    if (wrong.length) throw new Error(`takes ${what}, separated by commas, and "${wrong.join('", "')}" is not one`);
    return items;
  }, byDefault);

/**
 * The development value of a secret.
 *
 * Derived from the variable's own name, so it is stable across restarts (sessions survive a
 * reload), different for every secret (one leaked value does not forge the others) and public
 * knowledge, since it is in this file: worthless anywhere real. It is reachable ONLY when NODE_ENV
 * is exactly `development` or `test`.
 */
export const devSecret = (name: string): string => crypto.createHash('sha256').update(`virtex-dev-only:${name}`).digest('hex');

/** Values that indicate a secret was shipped rather than chosen. */
const INSECURE_SECRET_PATTERNS: readonly RegExp[] = [
  /change[_-]?me/i,
  /^default/i,
  /dev[_-]only/i,
  /insecure/i,
  /placeholder/i,
  /^replace[_-]/i,
  /^(secret|password|changeit)$/i,
];

/** Refuse a placeholder by what it says: thirty-two characters of `change-me` are long enough and worth nothing. */
export const chosen = (min: number, instead = 'Generate a random value (e.g. `openssl rand -hex 32`)'): Joi.StringSchema =>
  Joi.string()
    .min(min)
    .custom((value: string, helpers) => (INSECURE_SECRET_PATTERNS.some((pattern) => pattern.test(value)) ? helpers.error('string.placeholderSecret') : value))
    .messages({ 'string.placeholderSecret': `{{#label}} looks like a placeholder rather than a secret. ${instead}.` });

/** A cryptographic secret: mandatory in a deployment, filled in for development. */
export const secret = (name: string, min = 32): Joi.AnySchema<string> =>
  byEnvironment(Joi.string().min(min).default(devSecret(name)), chosen(min).required());

/**
 * A JSON object whose every value passes `accepts`. `shape` is what the refusal says it must be;
 * the parser's own message is not repeated, because it quotes the text and the text may be a key.
 */
export const jsonObject = <T>(shape: string, accepts: (value: unknown) => value is T): Joi.AnySchema<Readonly<Record<string, T>>> =>
  converted((written) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(written);
    } catch {
      parsed = undefined;
    }
    const whole = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
    if (!whole || !Object.values(parsed as object).every(accepts)) throw new Error(`must be a JSON object ${shape}`);
    return parsed as Record<string, T>;
  });

/** For `jsonObject`: a text that says something. */
export const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
