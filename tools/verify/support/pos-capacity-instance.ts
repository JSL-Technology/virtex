/**
 * One instance of the API for `pos-capacity.ts`, which starts it and tells it what to do: found a company,
 * join another's, sell for a while. Its arguments are its number and how many tills it has.
 *
 * Each instance is a probe run of its own: the company it founds is erased when it is told to stop,
 * and the exit status says whether that worked (F-43).
 */
import { performance } from 'node:perf_hooks';
// First, and for its effect: it says where the authority is before anything reads it.
import { sellingCompany, type SellingCompany } from './selling-company';
import { bootApplication, joinQaCompany, type QaCompanySession } from './qa-company-session';
import { runProbe, type ProbeRun } from './probe-run';

const [id, tillCount] = process.argv.slice(2);
/** More than any machine sells in the whole run. */
const STOCK = 100_000;

export type Company = { organizationId: string; email: string; productId: string };
export type Order =
  | { do: 'found'; label: string }
  | { do: 'join'; company: Company }
  | { do: 'sell'; seconds: number }
  | { do: 'count' }
  | { do: 'stop' };
export interface Sold {
  latencies: number[];
  refused: string[];
  cpuMs: number;
}

async function main(run: ProbeRun): Promise<number> {
  const app = await bootApplication();
  const tills: Array<() => Promise<{ ms: number; refused: string | null }>> = [];
  let company: QaCompanySession | undefined;
  let own: SellingCompany | undefined;
  let rung = 0;

  const openTills = async (saleAt: (terminalId: string) => unknown) => {
    tills.length = 0;
    for (let till = 0; till < Number(tillCount); till++) {
      const terminalId = `cap-${id}-${till}-${Date.now()}`;
      const opened = await company?.call('POST', '/api/v1/pos/shifts', { terminalId, openingBalance: 0 });
      if (opened?.statusCode !== 201) throw new Error(`No shift: ${opened?.statusCode} ${opened?.body.slice(0, 300)}`);
      tills.push(async () => {
        const started = performance.now();
        const answer = await company?.call('POST', '/api/v1/pos/sales', saleAt(terminalId), { 'idempotency-key': `${terminalId}-${rung++}` });
        const ms = performance.now() - started;
        // A sale without its fiscal number costs half: it would pass for speed.
        const numbered = answer?.statusCode === 201 && Boolean(answer.json<{ fiscalNumber?: string | null }>().fiscalNumber);
        return { ms, refused: numbered ? null : `${answer?.statusCode} ${answer?.body.slice(0, 200)}` };
      });
    }
  };

  const obey = async (order: Order): Promise<unknown> => {
    if (order.do === 'found') {
      own = await sellingCompany(app, run, order.label, STOCK);
      company = own.company;
      await openTills(own.saleAt);
      return { organizationId: company.organizationId, email: company.email, productId: own.productId } satisfies Company;
    }
    if (order.do === 'join') {
      company = await joinQaCompany(app, order.company);
      const { productId } = order.company;
      await openTills((terminalId) => {
        const sale = (own as SellingCompany).saleAt(terminalId);
        return { ...sale, items: sale.items.map((item) => ({ ...item, productId })) };
      });
      return null;
    }
    if (order.do === 'sell') {
      const cpu = process.cpuUsage();
      const until = performance.now() + order.seconds * 1000;
      const sold: Sold = { latencies: [], refused: [], cpuMs: 0 };
      await Promise.all(
        tills.map(async (ring) => {
          while (performance.now() < until) {
            const { ms, refused } = await ring();
            if (refused) sold.refused.push(refused);
            else sold.latencies.push(ms);
          }
        }),
      );
      const used = process.cpuUsage(cpu);
      return { ...sold, cpuMs: (used.user + used.system) / 1000 };
    }
    if (order.do === 'count') {
      const [counts] = (await company?.query<{ sales: number; numbers: number }>(
        `SELECT count(*)::int AS sales, count(DISTINCT fiscal_number)::int AS numbers FROM pos_sales WHERE organization_id = $1`,
        [company.organizationId],
      )) ?? [];
      return counts;
    }
    await app.close();
    return null;
  };

  // Told to stop, the instance answers and ends the run, which erases what it founded.
  return new Promise<number>((stopped) => {
    process.on('message', (order: Order) => {
      obey(order).then(
        (answer) => process.send?.({ answer }, () => order.do === 'stop' && stopped(0)),
        (error: Error) => process.send?.({ error: error.stack ?? String(error) }),
      );
    });
    process.send?.({ answer: 'ready' });
  });
}

void runProbe(`pos-capacity#${id}`, main);
