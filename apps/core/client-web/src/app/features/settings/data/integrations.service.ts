import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Consent, IntegrationEventType, OutboundFailure, PublicApiScope } from '@virtex/shared/types';
import { Observable } from 'rxjs';
import { authorizing } from '../../../core/services/step-up-actions';
import { environment } from '../../../../environments/environment';

/** `OWNER_WITHOUT_ACCESS`: live, but it stands for someone who no longer works in this company. */
export type ApiKeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'OWNER_WITHOUT_ACCESS';

export interface ApiKeyView {
  id: string;
  name: string;
  /** Its last characters, to tell one from another. */
  hint: string;
  scopes: PublicApiScope[];
  /** Of those, the ones that open nothing today because the person it acts as lost them. */
  lostScopes: PublicApiScope[];
  status: ApiKeyStatus;
  createdAt: string;
  createdBy: string | null;
  expiresAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  /** The key this one was issued in place of. */
  rotatedFromId: string | null;
}

/** `token` comes in this answer and in no other. */
export interface IssuedApiKey {
  key: ApiKeyView;
  token: string;
}

export type WebhookStatus = 'ACTIVE' | 'PAUSED' | 'DISABLED';

export interface WebhookView {
  id: string;
  name: string;
  url: string;
  events: IntegrationEventType[];
  status: WebhookStatus;
  /** Why the product stopped it: the server said that address is gone, or never answered. */
  disabledReason: 'GONE' | 'UNREACHABLE' | null;
  disabledAt: string | null;
  failingSince: string | null;
  lastSuccessAt: string | null;
  secretHint: string;
  /** Until when messages also carry the signature of the secret it replaced. */
  previousSecretExpiresAt: string | null;
  createdAt: string;
  createdBy: string | null;
  pending: number;
  failed: number;
}

export interface WebhookForm {
  name: string;
  url: string;
  events: IntegrationEventType[];
}

/** `secret` comes in this answer and in no other. */
export interface IssuedWebhookSecret {
  endpoint: WebhookView;
  secret: string;
}

export type DeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED';

export interface DeliveryAttempt {
  at: string;
  durationMs: number;
  httpStatus: number | null;
  failure: OutboundFailure | null;
  response: string | null;
}

export interface DeliveryView {
  id: string;
  eventId: string;
  type: string;
  status: DeliveryStatus;
  createdAt: string;
  nextAttemptAt: string | null;
  lastAttempt: DeliveryAttempt | null;
}

export interface DeliveryDetail extends DeliveryView {
  attempts: DeliveryAttempt[];
  /** What was sent; null for whoever may not see that kind of data. */
  message: object | null;
}

export interface DeliveryPage {
  data: DeliveryView[];
  nextCursor: string | null;
}

/** The company's keys to the public API and the addresses it tells of what happens (R-16). */
@Injectable({ providedIn: 'root' })
export class IntegrationsService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiUrl}/integrations`;

  /** What an integrator is given: where to send requests, and what may be sent. */
  readonly publicApi = `${environment.apiUrl}/public`;
  readonly contract = `${this.publicApi}/openapi.json`;

  keys(): Observable<ApiKeyView[]> {
    return this.http.get<ApiKeyView[]>(`${this.api}/api-keys`);
  }

  /** `permissions`: what the key will be able to do, in the reader's words. */
  issueKey(request: { name: string; scopes: PublicApiScope[]; expiresInDays: number }, permissions: string): Observable<IssuedApiKey> {
    return this.http.post<IssuedApiKey>(`${this.api}/api-keys`, request, authorizing('create_api_key', { api_key: request.name, permissions }));
  }

  rotateKey({ id, name }: ApiKeyView, overlapHours: number): Observable<IssuedApiKey> {
    return this.http.post<IssuedApiKey>(`${this.api}/api-keys/${id}/rotate`, { overlapHours }, authorizing('rotate_api_key', { api_key: name }));
  }

  revokeKey(id: string, _asked: Consent<'revoke_api_key'>): Observable<ApiKeyView> {
    return this.http.post<ApiKeyView>(`${this.api}/api-keys/${id}/revoke`, {});
  }

  webhooks(): Observable<WebhookView[]> {
    return this.http.get<WebhookView[]>(`${this.api}/webhooks`);
  }

  createWebhook(form: WebhookForm): Observable<IssuedWebhookSecret> {
    return this.http.post<IssuedWebhookSecret>(`${this.api}/webhooks`, form, authorizing('create_webhook', { webhook: form.name, address: form.url }));
  }

  updateWebhook(id: string, form: WebhookForm): Observable<WebhookView> {
    return this.http.put<WebhookView>(`${this.api}/webhooks/${id}`, form, authorizing('edit_webhook', { webhook: form.name, address: form.url }));
  }

  rotateWebhookSecret({ id, name }: WebhookView, overlapHours: number): Observable<IssuedWebhookSecret> {
    return this.http.post<IssuedWebhookSecret>(`${this.api}/webhooks/${id}/rotate-secret`, { overlapHours }, authorizing('rotate_webhook_secret', { webhook: name }));
  }

  pauseWebhook(id: string, _asked: Consent<'pause_webhook'>): Observable<WebhookView> {
    return this.http.post<WebhookView>(`${this.api}/webhooks/${id}/pause`, {});
  }

  resumeWebhook(id: string): Observable<WebhookView> {
    return this.http.post<WebhookView>(`${this.api}/webhooks/${id}/resume`, {});
  }

  removeWebhook(id: string, _asked: Consent<'delete_webhook'>): Observable<void> {
    return this.http.delete<void>(`${this.api}/webhooks/${id}`);
  }

  testWebhook(id: string): Observable<{ deliveryId: string }> {
    return this.http.post<{ deliveryId: string }>(`${this.api}/webhooks/${id}/test`, {});
  }

  deliveries(id: string, query: { status?: DeliveryStatus | null; cursor?: string | null }): Observable<DeliveryPage> {
    let params = new HttpParams();
    if (query.status) params = params.set('status', query.status);
    if (query.cursor) params = params.set('cursor', query.cursor);
    return this.http.get<DeliveryPage>(`${this.api}/webhooks/${id}/deliveries`, { params });
  }

  delivery(id: string, deliveryId: string): Observable<DeliveryDetail> {
    return this.http.get<DeliveryDetail>(`${this.api}/webhooks/${id}/deliveries/${deliveryId}`);
  }

  resend(id: string, deliveryId: string): Observable<void> {
    return this.http.post<void>(`${this.api}/webhooks/${id}/deliveries/${deliveryId}/resend`, {});
  }

  resendFailed(id: string): Observable<{ queued: number }> {
    return this.http.post<{ queued: number }>(`${this.api}/webhooks/${id}/deliveries/resend-failed`, {});
  }
}
