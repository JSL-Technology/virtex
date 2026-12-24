import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { ReturnDispensation } from './fiscal-returns.service';

export type DeadlineStatus = 'PENDING' | 'OVERDUE' | 'FILED' | 'DISPENSED';

/** When one return of one period is due for this company, and whether it was filed. */
export interface CompanyDeadline {
  obligation: string;
  /** The official name of the return, in the market's own language. */
  name: string;
  authority: string;
  /** `2026-12`, `2026-B6`, `2026-Q4`, `2026-C3`, `2026-S2` or `2026`. */
  period: string;
  periodEnd: string;
  dueOn: string;
  /** The day the rule named, when nobody works on it and the deadline is another. */
  movedFrom: string | null;
  /** Counted before the year's holidays were published: it may still move. */
  provisional: boolean;
  legalBasis: string;
  /** The code of the file the product prepares for it, where it does. */
  filing: string | null;
  status: DeadlineStatus;
  /** `withFile`: the acknowledgement is on the file the product made, and is undone there. */
  filed: { on: string; reference: string | null; withFile: boolean } | null;
  dispensation: ReturnDispensation | null;
}

export interface FilingObligation {
  code: string;
  name: string;
  authority: string;
  frequency: 'MONTHLY' | 'BIMONTHLY' | 'QUARTERLY' | 'FOUR_MONTHLY' | 'SEMIANNUAL' | 'ANNUAL' | 'FISCAL_YEAR';
  audience: 'ALL' | 'COMPANIES' | 'INDIVIDUALS' | 'EMPLOYERS' | 'CHOICE';
  /** `null` where only the company can tell and has not. */
  applies: boolean | null;
  /** Whether that is the company's own answer or its market's for a taxpayer like it. */
  answered: boolean;
}

export interface FilingCalendar {
  /** Whether the product keeps the deadlines of the company's market. */
  maintained: boolean;
  /** The company's own date. */
  today: string;
  obligations: readonly FilingObligation[];
  deadlines: readonly CompanyDeadline[];
  /** How many days before a deadline a reminder goes out; none: no reminders. */
  reminderDays: readonly number[];
}

/** When each of the company's returns is due (ADR-0035): the dates are the platform's, never typed here. */
@Injectable({ providedIn: 'root' })
export class FilingCalendarService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/compliance/deadlines`;

  between(from: string, to: string): Observable<FilingCalendar> {
    return this.http.get<FilingCalendar>(this.base, { params: { from, to } });
  }

  /** `null` goes back to what the market says of a taxpayer like it. */
  decide(obligation: string, applies: boolean | null): Observable<void> {
    return this.http.put<void>(`${this.base}/obligations/${encodeURIComponent(obligation)}`, { applies });
  }

  remindOn(reminderDays: readonly number[]): Observable<void> {
    return this.http.put<void>(`${this.base}/reminders`, { reminderDays });
  }

  markFiled(deadline: Pick<CompanyDeadline, 'obligation' | 'period'>, filedOn: string, reference: string | null): Observable<void> {
    return this.http.put<void>(this.filedUrl(deadline), { filedOn, reference });
  }

  unmark(deadline: Pick<CompanyDeadline, 'obligation' | 'period'>): Observable<void> {
    return this.http.delete<void>(this.filedUrl(deadline));
  }

  private filedUrl({ obligation, period }: Pick<CompanyDeadline, 'obligation' | 'period'>): string {
    return `${this.base}/obligations/${encodeURIComponent(obligation)}/${encodeURIComponent(period)}/filed`;
  }
}
