/**
 * `work` with the clock — `Date` alone — stopped at `instant`.
 *
 * For the rules that read «today» in a company's calendar: a month that has not ended, the posting
 * horizon, a reversal into a closed month. Only `Date` is faked; timers, ticks and the database
 * driver's I/O keep running, so a query inside `work` completes as it would.
 *
 * Give the instant in UTC (`2026-06-30T15:00:00Z`) and say in the test what day it is in the
 * company's calendar: the rule under test reads that day, and a test that names it is a test whose
 * boundary a reader can check.
 */
export async function atInstant<T>(instant: string, work: () => Promise<T>): Promise<T> {
  jest.useFakeTimers({
    now: new Date(instant),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
  try {
    return await work();
  } finally {
    jest.useRealTimers();
  }
}
