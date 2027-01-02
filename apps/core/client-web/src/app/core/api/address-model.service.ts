import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, shareReplay, throwError } from 'rxjs';
import type { AddressLocality, PublicAddressModel } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';

/**
 * How a country's addresses are written, and the localities its authority codes (F-53a).
 *
 * By the address's own country, not the company's: a Dominican company's customer in São Paulo is
 * written as Brazil writes addresses, with its UF, its município from the IBGE's catalogue and its
 * bairro, because that is how the server stores it. Each answer is fetched once per country (and
 * per division) and shared; a failed request is not kept, so the next form that asks tries again.
 */
@Injectable({ providedIn: 'root' })
export class AddressModelService {
  private readonly http = inject(HttpClient);
  private readonly models = new Map<string, Observable<PublicAddressModel>>();
  private readonly localities = new Map<
    string,
    Observable<AddressLocality[]>
  >();

  /** The model of a country, by its ISO 3166-1 code. Errors reach the caller. */
  modelOf(countryCode: string): Observable<PublicAddressModel> {
    const country = countryCode.trim().toUpperCase();
    return this.cached(this.models, country, () =>
      this.http.get<PublicAddressModel>(
        `${environment.apiUrl}/localization/countries/${encodeURIComponent(country)}/address-model`,
      ),
    );
  }

  /** The localities of one division of a country that codes them, sorted as its language sorts. */
  localitiesOf(
    countryCode: string,
    division: string,
  ): Observable<AddressLocality[]> {
    const country = countryCode.trim().toUpperCase();
    const key = `${country}/${division}`;
    return this.cached(this.localities, key, () =>
      this.http.get<AddressLocality[]>(
        `${environment.apiUrl}/localization/countries/${encodeURIComponent(country)}/divisions/${encodeURIComponent(division)}/localities`,
      ),
    );
  }

  private cached<T>(
    cache: Map<string, Observable<T>>,
    key: string,
    load: () => Observable<T>,
  ): Observable<T> {
    let request = cache.get(key);
    if (!request) {
      request = load().pipe(
        // A failure is the caller's to show; it is not remembered as the answer.
        catchError((error: unknown) => {
          cache.delete(key);
          return throwError(() => error);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      cache.set(key, request);
    }
    return request;
  }
}
