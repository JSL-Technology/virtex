import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { runProbe, type ProbeRun } from './probe-run';

/**
 * One probe run, as a scenario of `verify:probe-run` (`tools/verify/probe-run-check.ts`). It prints
 * what it created (`CREATED <kind> <id>`) so the check can look for it afterwards, in the database.
 */
const scenario = process.argv[2];

async function company(run: ProbeRun): Promise<string> {
  const id = randomUUID();
  await run.arrange(
    `INSERT INTO organizations (id, legal_name, slug, country, timezone, books_language)
     VALUES ($1, 'Sonda de verify:probe-run', $2, 'DO', 'America/Santo_Domingo', 'es')`,
    [id, `probe-run-${id}`],
  );
  console.log(`CREATED company ${run.adopt(id)}`);
  return id;
}

async function person(
  run: ProbeRun,
  mailbox: string,
  organizationId: string | null,
): Promise<string> {
  const id = randomUUID();
  await run.arrange(
    `INSERT INTO users (id, email, "firstName", "lastName") VALUES ($1, $2, 'Sonda', 'Probe')`,
    [id, `probe-run-${id}@${mailbox}`],
  );
  if (organizationId) {
    await run.arrange(
      `INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`,
      [id, organizationId],
    );
  }
  console.log(`CREATED person ${id}`);
  return id;
}

const bodies: Record<string, (run: ProbeRun) => Promise<number>> = {
  // Passes: its company and the probe person in it go.
  passes: async (run) => {
    await person(run, 'example.test', await company(run));
    return 0;
  },
  // A check fails: everything goes all the same, and the run fails.
  fails: async (run) => {
    await company(run);
    return 1;
  },
  // The body throws half way: what it adopted before goes.
  throws: async (run) => {
    await company(run);
    throw new Error('verify:probe-run: a body that throws');
  },
  // It adopts someone who is not a probe account: nothing at all is erased, and the run fails.
  'foreign-person': async (run) => {
    await company(run);
    run.adoptPerson(await person(run, 'example.com', null));
    return 0;
  },
};

const body = bodies[scenario];
if (!body) {
  console.error(
    `verify:probe-run: no scenario «${scenario}»; there are ${Object.keys(bodies).join(', ')}.`,
  );
  process.exit(2);
}
void runProbe(`verify:probe-run#${scenario}`, body);
