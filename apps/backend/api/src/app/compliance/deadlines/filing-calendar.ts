import type { Deadline, FilingObligation, ReturnDispensation } from '../../markets';
import { daysBetween } from '../../common/dates';

/** What a company's own calendar turns on, besides its market's. */
export interface CompanyFacts {
  readonly today: string;
  /** The first day it had anything to report: a period that ended before is nobody's. */
  readonly activeSince: string;
  readonly isIndividual: boolean;
  readonly hasEmployees: boolean;
  /** Whether a return that exists for some taxpayers only is this company's, by the code of its file (`concerns`). */
  readonly concerned: ReadonlyMap<string, boolean>;
  /** What it says of each return, by the obligation's code. */
  readonly choices: ReadonlyMap<string, boolean>;
  /** Filed already, by `obligation|period`. */
  readonly filed: ReadonlyMap<string, Filed>;
  /** Not owed by this company as it is set up, by the code of the file the product prepares. */
  readonly dispensations: ReadonlyMap<string, ReturnDispensation>;
}

export interface Filed {
  readonly on: string;
  readonly reference: string | null;
  /** Whether the acknowledgement is on the file the product made, which has its own way to undo it. */
  readonly withFile: boolean;
}

export type DeadlineStatus = 'PENDING' | 'OVERDUE' | 'FILED' | 'DISPENSED';

export interface CompanyDeadline {
  readonly obligation: string;
  readonly name: string;
  readonly authority: string;
  readonly period: string;
  readonly periodEnd: string;
  readonly dueOn: string;
  readonly movedFrom: string | null;
  readonly provisional: boolean;
  readonly legalBasis: string;
  /** The code of the file the product prepares for it, where it does. */
  readonly filing: string | null;
  readonly status: DeadlineStatus;
  readonly filed: Filed | null;
  readonly dispensation: ReturnDispensation | null;
}

/**
 * Whether a company files a return: what it says, or what its market says of a taxpayer like it.
 * `null` where only the company can tell and has not.
 */
export function appliesTo(obligation: Pick<FilingObligation, 'code' | 'audience' | 'filing'>, facts: Pick<CompanyFacts, 'choices' | 'concerned' | 'isIndividual' | 'hasEmployees'>): boolean | null {
  const own = facts.choices.get(obligation.code);
  if (own !== undefined) return own;
  // A form of a special regime: the regime the company declared already answers.
  const concerned = obligation.filing ? facts.concerned.get(obligation.filing) : undefined;
  if (concerned !== undefined) return concerned;
  switch (obligation.audience) {
    case 'ALL':
      return true;
    case 'COMPANIES':
      return !facts.isIndividual;
    case 'INDIVIDUALS':
      return facts.isIndividual;
    case 'EMPLOYERS':
      return facts.hasEmployees;
    case 'CHOICE':
      return null;
  }
}

/** The market's deadlines as they stand for one company, in the order they came. */
export function companyDeadlines(deadlines: readonly Deadline[], facts: CompanyFacts): CompanyDeadline[] {
  return deadlines
    .filter((deadline) => deadline.periodEnd >= facts.activeSince && appliesTo(deadline.obligation, facts) === true)
    .map(({ obligation, basis: _basis, ...deadline }) => {
      const filed = facts.filed.get(`${obligation.code}|${deadline.period}`) ?? null;
      const dispensation = (obligation.filing && facts.dispensations.get(obligation.filing)) || null;
      const open = deadline.dueOn < facts.today ? 'OVERDUE' : 'PENDING';
      return {
        ...deadline,
        obligation: obligation.code,
        name: obligation.name,
        authority: obligation.authority,
        filing: obligation.filing,
        status: filed ? 'FILED' : dispensation ? 'DISPENSED' : open,
        filed,
        dispensation,
      };
    });
}

/** Told once that a deadline passed, and only for a few days: past them it is no longer news. */
export const OVERDUE = -1;
export const OVERDUE_TOLD_DAYS = 5;

/**
 * Which of a company's reminders a deadline is at: the shortest of its notices that still covers
 * the days left. A day without the job therefore changes nothing —the next one is at the same
 * notice— and a deadline first seen three days before it gets the week's one. `null`: too far.
 */
export function reminderAt(dueOn: string, today: string, reminderDays: readonly number[]): number | null {
  const left = daysBetween(today, dueOn);
  if (left < 0) return left >= -OVERDUE_TOLD_DAYS ? OVERDUE : null;
  const covering = reminderDays.filter((days) => days >= left);
  return covering.length > 0 ? Math.min(...covering) : null;
}
