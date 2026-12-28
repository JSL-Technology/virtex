import { Injectable, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/services/auth';
import { refreshable } from '../../core/http/reads/refreshable';

export type PeriodStatus = 'OPEN' | 'CLOSED' | string;

export interface CurrentPeriod {
  id: string;
  startDate: string;
  endDate: string;
  status: PeriodStatus;
}

/**
 * The state of the world the status bar reports.
 *
 * Asked once per company rather than polled. A status bar that polls is a status bar that costs a
 * request per user per interval for a fact that changes monthly.
 */
@Injectable({ providedIn: 'root' })
export class StatusBarService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private readonly periodRead = refreshable(
    () => this.http.get<{ period: CurrentPeriod | null }>(`${environment.apiUrl}/accounting/current-period`),
    { about: () => this.auth.currentUser()?.organizationId },
  );

  /**
   * Null while it is not known. A company without a calendar yet is a normal state, and the bar is
   * meant to reassure: it leaves the period out instead of showing an error.
   */
  readonly period = computed<CurrentPeriod | null>(() => this.periodRead.value()?.period ?? null);

  refresh(): void {
    // Whoever does not see accounting was refused this on every start of the day (auditoría V-21).
    if (this.auth.hasPermissions(['accounting:view'])) this.periodRead.load();
    else this.periodRead.clear();
  }
}
