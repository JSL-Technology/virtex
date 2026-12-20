import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';

/**
 * Sending what was owed while the authority could not be reached, the way the authority asks (R-09).
 *
 * The DGII's «Estándares de Comportamiento Esperado en la Integración» (§5.2, recovery after a
 * period of unavailability) ask the integrator to check that the service is available before it
 * sends the queue, to transmit in chronological order and at a sustained pace — never the whole
 * backlog in a burst — and to verify the status of the first documents sent before it goes on.
 * Decreto 587-24 art. 40.1 gives 72 hours to transmit what was issued while it was down.
 *
 * Before, the queue was read by next attempt time, so the owed documents went in the order their
 * retries happened to fall; a document issued after the outage was sent right after its commit,
 * ahead of every one owed since before it; and the backlog went in one go as soon as anything got
 * through. Now each company and market is, at any moment, in one of three modes:
 *
 *  - **normal**: nothing is owed from an outage. Documents go as they come, oldest first.
 *  - **probing**: documents are owed, and the authority has decided on no document sent since it
 *    was last found unreachable (`fiscal_authority_reachability`). Only the oldest
 *    few are sent (`RECOVERY_PROBES`), then nothing more until the authority gives a verdict on one
 *    of them — accepted or rejected, either says it received and processed it. A status portal that
 *    says the service is up makes those first few due at once; otherwise they are tried at their
 *    own retry times.
 *  - **draining**: such a verdict came. The owed documents are due at once and go oldest first, at
 *    most `recoveryPerPass()` per pass of the reconciler. Found unreachable again, the company is
 *    back to probing.
 *
 * In every mode, nothing issued after an owed document that is not due yet goes before it, and a
 * document issued while others are owed waits behind them (`RunOptions.inQueueOrder`).
 */

/** How many of the oldest owed documents are sent before the authority has decided on one. */
export const RECOVERY_PROBES = 3;

/**
 * How long a probe the authority has received but not decided on holds the rest back. Past it, the
 * next few are sent: the authority taking its time to decide is no reason to miss the 72 hours.
 */
export const PROBE_PATIENCE_MINUTES = 30;

/** Owed documents sent per company and market in one pass while draining: a pace, not a burst. */
export function recoveryPerPass(raw = process.env.FISCAL_RECOVERY_PER_PASS): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 2000) : 200;
}

/**
 * Where a document stands in its company's queue: the order it was issued in. `queuedAt` is the
 * creation time as fixed-width UTC text to the microsecond, so two positions compare exactly as
 * PostgreSQL orders them (a `Date` keeps milliseconds only).
 */
export interface QueuePosition {
  queuedAt: string;
  id: string;
}

/** Whether `a` was queued before `b`. */
export function queuedBefore(a: QueuePosition, b: QueuePosition): boolean {
  return a.queuedAt < b.queuedAt || (a.queuedAt === b.queuedAt && a.id < b.id);
}

/** What a company owes one market's authority from an outage, as the reconciler reads it. */
export interface OwedBacklog {
  countryCode: string;
  /** Documents owed: issued or retried while the authority could not be reached, not yet received. */
  owed: number;
  /** The oldest owed document that is not due yet: nothing queued after it goes before it. */
  waiting: QueuePosition | null;
  /**
   * The latest exchange that found the authority unreachable, while the outage stands: null once it
   * decided on a document sent after it (`FiscalAuthorityReachability`).
   */
  unreachableAt: Date | null;
  /** Documents sent since then, within `PROBE_PATIENCE_MINUTES`, whose verdict has not come. */
  probesInFlight: number;
}

export type RecoveryMode = 'normal' | 'probing' | 'draining';

/** Whether a due document may go now, and if not, why it waits. */
export type Admission = 'go' | 'behind_earlier' | 'awaiting_verdict' | 'paced';

/** The verdicts that show the authority received a document and processed it. */
export const AUTHORITY_VERDICTS: readonly FiscalSubmissionStatus[] = [
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
  FiscalSubmissionStatus.REJECTED,
];

/**
 * One company's queue for one market, for one pass: which due document may be sent now.
 *
 * Pure, so every rule above is tested without a database; the reconciler reads the backlog, makes
 * what the mode calls for due (`FiscalSubmissionService.rearmOwed`), and asks the gate row by row.
 */
export class RecoveryGate {
  private transmissions = 0;

  constructor(
    private backlog: OwedBacklog | null,
    private readonly perPass = recoveryPerPass(),
    private readonly probes = RECOVERY_PROBES,
  ) {}

  get mode(): RecoveryMode {
    if (!this.backlog || this.backlog.owed === 0) return 'normal';
    return this.backlog.unreachableAt ? 'probing' : 'draining';
  }

  /** The backlog as read again; what this pass already sent still counts against its pace. */
  refreshed(backlog: OwedBacklog | null): this {
    this.backlog = backlog;
    return this;
  }

  admits(row: QueuePosition & { status: FiscalSubmissionStatus }): Admission {
    // A question about a document already received: how the first ones sent are verified.
    if (row.status === FiscalSubmissionStatus.SENT) return 'go';
    const backlog = this.backlog;
    if (!backlog || this.mode === 'normal') return 'go';
    if (backlog.waiting && queuedBefore(backlog.waiting, row)) return 'behind_earlier';
    if (this.mode === 'probing') {
      return backlog.probesInFlight > 0 || this.transmissions >= this.probes ? 'awaiting_verdict' : 'go';
    }
    return this.transmissions >= this.perPass ? 'paced' : 'go';
  }

  /**
   * A document went through the gate. The few sent while probing go together; once received and
   * undecided, they hold the rest back from the next pass on (`probesInFlight`).
   */
  transmitted(): void {
    this.transmissions += 1;
  }

  /** Whether this outcome may have ended the probing: a verdict, to be confirmed against the database. */
  mayHaveVerified(after: { status: FiscalSubmissionStatus } | null): boolean {
    return this.mode === 'probing' && Boolean(after && AUTHORITY_VERDICTS.includes(after.status));
  }
}
