/**
 * How many sales a server takes, and what adding another one gives (audit 2026-12-18, R-15).
 *
 *   npm run measure:pos-capacity
 *   CAPACITY_INSTANCES=1,2,3 CAPACITY_SECONDS=10 CAPACITY_TILLS=6 OUT_DIR=… npm run measure:pos-capacity
 *
 * Each instance is a process of the API, whole, with its own pool, against one PostgreSQL and one Redis:
 * what several replicas are. Each has tills that ring one sale after another, and every sale is numbered,
 * posted, taken from stock, sealed and signed, as in a shop. Two questions, because their limits differ:
 *
 *  - **A company each**: what the service takes. It grows with the processors.
 *  - **One company between all**: what one customer can sell. Its sales take turns at the fiscal sequence,
 *    which cannot have gaps, and at the stock of what they sell — here, on purpose, all the same product.
 *
 * It measures, and proves that nothing was numbered twice; it does not say whether it is enough. Requests
 * go in process, so neither the network nor TLS is there. The figure to take elsewhere is the cost of a sale
 * in processor, of the API and of PostgreSQL: the sales per second are of the machine that measured them.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Company, Order, Sold } from './support/pos-capacity-instance';

const INSTANCES = (process.env.CAPACITY_INSTANCES ?? '1,2,3').split(',').map(Number);
const SECONDS = Number(process.env.CAPACITY_SECONDS ?? 10);
const TILLS = Number(process.env.CAPACITY_TILLS ?? 6);
/** How long an instance has to close and erase what it founded once told to stop. */
const STOP_MS = 120_000;
const answerOf = <T>(child: ChildProcess): Promise<T> =>
  new Promise((resolve, reject) => {
    const gone = (code: number | null) => reject(new Error(`An instance ended with code ${code}`));
    child.once('exit', gone);
    child.once('message', (message: { answer: T; error?: string }) => {
      child.off('exit', gone);
      if (message.error) reject(new Error(message.error));
      else resolve(message.answer);
    });
  });
const ask = <T>(child: ChildProcess, order: Order): Promise<T> => {
  const answer = answerOf<T>(child);
  child.send(order);
  return answer;
};

/** Processor used by the PostgreSQL of this machine, in ms; null where it cannot be seen. */
function postgresCpuMs(): number | null {
  try {
    let ticks = 0;
    for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        if (!stat.includes('(postgres)')) continue;
        // Its own, and that of the connections it has seen end.
        ticks += stat.slice(stat.lastIndexOf(')') + 2).split(' ').slice(11, 15).reduce((sum, used) => sum + Number(used), 0);
      } catch {
        // It ended while we looked.
      }
    }
    return ticks > 0 ? ticks * 10 : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const most = Math.max(...INSTANCES);
  const children = Array.from({ length: most }, (_, i) => fork(join(__dirname, 'support', 'pos-capacity-instance.ts'), [String(i), String(TILLS)]));
  const ended = children.map((child) => new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code))));
  const failures: string[] = [];
  const rows: Array<Record<string, string | number | null>> = [];
  try {
    await Promise.all(children.map((child) => answerOf(child)));
    // One by one: the signup takes its source address from the clock.
    const companies: Company[] = [];
    for (const [i, child] of children.entries()) companies.push(await ask<Company>(child, { do: 'found', label: `Capacidad${i}` }));

    const measure = async (who: string, count: number) => {
      const before = postgresCpuMs();
      const started = performance.now();
      const all = await Promise.all(children.slice(0, count).map((child) => ask<Sold>(child, { do: 'sell', seconds: SECONDS })));
      const wallSeconds = (performance.now() - started) / 1000;
      const after = postgresCpuMs();
      const latencies = all.flatMap((one) => one.latencies).sort((a, b) => a - b);
      const refused = all.flatMap((one) => one.refused);
      if (refused.length > 0) failures.push(`${refused.length} sales refused with ${count} instance(s), ${who}: ${refused[0]}`);
      const at = (p: number) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] ?? 0);
      rows.push({
        who,
        instances: count,
        tills: count * TILLS,
        salesPerSecond: +(latencies.length / wallSeconds).toFixed(1),
        p50: at(0.5),
        p95: at(0.95),
        apiCpuMsPerSale: Math.round(all.reduce((sum, one) => sum + one.cpuMs, 0) / latencies.length),
        postgresCpuMsPerSale: before !== null && after !== null ? Math.round((after - before) / latencies.length) : null,
      });
    };

    for (const count of INSTANCES) await measure('a company each', count);
    await Promise.all(children.slice(1).map((child) => ask(child, { do: 'join', company: companies[0] })));
    for (const count of INSTANCES) await measure('one company', count);
    const { sales, numbers } = await ask<{ sales: number; numbers: number }>(children[0], { do: 'count' });
    if (sales !== numbers) failures.push(`${sales} sales and ${numbers} fiscal numbers`);
    console.log(`\n${availableParallelism()} processors, shared with PostgreSQL and Redis; Node ${process.version}; ${SECONDS} s each; ${TILLS} tills per instance, one sale after another.\n`);
    console.table(rows);
    console.log(`The shared company: ${sales} sales, ${numbers} different fiscal numbers.`);
  } finally {
    // Told to stop, each instance erases the company it founded, and its exit status says whether it
    // could (F-43). Killed, it would leave the company behind: only one that does not end is.
    for (const child of children) if (child.connected) child.send({ do: 'stop' } satisfies Order);
    const codes = await Promise.race([Promise.all(ended), new Promise<null>((resolve) => setTimeout(() => resolve(null), STOP_MS).unref())]);
    if (codes === null) {
      failures.push(`an instance did not end within ${STOP_MS / 1000} s of being told to stop: the company it founded may remain`);
      for (const child of children) child.kill();
    } else {
      for (const [i, code] of codes.entries()) if (code !== 0) failures.push(`instance ${i} ended with code ${code}: the company it founded may remain`);
    }
  }
  if (process.env.OUT_DIR) {
    mkdirSync(process.env.OUT_DIR, { recursive: true });
    writeFileSync(join(process.env.OUT_DIR, 'capacidad.json'), JSON.stringify({ processors: availableParallelism(), node: process.version, seconds: SECONDS, rows, failures }, null, 2));
  }
  if (failures.length > 0) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
