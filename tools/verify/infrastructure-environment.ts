/**
 * What `deploy/terraform` gives each container is what the container accepts.
 *
 * The API validates its environment on starting and refuses to go on without what it requires. In the
 * cloud that is found out in the middle of a deployment, from the log of a task that ends one time after
 * another. Here it is found out before: this reads the plan of the infrastructure's own tests, with the
 * values Terraform worked out, and puts the API's schema to it.
 *
 *     terraform -chdir=deploy/terraform/services test -json -verbose > plan.jsonl
 *     npm run verify:infrastructure-environment -- plan.jsonl
 *
 * It checks, for the region that serves:
 *
 *   - the environment of the API passes the schema it validates in production;
 *   - every name given to a container is one that its program reads, so that a misspelt one is seen;
 *   - the README says which secrets are written by hand, all of them.
 */
import { generateKeyPairSync } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Environment } from '../../apps/backend/api/src/app/config/environment';
import { isDeclared } from '../../apps/backend/api/src/app/config/variables';
import { variables as forThePreviousVersion } from '../db/awaiting-removal.json';

interface Container {
  name: string;
  environment: { name: string; value: string }[];
  secrets?: { name: string; valueFrom: string }[];
}

const RUN = 'the_region_that_serves';
const README = 'deploy/terraform/README.md';

/** The containers of each task in the plan of one run of the tests. */
async function plannedContainers(path: string): Promise<Map<string, Container>> {
  const containers = new Map<string, Container>();
  for await (const line of createInterface({ input: createReadStream(path) })) {
    if (!line.includes('"test_plan"')) continue;
    const event = JSON.parse(line) as {
      '@testrun'?: string;
      test_plan?: { resource_changes: { type: string; change: { after: { container_definitions: string } } }[] };
    };
    if (event['@testrun'] !== RUN) continue;
    for (const { type, change } of event.test_plan?.resource_changes ?? []) {
      if (type !== 'aws_ecs_task_definition') continue;
      for (const container of JSON.parse(change.after.container_definitions) as Container[]) containers.set(container.name, container);
    }
  }
  return containers;
}

/** A value like the one Secrets Manager holds: the generated ones as `foundation/secrets.tf` makes them. */
function secretValue(name: string): string {
  if (name === 'RS_PRIVATE_KEY' || name === 'RS_PUBLIC_KEY') {
    const pair = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    return name === 'RS_PRIVATE_KEY' ? pair.privateKey : pair.publicKey;
  }
  // One for each: the schema refuses two secrets with the same value.
  return `${name}-`.toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(64, '0');
}

/** What each program reads, in the files that read it. */
const PROGRAMS: Record<string, string[]> = {
  engine: ['apps/ai-engine/src/virtex_ai_engine/config.py'],
  migrate: [
    'apps/backend/api/src/app/database/connection.ts',
    'tools/db/set-role-passwords.ts',
  ],
};

async function main(): Promise<void> {
  const [path] = process.argv.slice(2);
  if (!path) throw new Error('Give the file `terraform test -json -verbose` wrote.');
  const containers = await plannedContainers(path);
  const failures: string[] = [];
  const names = (container: Container) => [...container.environment, ...(container.secrets ?? [])].map(({ name }) => name);

  const api = containers.get('api');
  if (!api) throw new Error(`The plan of \`${RUN}\` has no API in it.`);
  const given = Object.fromEntries([
    ...api.environment.map(({ name, value }) => [name, value]),
    ...(api.secrets ?? []).map(({ name }) => [name, secretValue(name)]),
  ]) as Record<string, string>;
  try {
    new Environment(given).assertComplete();
  } catch (error) {
    failures.push(`The API would not start: ${(error as Error).message}`);
  }
  const awaitingRemoval = new Set(forThePreviousVersion.map(({ name }) => name));
  for (const name of names(api)) if (!isDeclared(name) && !awaitingRemoval.has(name)) failures.push(`The API does not read \`${name}\`.`);
  for (const name of awaitingRemoval) if (!names(api).includes(name)) failures.push(`\`${name}\` is no longer given to the API: take it out of tools/db/awaiting-removal.json.`);

  for (const [task, files] of Object.entries(PROGRAMS)) {
    const container = containers.get(task);
    if (!container) {
      failures.push(`The plan has no \`${task}\`.`);
      continue;
    }
    const source = files.map((file) => readFileSync(file, 'utf8')).join('\n');
    for (const name of names(container)) {
      if (name !== 'NODE_ENV' && !new RegExp(`\\b${name}\\b`).test(source)) failures.push(`\`${task}\` does not read \`${name}\`.`);
    }
  }

  const readme = readFileSync(README, 'utf8');
  for (const { name, valueFrom } of api.secrets ?? []) {
    if (valueFrom.includes('/provided') && !readme.includes(`\`${name}\``)) failures.push(`${README} does not say that \`${name}\` is written by hand.`);
  }

  if (failures.length > 0) {
    console.error(`infrastructure-environment: ${failures.length} problem(s).`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  const total = ['api', ...Object.keys(PROGRAMS)].reduce((sum, name) => sum + names(containers.get(name) as Container).length, 0);
  console.log(`infrastructure-environment: the API would start, and the ${total} variables given to it, the engine and the migrations are ones they read.`);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
