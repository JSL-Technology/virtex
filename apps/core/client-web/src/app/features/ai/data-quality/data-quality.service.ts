import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import type { Destination, DuplicateDecision, DuplicateEntityType, DuplicateReason, DuplicateStatus } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';


export interface DuplicateSuggestion {
  id: string;
  entityType: DuplicateEntityType;
  recordAId: string;
  recordBId: string;
  labelA: string;
  labelB: string;
  destinationA: Destination;
  destinationB: Destination;
  score: number;
  reasons: DuplicateReason[];
  status: DuplicateStatus;
  decidedAt: string | null;
}

export interface DuplicateList {
  total: number;
  /** Open pairs per type this person may read. */
  counts: Partial<Record<DuplicateEntityType, number>>;
  items: DuplicateSuggestion[];
  /** The types this person may decide on. Looking and deciding are two permissions. */
  decidable: DuplicateEntityType[];
}

@Injectable({ providedIn: 'root' })
export class DataQualityApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/ai/data-quality/duplicates`;

  list(query: { type?: DuplicateEntityType | null; status?: DuplicateStatus; limit?: number; offset?: number }): Observable<DuplicateList> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) params = params.set(key, String(value));
    return this.http.get<DuplicateList>(this.url, { params });
  }

  scan(): Observable<Record<string, { found: number; added: number; stale: number }>> {
    return this.http.post<Record<string, { found: number; added: number; stale: number }>>(`${this.url}/scan`, {});
  }

  decide(id: string, decision: DuplicateDecision): Observable<DuplicateSuggestion> {
    return this.http.post<DuplicateSuggestion>(`${this.url}/${id}/decision`, { decision });
  }
}
