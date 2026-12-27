/**
 * `.env.example`, written from what the API declares (`config/variables/`).
 *
 * It was written by hand, and it was the fourth description of the same thing: it offered names
 * nobody read, left out thirty-five that somebody did, and gave defaults the code did not have
 * (audit 2026-12-27, FU-24, FU-25).
 *
 *     npm run docs:environment          rewrites it
 *     npm run verify:env-schema         fails when it is not what the declarations say
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Schema } from 'joi';
import { environmentSchema, SECTIONS } from '../../apps/backend/api/src/app/config/variables';
import { devSecret, type Variable } from '../../apps/backend/api/src/app/config/variable';

export const EXAMPLE = join(__dirname, '..', '..', '.env.example');

const WIDTH = 100;
const INTRO =
  'Everything the API reads, with what each one is worth when nobody sets it. Copy this file to `.env`: as it is, the API ' +
  'starts on a developer’s machine. A name with a `#` before it is not set; take the `#` away to change it. [deployment] marks ' +
  'what has to be set outside development and test: without it the API does not start.';
const SOURCE = 'Written by `npm run docs:environment` from apps/backend/api/src/app/config/variables/. Change it there.';

/** What the declarations give a process that sets nothing, and what they ask of it. */
function unset(NODE_ENV: 'development' | 'production') {
  const { value, error } = environmentSchema.validate({ NODE_ENV }, { abortEarly: false });
  return {
    values: value as unknown as Readonly<Record<string, unknown>>,
    required: new Set(error?.details.filter(({ type }) => type === 'any.required').map(({ path }) => String(path[0]))),
  };
}
const development = unset('development');
const deployment = unset('production');
/** The generated value of development is nobody's to copy: it is in the repository. */
const isGenerated = (name: string): boolean => development.values[name] === devSecret(name);

interface Description {
  readonly metas?: readonly { readonly written?: string }[];
  /** The two rules of `byEnvironment`. */
  readonly whens?: readonly { readonly then?: Description; readonly otherwise?: Description }[];
}

/** What was written for a default that is converted: `15m`, and not 900000. */
function writtenDefault(schema: Schema, where: 'then' | 'otherwise'): string | undefined {
  const description = schema.describe() as Description;
  const rule = description.whens?.[0]?.[where] ?? description;
  return rule.metas?.find(({ written }) => written !== undefined)?.written;
}

const quoted = (value: string): string => (/[\s#'"]/.test(value) ? `'${value}'` : value);

function defaultOf(name: string, schema: Schema, where: 'then' | 'otherwise'): string {
  const value = writtenDefault(schema, where) ?? (where === 'then' ? development : deployment).values[name];
  return typeof value === 'object' || value === undefined ? '' : quoted(String(value));
}

function comment(text: string): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + word.length < WIDTH) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(`# ${word}`);
  }
  return lines;
}

function entry(name: string, { about, schema, example }: Variable): string[] {
  const needed = deployment.required.has(name);
  const value = isGenerated(name) ? '' : defaultOf(name, schema, 'then');
  const elsewhere = isGenerated(name) || needed || name === 'NODE_ENV' ? '' : defaultOf(name, schema, 'otherwise');
  const differs = elsewhere !== value && elsewhere !== '' ? ` Outside development, \`${elsewhere}\`.` : '';
  return [
    ...comment(`${needed ? '[deployment] ' : ''}${about}${differs}`),
    `${name === 'NODE_ENV' ? '' : '#'}${name}=${value || quoted(example ?? '')}`,
  ];
}

export function environmentExample(): string {
  const blocks = SECTIONS.map(({ title, about, variables, families = [] }) => {
    const rule = `# ── ${title} `.padEnd(WIDTH, '─');
    const entries = [
      ...Object.entries(variables).map(([name, variable]) => entry(name, variable)),
      ...families.map((family) => [...comment(family.about), ...Object.entries(family.examples).map(([name, value]) => `#${name}=${quoted(value)}`)]),
    ];
    return [[rule, ...(about ? comment(about) : [])], ...entries].map((lines) => lines.join('\n')).join('\n\n');
  });
  return `${[[...comment(INTRO), '#', ...comment(SOURCE)].join('\n'), ...blocks].join('\n\n')}\n`;
}

if (require.main === module) {
  writeFileSync(EXAMPLE, environmentExample());
  console.log('✓ .env.example is what the declarations say.');
}
