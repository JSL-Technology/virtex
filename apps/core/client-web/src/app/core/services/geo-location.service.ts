import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of, catchError, Observable, timer, switchMap, filter } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Router, NavigationStart } from '@angular/router';
import { refreshable } from '../http/reads/refreshable';

export interface GeoLocationResponse {
  country: string | null;
  ip: string;
}

@Injectable({
  providedIn: 'root'
})
export class GeoLocationService {
  private http = inject(HttpClient);
  private router = inject(Router);

  /** The country of the sign-up address being visited; null outside one, or once answered. */
  private readonly visited = signal<string | null>(null);
  /** A moment later, so the question does not come before the form it is about. */
  private readonly whereRead = refreshable(() => timer(2000).pipe(switchMap(() => this.getGeoLocation())));

  /** The person is somewhere other than the country whose form they opened. */
  readonly mismatch = computed<{ detected: string; current: string } | null>(() => {
    const current = this.visited();
    const detected = this.whereRead.value()?.country?.toUpperCase();
    return current && detected && detected !== current ? { detected, current } : null;
  });

  constructor() {
    // Going anywhere else ends the question, also one whose answer is on its way.
    this.router.events
      .pipe(filter((event) => event instanceof NavigationStart))
      .subscribe(() => this.settle());
  }

  getGeoLocation(): Observable<GeoLocationResponse> {
    // A hint, and there is another: what the browser says. Not knowing it is an answer.
    return this.http.get<GeoLocationResponse>(`${environment.apiUrl}/geo/location`).pipe(catchError(() => of({ country: null, ip: '' })));
  }

  /** Asks where the person is, to compare it with the country of the address they opened. */
  compareWith(country: string): void {
    this.visited.set(country.toUpperCase());
    this.whereRead.load();
  }

  /** Answered, or no longer to the point. */
  settle(): void {
    this.visited.set(null);
    this.whereRead.clear();
  }
}
