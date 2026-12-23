import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/services/auth';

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
 * Fetched once when the shell mounts and refreshed when something that could change it happens —
 * closing a period, switching company — rather than polled. A status bar that polls is a status bar
 * that costs a request per user per interval for a fact that changes monthly.
 */
@Injectable({ providedIn: 'root' })
export class StatusBarService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private readonly _period = signal<CurrentPeriod | null>(null);
  private readonly _loaded = signal(false);

  readonly period = this._period.asReadonly();
  readonly loaded = this._loaded.asReadonly();

  refresh(): void {
    // Whoever does not see accounting was refused this on every start of the day (auditoría V-21).
    if (!this.auth.hasPermissions(['accounting:view'])) {
      this._period.set(null);
      this._loaded.set(true);
      return;
    }
    this.http
      .get<{ period: CurrentPeriod | null }>(`${environment.apiUrl}/accounting/current-period`)
      // A company without a calendar yet is a normal state, and the bar is meant to reassure: it
      // leaves the period out instead of showing an error.
      .pipe(catchError(() => of({ period: null })))
      .subscribe((response) => {
        this._period.set(response.period);
        this._loaded.set(true);
      });
  }
}
