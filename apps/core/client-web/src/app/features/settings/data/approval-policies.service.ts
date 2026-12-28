import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';

/** Who approves what, and from which amount (`/workflows/policies`). */
@Injectable({ providedIn: 'root' })
export class ApprovalPoliciesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/workflows/policies`;

  list<Policy>(): Observable<Policy[]> {
    return this.http.get<Policy[]>(this.url);
  }

  create(policy: object): Observable<unknown> {
    return this.http.post(this.url, policy);
  }

  update(id: string, changes: object): Observable<unknown> {
    return this.http.patch(`${this.url}/${id}`, changes);
  }

  remove(id: string, consent: Consent<'delete_approval_policy'>): Observable<unknown> {
    return this.http.delete(`${this.url}/${id}`);
  }
}
