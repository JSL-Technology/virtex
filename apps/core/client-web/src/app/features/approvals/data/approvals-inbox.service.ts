import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';

/** One document waiting for a decision, from any source (`GET /approvals/inbox`). */
export interface PendingDecision {
  source: string;
  id: string;
  documentTypeKey: string;
  number: string | null;
  party: string | null;
  amount: number | null;
  currencyCode: string | null;
  requestedAt: string | null;
  route: string | null;
  step: number | null;
  canDecide: boolean;
  blockedReasonKey: string | null;
  /** The version shown, sent back with the decision; `null` where the source does not version. */
  version: number | null;
}

/**
 * The approvals inbox (QA A-11): workflow requests, purchase orders and requisitions in one list,
 * each decision routed back to the module that owns the document and enforces its rules.
 */
@Injectable({ providedIn: 'root' })
export class ApprovalsInboxService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/approvals/inbox`;

  pending(): Observable<PendingDecision[]> {
    return this.http.get<PendingDecision[]>(this.apiUrl);
  }

  /** The decision is taken on the version listed; refused (409) if the document moved on (QA-003). */
  approve(decision: Pick<PendingDecision, 'source' | 'id' | 'version'>, comment?: string): Observable<unknown> {
    return this.http.post(`${this.apiUrl}/${decision.source}/${decision.id}/approve`, {
      comment,
      expectedVersion: decision.version ?? undefined,
    });
  }

  reject(decision: Pick<PendingDecision, 'source' | 'id' | 'version'>, reason: string): Observable<unknown> {
    return this.http.post(`${this.apiUrl}/${decision.source}/${decision.id}/reject`, {
      reason,
      expectedVersion: decision.version ?? undefined,
    });
  }
}
