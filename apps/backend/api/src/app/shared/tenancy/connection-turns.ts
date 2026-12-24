import { ServiceUnavailableError } from '../../i18n/localized.exception';

/**
 * How many of the pool's connections requests may hold at once, of those a replica has.
 *
 * Whoever holds one may still need another for a moment: a read that has to see what is committed
 * while its own transaction is open. If requests could hold them all, the last ones would wait for a
 * connection that none of them gives back, and the API would stop answering every company, for good.
 * With a quarter kept back there is always one that finishes and returns.
 */
export function turnsFor(poolSize: number): number {
  return Math.max(1, poolSize - Math.max(1, Math.ceil(poolSize / 4)));
}

/** What a caller may be told to wait before trying again. */
export const BUSY_RETRY_AFTER_SECONDS = 5;

/**
 * Turns to hold a connection, given in the order they were asked for.
 *
 * A turn that does not come in time is refused with a 503, which a caller understands and can
 * repeat; an open-ended wait is a request nobody is reading the answer of any more, still in line.
 */
export class ConnectionTurns {
  private held = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly turns: number,
    private readonly maxWaitMs: number,
  ) {}

  /** Resolves when it is this caller's turn, with what gives it back. Giving it back twice counts once. */
  async take(): Promise<() => void> {
    if (this.held < this.turns) this.held++;
    else await this.wait();
    let given = false;
    return () => {
      if (given) return;
      given = true;
      // Handed over, not freed: whoever arrives now goes behind the ones that were waiting.
      const next = this.waiting.shift();
      if (next) next();
      else this.held--;
    };
  }

  private wait(): Promise<void> {
    return new Promise((resolve, reject) => {
      const mine = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(mine), 1);
        reject(new ServiceUnavailableError('errors.server_busy', {}, 'SERVER_BUSY'));
      }, this.maxWaitMs);
      this.waiting.push(mine);
    });
  }
}
