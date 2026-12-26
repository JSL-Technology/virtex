import type { NestFastifyApplication } from '@nestjs/platform-fastify';

/**
 * A process that is asked to end finishes what it has in hand (audit 2026-12-18, R-14).
 *
 * Every deployment, and every time the platform takes a replica away, sends SIGTERM. Nothing
 * listened to it, so Node ended there and then: the sales being charged got no answer, and the
 * exchange open with the fiscal authority was left without an outcome, to be reconciled later. Now
 * the replica stops being ready, answers the requests it already has, lets the scheduled job it is
 * running finish, and only then closes its connections.
 */
let ending = false;
const work = new Set<Promise<unknown>>();

/** Whether the process was asked to end. A job that repeats leaves the rest of its list to the next run. */
export function processIsEnding(): boolean {
  return ending;
}

/** Work outside a request that the process waits for before it ends. */
export function waitedForAtTheEnd<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(
    () => undefined,
    () => undefined,
  );
  work.add(settled);
  void settled.then(() => work.delete(settled));
  return promise;
}

/** Counts the requests being answered, and asks for a new connection once the process is ending. */
export function countRequests(app: NestFastifyApplication): () => number {
  let open = 0;
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (_request, reply, done) => {
      open += 1;
      // `close` comes whether the answer was sent or the client went away.
      reply.raw.once('close', () => (open -= 1));
      if (ending) reply.header('connection', 'close');
      done();
    });
  return () => open;
}

/** Resolves true once nothing is in hand, or false when `limitMs` passed first. */
export async function finishWhatIsInHand(openRequests: () => number, limitMs: number): Promise<boolean> {
  ending = true;
  const until = Date.now() + limitMs;
  while (openRequests() > 0 || work.size > 0) {
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

/** Ends the process on SIGTERM or SIGINT, as above. A second signal ends it at once. */
export function endGracefully(
  app: NestFastifyApplication,
  options: { openRequests: () => number; limitMs: number; log: (message: string) => void },
): void {
  const end = async (signal: string) => {
    if (ending) process.exit(1);
    options.log(`${signal}: se termina lo que está en curso antes de cerrar.`);
    // What closing itself may take, on top: a connection that never closes must not hold the process.
    setTimeout(() => process.exit(1), options.limitMs + 10_000).unref();
    const finished = await finishWhatIsInHand(options.openRequests, options.limitMs);
    if (!finished) options.log('Se agotó la espera: lo que seguía en curso se corta.');
    await app.close();
    process.exit(0);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void end(signal));
}

/** For tests: the module holds the state of the process, and a test file is one process. */
export function resetEndingForTests(): void {
  ending = false;
  work.clear();
}
