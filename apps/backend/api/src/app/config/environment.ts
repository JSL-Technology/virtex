import { config as loadFiles } from 'dotenv';
import {
  environmentSchema,
  FAMILIES,
  isDeclared,
  RETIRED,
  VARIABLES,
  type EnvironmentValues,
  type NumberFamilyName,
  type TextFamilyName,
  type VariableName,
} from './variables';

/** The `.env` files of a checkout: the first one that names a variable wins, and the process itself wins over both. */
const FILES = ['.env.local', '.env'];

const DEV_LIKE_ENVIRONMENTS = new Set(['development', 'test']);

/**
 * The configuration of this process: every variable of `variables/`, checked, converted and with
 * its default, by its name.
 *
 * It is the only reader of `process.env` in the application (`verify:env-schema`). There were
 * three (Nest's configuration service, the `*.config.ts` files and whoever needed one in a
 * hurry), each with a default of its own, and what was read while the modules were being imported
 * (the prices of the plans, the sign-in limits) was read before the `.env` file was.
 *
 * Injected like any other dependency. Outside the container, `processEnvironment()`.
 */
export class Environment {
  private readonly values: Readonly<Record<string, unknown>>;
  /** Why each variable cannot be used, by name. */
  private readonly faults = new Map<string, string>();

  /** What the process was given, as it was then: changing `process.env` later changes nothing here. */
  private readonly source: Readonly<Record<string, string | undefined>>;

  constructor(source: Readonly<Record<string, string | undefined>>) {
    this.source = { ...source };
    const { value, error } = environmentSchema.validate(this.source, {
      abortEarly: false,
      allowUnknown: true,
      // Joi's own sentence quotes what was given, and the id of a key is where its key gets pasted.
      messages: { 'string.pattern.base': '{{#label}} does not have the form {{#regex}}' },
    });
    this.values = value as unknown as Record<string, unknown>;
    for (const detail of error?.details ?? []) {
      const name = String(detail.path[0]);
      this.faults.set(name, [this.faults.get(name), detail.message].filter(Boolean).join('. '));
    }
  }

  /** The value of a variable. Refused, saying why, when what was set is not valid. */
  get<K extends VariableName>(name: K): EnvironmentValues[K];
  get(name: TextFamilyName): string | undefined;
  get(name: NumberFamilyName): number | undefined;
  get(name: string): unknown {
    const fault = this.faults.get(name);
    if (fault) throw new Error(fault);
    return this.values[name];
  }

  /** The value of one that may be unset, for whoever cannot go on without it. */
  need<K extends VariableName>(name: K): NonNullable<EnvironmentValues[K]> {
    const value = this.get(name);
    if (value === undefined || value === null || value === '') throw new Error(`${name} is required here and is not set.`);
    return value;
  }

  /** What is set of a family, by what its names end in: `SAAS_PRICE_PRO_` → `{ MXN: 99900 }`. */
  numbersOf(prefix: NumberFamilyName): Readonly<Record<string, number>> {
    return Object.fromEntries(
      Object.keys(this.values)
        .filter((name) => name.startsWith(prefix) && isOfFamily(name))
        .flatMap((name) => {
          const value = this.get(name as NumberFamilyName);
          return value === undefined ? [] : [[name.slice(prefix.length), value]];
        }),
    );
  }

  /**
   * Whether this process is NOT a real deployment, and so may fall back to development values.
   *
   * The one place that decides it, and by an allow-list: only when NODE_ENV is explicitly
   * `development` or `test`. Every other value — `staging`, `prod`, `qa`, or unset — is a real
   * deployment. The inverse rule (`NODE_ENV === 'production'`) once let a staging box fall through
   * to hardcoded development secrets and become token-forgeable. `verify:env-gating` refuses any
   * other comparison with NODE_ENV.
   */
  get devLike(): boolean {
    return DEV_LIKE_ENVIRONMENTS.has((this.source['NODE_ENV'] ?? '').toLowerCase());
  }

  /** Stop here when anything set is not valid or anything needed is missing, naming all of it at once. */
  assertComplete(): this {
    if (this.faults.size === 0) return this;
    throw new Error(`The process cannot start with this configuration:\n${[...this.faults.values()].map((fault) => `  - ${fault}`).join('\n')}`);
  }

  /** What is set and nobody will read: a retired name, or one that is almost the name of a variable. */
  unread(): string[] {
    return Object.keys(this.source).flatMap((name) => {
      if (isDeclared(name) || !this.source[name]) return [];
      if (Object.hasOwn(RETIRED, name)) return [`${name} is no longer read: ${RETIRED[name]}.`];
      const meant = Object.keys(VARIABLES).find((known) => isOneSlipFrom(name, known));
      return meant ? [`${name} is not a variable of the API. Did you mean ${meant}?`] : [];
    });
  }
}

const isOfFamily = (name: string): boolean => FAMILIES.some(({ pattern }) => pattern.test(name));

/** One letter missing, added, changed or swapped. Only for long names: short ones are other programs'. */
function isOneSlipFrom(written: string, known: string): boolean {
  if (known.length < 8 || Math.abs(written.length - known.length) > 1) return false;
  let start = 0;
  while (start < written.length && written[start] === known[start]) start += 1;
  const [rest, expected] = [written.slice(start), known.slice(start)];
  return (
    rest.slice(1) === expected.slice(1) ||
    rest.slice(1) === expected ||
    rest === expected.slice(1) ||
    (rest.length > 1 && rest[0] === expected[1] && rest[1] === expected[0] && rest.slice(2) === expected.slice(2))
  );
}

let current: Environment | undefined;

/**
 * The environment of this process, read once.
 *
 * A test run reads only what it was started with: a result must not depend on the `.env` of the
 * machine it ran on.
 */
export function processEnvironment(): Environment {
  if (!current) {
    // env-gating-allow: which files are read, not whether a control applies.
    if (process.env['NODE_ENV'] !== 'test') loadFiles({ path: FILES, quiet: true });
    current = new Environment(process.env);
  }
  return current;
}

/** Put another in its place, or none so that it is read again. Only for the tests (`testing/environment.ts`). */
export function replaceProcessEnvironment(environment: Environment | undefined): void {
  current = environment;
}

/**
 * `devLike` of this process, for the code that is given no `Environment`: a function, a schema, a
 * decorator. A class that is injected one asks its own, so that both answers cannot differ.
 */
export function isDevLikeEnvironment(): boolean {
  return processEnvironment().devLike;
}
