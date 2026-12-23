import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { RegistrySource, TaxpayerAnswer, TaxpayerStatus } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';

export type TaxpayerSubjectType = 'ORGANIZATION' | 'CUSTOMER' | 'SUPPLIER' | 'SALES_DOCUMENT' | 'PURCHASE_DOCUMENT';

/** What the registry answered about one record, on one occasion. */
export interface TaxpayerCheck {
  id: string;
  occasion: 'RECORDED' | 'ISSUED' | 'REGISTRY_CHANGED' | 'ISSUER_OVERRIDE';
  taxId: string;
  outcome: TaxpayerAnswer['outcome'];
  status: TaxpayerStatus | null;
  previousStatus: TaxpayerStatus | null;
  checkedAt: string;
}

/** A state worth a look among the records of a company. */
export type StateToReview = Exclude<TaxpayerStatus, 'ACTIVE'> | 'NOT_LISTED' | 'INVALID';

export interface CounterpartReview {
  source: RegistrySource | null;
  reviewed: number;
  counts: Partial<Record<StateToReview, number>>;
  records: Array<{ subjectId: string; name: string; taxId: string; state: StateToReview; link: string }>;
}

/** How the company's own number stands, and what that means for sending electronic documents. */
export interface IssuerStanding {
  stopped: boolean;
  status: TaxpayerStatus | null;
  source: RegistrySource | null;
  overriddenUntil: string | null;
}

/** The registry of taxpayers a market's authority publishes, as a company asks it (ADR-0034). */
@Injectable({ providedIn: 'root' })
export class TaxpayersService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/taxpayers`;
  private readonly standingUrl = `${environment.apiUrl}/issuer-standing`;

  lookup(country: string, taxId: string): Observable<TaxpayerAnswer> {
    return this.http.get<TaxpayerAnswer>(`${this.apiUrl}/${country}/${encodeURIComponent(taxId)}`);
  }

  history(subjectType: TaxpayerSubjectType, subjectId: string): Observable<TaxpayerCheck[]> {
    return this.http.get<TaxpayerCheck[]>(`${this.apiUrl}/checks/${subjectType}/${subjectId}`);
  }

  review(subjectType: 'CUSTOMER' | 'SUPPLIER'): Observable<CounterpartReview> {
    return this.http.get<CounterpartReview>(`${this.apiUrl}/review/${subjectType}`);
  }

  issuerStanding(): Observable<IssuerStanding> {
    return this.http.get<IssuerStanding>(this.standingUrl);
  }

  /** Answer for sending despite the company's state. The server asks for a fresh proof of identity. */
  overrideIssuerStanding(reason: string): Observable<IssuerStanding> {
    return this.http.post<IssuerStanding>(`${this.standingUrl}/override`, { reason });
  }
}
