import { Injectable, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';
import { refreshable } from '../http/reads/refreshable';

/** An invitation waiting for the signed-in person's answer. */
export interface ReceivedInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  roleName: string;
  invitedByName: string | null;
  expiresAt: string;
  createdAt: string;
}

/**
 * Invitations to join another organization with the SAME account.
 *
 * An organization can no longer add an existing account to itself: it can only ask. The request
 * waits here until the person accepts or declines it from their own session; nothing about their
 * account changes before that.
 */
@Injectable({ providedIn: 'root' })
export class OrganizationInvitationsService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/invitations`;

  readonly read = refreshable(() => this.http.get<ReceivedInvitation[]>(`${this.apiUrl}/received`));
  readonly received = computed<ReceivedInvitation[]>(() => this.read.value() ?? []);

  accept(id: string): Observable<{ messageKey: string; organizationId: string }> {
    return this.http
      .post<{ messageKey: string; organizationId: string }>(`${this.apiUrl}/${id}/accept`, {})
      .pipe(tap(() => this.drop(id)));
  }

  decline(id: string, consent: Consent<'decline_invitation'>): Observable<{ messageKey: string }> {
    return this.http
      .post<{ messageKey: string }>(`${this.apiUrl}/${id}/decline`, {})
      .pipe(tap(() => this.drop(id)));
  }

  private drop(id: string): void {
    this.read.update((list) => list.filter((invitation) => invitation.id !== id));
  }
}
