import type { DeadlineToMeet } from './filing-deadlines.contract';

/** Returns of one company with the same deadline, close to it or just past it. */
export const FILING_DEADLINES_NEAR = 'filing-deadlines.near';

export interface FilingDeadlinesNearEvent {
  readonly organizationId: string;
  readonly dueOn: string;
  /** From the company's own today: 0 is today, a negative number is in the past. */
  readonly daysLeft: number;
  readonly deadlines: readonly DeadlineToMeet[];
}
