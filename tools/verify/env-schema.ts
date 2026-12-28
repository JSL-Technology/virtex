/**
 * The configuration of the API is described once, in `apps/backend/api/src/app/config/variables/`.
 *
 * The compiler already refuses a name that is not declared (`Environment.get`), so what is left to
 * look at here is what the compiler cannot see (audit 2026-12-27, FU-24, FU-25, FU-26):
 *
 *  - nobody goes round it: `process.env` has one reader in the API. There were three ways in, each
 *    with defaults of its own, and what was read while the modules were being imported was read
 *    before the `.env` file was;
 *  - every variable declared is read by somebody. `JWT_2FA_TEMP_SECRET` stopped every deployment
 *    that lacked it, and nothing used it;
 *  - `.env.example` is what the declarations say. It is written from them (`npm run docs:environment`);
 *  - nothing sets or documents a name the API no longer reads: the containers, CI, Terraform and the
 *    guides are read for the retired ones and for those one letter away from a real one. Only the
 *    infrastructure may still give one the previous version demands (tools/db/awaiting-removal.json).
 *
 *     npm run verify:env-schema
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Environment } from '../../apps/backend/api/src/app/config/environment';
import { VARIABLES } from '../../apps/backend/api/src/app/config/variables';
import { variables as forThePreviousVersion } from '../db/awaiting-removal.json';
import { EXAMPLE, environmentExample } from '../docs/environment-example';

const ROOT = join(__dirname, '..', '..');
const API = 'apps/backend/api/src/';
const DECLARATIONS = `${API}app/config/`;

/** The one reader, and what never runs inside the product. */
const MAY_READ_THE_PROCESS = [
  /\/config\/environment\.ts$/,
  /\.spec\.ts$/,
  /\.eval\.ts$/,
  /\.testing\.ts$/,
  /\/testing\//,
  // Two migrations that already ran everywhere: what a migration does is not edited afterwards.
  /\/migrations\/(1789002100000-TenantRowLevelSecurity|1789030000000-AiPlatform)\.ts$/,
];

/** What sets a variable for the API, or tells somebody to. */
const SETS_VARIABLES = /^(\.github\/workflows\/.*\.yml|docker-compose[^/]*\.yml|(apps|deploy)\/.*Dockerfile|deploy\/terraform\/.*\.tf|README\.md|docs\/(DEPLOYMENT|pos|extensions)\.md|docs\/(operacion|arquitectura)\/.*\.md)$/;
/** On a line that says a name is gone, the name is where it should be. */
const SAYS_IT_IS_GONE = /env-schema-allow|\bya no\b|\bno longer\b|\bantes\b/i;

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n')
  // Without what is deleted and not committed yet.
  .filter((file) => file && existsSync(join(ROOT, file)));
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
/** The code without its comments, each line in its place. */
const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/.*$/gm, (comment, before: string | undefined) => (before ?? '') + comment.replace(/[^\n]/g, ' '));

const failures: string[] = [];
const awaitingRemoval = new Set(forThePreviousVersion.map(({ name }) => name));

const sources = files.filter((file) => /^(apps\/backend\/api\/src|tools)\/.*\.(ts|mjs|sh)$/.test(file)).map((file) => ({ file, code: withoutComments(read(file)) }));

for (const { file, code } of sources) {
  if (!file.startsWith(API) || MAY_READ_THE_PROCESS.some((path) => path.test(file))) continue;
  code.split('\n').forEach((line, index) => {
    if (/\bprocess\.env\b|\bprocess\[['"]env/.test(line)) {
      failures.push(`${file}:${index + 1} reads \`process.env\`. Inject \`Environment\`, or call \`processEnvironment()\` where nothing is injected.`);
    }
  });
}

// Mentioned as a text or as a property anywhere but in its own declaration and in the tests.
const readers = sources.filter(({ file }) => !file.startsWith(DECLARATIONS) && !/\.spec\.ts$|^tools\/(verify|docs)\//.test(file)).map(({ code }) => code).join('\n');
const mentioned = new Set(readers.match(/\b[A-Z][A-Z0-9_]{2,}\b/g));
/** Read by the class itself (`devLike`), for everybody. */
const READ_BY_THE_READER = new Set(['NODE_ENV']);
for (const name of Object.keys(VARIABLES)) {
  if (!mentioned.has(name) && !READ_BY_THE_READER.has(name)) failures.push(`${name} is declared and nobody reads it: take it out, and say in \`RETIRED\` what took its place.`);
}

if (readFileSync(EXAMPLE, 'utf8') !== environmentExample()) {
  failures.push('.env.example is not what the declarations say. Write it again with: npm run docs:environment');
}

for (const file of files.filter((path) => SETS_VARIABLES.test(path))) {
  read(file)
    .split('\n')
    .forEach((line, index) => {
      if (SAYS_IT_IS_GONE.test(line)) return;
      const names = (line.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g) ?? []).filter((name) => !(file.startsWith('deploy/') && awaitingRemoval.has(name)));
      for (const problem of new Environment(Object.fromEntries(names.map((name) => [name, 'set']))).unread()) failures.push(`${file}:${index + 1} ${problem}`);
    });
}

if (failures.length > 0) {
  console.error(`✗ env-schema: ${failures.length} problem(s).\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`✓ env-schema: ${Object.keys(VARIABLES).length} variables, declared once, all of them read, and .env.example says what they are.`);
