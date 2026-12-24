import type { RecordDestinationType } from '@virtex/shared/types';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, catchError } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';
import { readBlobError } from '../../core/http/read-blob-error';

export type InboundMailPurpose = 'BILLS' | 'ORDERS';
export type InboundMessageStatus = 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'NEEDS_REVIEW' | 'REJECTED' | 'FAILED' | 'DISMISSED';

export interface InboundMailbox {
  purpose: InboundMailPurpose;
  /** Null when the deployment has no domain to receive at. */
  address: string | null;
  active: boolean;
  allowedSenders: string[];
  updatedAt: string;
}

/**
 * Why an attachment was not kept, or not read: what the server's inspection found in its bytes
 * (empty, too large, a type its purpose does not take, macros, a password, an archive that unpacks
 * to far more than a document, an image that does not decode, malware the scanner recognised, a
 * file too large or complex for the scanner to judge whole); `count`: beyond the most one message
 * is read for; `not_in_plan` and `reader_unavailable`: one only a model could read, where the plan
 * has none or it did not answer.
 */
export type AttachmentRefusal =
  | 'empty'
  | 'too_large'
  | 'not_allowed'
  | 'macros'
  | 'encrypted'
  | 'unpacks_too_large'
  | 'unreadable_image'
  | 'infected'
  | 'unscannable'
  | 'count'
  | 'not_in_plan'
  | 'reader_unavailable';

export interface RefusedAttachment {
  fileName: string;
  reason: AttachmentRefusal;
}

export interface InboundMessage {
  id: string;
  from: string;
  fromName: string | null;
  subject: string;
  receivedAt: string;
  status: InboundMessageStatus;
  reason: string | null;
  records: Array<{ type: RecordDestinationType; id: string; label: string }>;
  /** What a person needs to finish it; its shape is the purpose's own. */
  review: Record<string, unknown> | null;
  attachments: Array<{ id: string; fileName: string; mimeType: string; size: number }>;
  /** Attachments the mailbox did not keep: refused by their bytes, so there is nothing to open. */
  skippedAttachments: RefusedAttachment[];
}

/** The company's mail addresses for supplier bills and customer orders, and what arrives at them. */
@Injectable({ providedIn: 'root' })
export class InboundMailService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/inbound-mail`;

  mailboxes(): Observable<{ configured: boolean; mailboxes: InboundMailbox[] }> {
    return this.http.get<{ configured: boolean; mailboxes: InboundMailbox[] }>(`${this.url}/mailboxes`);
  }

  /** Create the address, or the one it already has: two windows asking at once get the same. */
  create(purpose: InboundMailPurpose): Observable<InboundMailbox> {
    return this.http.post<InboundMailbox>(`${this.url}/mailboxes/${purpose.toLowerCase()}`, {});
  }

  /** Replace the address: the old one stops working at once. */
  rotate(purpose: InboundMailPurpose, consent: Consent<'rotate_mailbox'>): Observable<InboundMailbox> {
    return this.http.post<InboundMailbox>(`${this.url}/mailboxes/${purpose.toLowerCase()}/rotate`, {});
  }

  update(purpose: InboundMailPurpose, change: { active?: boolean; allowedSenders?: string[] }): Observable<InboundMailbox> {
    return this.http.patch<InboundMailbox>(`${this.url}/mailboxes/${purpose.toLowerCase()}`, change);
  }

  messages(purpose: InboundMailPurpose, statuses: InboundMessageStatus[] = []): Observable<InboundMessage[]> {
    const params = statuses.length ? new HttpParams().set('status', statuses.join(',')) : undefined;
    return this.http.get<InboundMessage[]>(`${this.url}/${purpose.toLowerCase()}/messages`, { params });
  }

  retry(purpose: InboundMailPurpose, id: string): Observable<{ id: string; status: InboundMessageStatus }> {
    return this.http.post<{ id: string; status: InboundMessageStatus }>(`${this.url}/${purpose.toLowerCase()}/messages/${id}/retry`, {});
  }

  dismiss(purpose: InboundMailPurpose, id: string, consent: Consent<'dismiss_inbound_message'>): Observable<{ id: string; status: InboundMessageStatus }> {
    return this.http.post<{ id: string; status: InboundMessageStatus }>(`${this.url}/${purpose.toLowerCase()}/messages/${id}/dismiss`, {});
  }

  /** Back in the inbox, as it was. */
  restore(purpose: InboundMailPurpose, id: string): Observable<{ id: string; status: InboundMessageStatus }> {
    return this.http.post<{ id: string; status: InboundMessageStatus }>(`${this.url}/${purpose.toLowerCase()}/messages/${id}/restore`, {});
  }

  attachment(purpose: InboundMailPurpose, id: string, attachmentId: string): Observable<Blob> {
    return this.http
      .get(`${this.url}/${purpose.toLowerCase()}/messages/${id}/attachments/${attachmentId}`, { responseType: 'blob' })
      .pipe(catchError(readBlobError));
  }
}
