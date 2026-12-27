import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Consent, CertificateHolderKind, CounterpartyDeliveryStatusValue, FiscalSubmissionStatusValue, ReceivedAnswerVerdict } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';
import { authorizing } from './step-up-actions';
import type { FiscalRefusal } from './invoices';
import type { AuthorityMessageView } from '@virtex/shared/ui-i18n';

/**
 * A notice of this application's about a document (QA-25): a catalogue key and its data, with how
 * often the same cause was raised in a row. Never the authority's words, which are `messages`.
 */
export interface FiscalNoticeView {
  messageKey: string;
  params?: Record<string, unknown>;
  since: string;
  at: string;
  occurrences: number;
}

/**
 * One document's transmission to its authority, in any market with a regime.
 *
 * `fiscalNumber` is the number that authority gave it (an e-NCF, a folio, a CAE); `documentKey` the
 * identifier it recomputes from the document itself (the Dominican código de seguridad, a CUFE, a
 * clave de acceso); `verificationUrl` where its portal resolves the document, which is what the QR
 * of the printed representation encodes. The sealed document is not here: it is downloaded from its
 * own route by whoever may read it.
 */
export interface FiscalSubmissionView {
  id: string;
  invoiceId: string;
  countryCode: string;
  regime: string;
  fiscalNumber: string | null;
  documentType: string | null;
  status: FiscalSubmissionStatusValue;
  documentKey: string | null;
  trackingId: string | null;
  verificationUrl: string | null;
  authorization: string | null;
  /** What the authority said on its latest answer, verbatim: its words, and only its (QA-25). */
  messages: string[];
  /** The same words as the API worded them: each in the reader's language where the market's catalogue knows it. */
  authorityMessages?: AuthorityMessageView[];
  /** What this application has to say of where the document stands, one cause at a time (QA-25). */
  notice?: FiscalNoticeView | null;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  /** When the outbox stopped and handed the document to a person; null while it is still retried. */
  reviewRequiredAt?: string | null;
  /** Why the regime refused to build the document, the last time it did (QA-05). */
  refusal?: FiscalRefusal | null;
  sentAt: string | null;
  respondedAt: string | null;
}

/**
 * A signing certificate as the settings screen shows it.
 *
 * Named for what it is rather than for one authority's document: the type was `SigningCertificateView`
 * and this service `ecfUrl`, which is the Dominican e-CF in a screen eight markets use.
 */
export interface FiscalCertificateView {
  id: string;
  alias: string;
  subjectCommonName?: string;
  serialNumber?: string;
  notBefore?: string;
  notAfter?: string;
  /** The regime it signs for (`DGII`, `CFDI`, `DIAN`…): one active certificate per regime. */
  regime?: string;
  /** The identifier the certificate was issued to, without separators. */
  holderTaxId?: string | null;
  /** `company`: issued to the company's identifier. `person`: to a natural person's. */
  holderKind?: CertificateHolderKind | null;
  /** The name of that identifier in the regime's market: `RNC`, `Cédula`, `RFC`, `NIT`… */
  holderIdLabel?: string | null;
  /** The tax authority the certificate signs for: `DGII`, `SAT`, `DIAN`… */
  authority?: string | null;
  issuerCommonName?: string | null;
  /** Self-signed test certificate, accepted only in development. */
  isTest?: boolean;
  isActive: boolean;
  expired: boolean;
  createdAt: string;
}

export interface CounterpartyDeliveryView {
  id: string;
  submissionId: string;
  fiscalNumber: string;
  counterpartyTaxId: string | null;
  counterpartyName: string | null;
  status: CounterpartyDeliveryStatusValue;
  endpointHost: string | null;
  reasonCode: string | null;
  acknowledgementVerified: boolean | null;
  acknowledgedAt: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  messages: string[];
  deliveredAt: string | null;
  hasAcknowledgement: boolean;
}

/** What the customer answered about a document the company issued to it (QA-16). */
export interface CustomerAnswerView {
  verdict: ReceivedAnswerVerdict;
  reason: string | null;
  customerTaxId: string | null;
  /** Whether the customer itself signed it, rather than a person whose authority is not verified. */
  verified: boolean;
  receivedAt: string;
}

/**
 * Client for the electronic-invoicing API: certificate management and per-invoice transmission
 * status, in every market with a regime. The authorised ranges are every market's
 * (`FiscalSettingsService.ranges`); the periodic returns are `FiscalReturnsService`'s.
 */
@Injectable({ providedIn: 'root' })
export class EinvoicingService {
  private http = inject(HttpClient);
  private baseUrl = `${environment.apiUrl}/einvoicing`;

  // ── Certificates ──────────────────────────────────────────────────────────
  listCertificates(): Observable<FiscalCertificateView[]> {
    return this.http.get<FiscalCertificateView[]>(`${this.baseUrl}/certificates`);
  }

  uploadCertificate(file: File, password: string, alias: string): Observable<FiscalCertificateView> {
    const form = new FormData();
    form.append('file', file);
    form.append('password', password);
    form.append('alias', alias);
    return this.http.post<FiscalCertificateView>(`${this.baseUrl}/certificates`, form);
  }

  deactivateCertificate(certificate: Pick<FiscalCertificateView, 'id' | 'alias'>, consent: Consent<'deactivate_certificate'>): Observable<{ success: boolean }> {
    return this.http.delete<{ success: boolean }>(
      `${this.baseUrl}/certificates/${certificate.id}`,
      authorizing('deactivate_certificate', { certificate: certificate.alias }),
    );
  }

  // ── Per-invoice e-CF ──────────────────────────────────────────────────────
  /**
   * Where this invoice's document stands with its authority, or `null` when it owes none.
   *
   * `null` is an ordinary answer, not a failure: a tenant with no certificate has no submission
   * for any invoice, and this is asked on every document open. The endpoint used to answer `404`,
   * so the browser logged a failed request each time and the caller had to catch an error to
   * learn something normal.
   */
  getInvoiceStatus(invoiceId: string): Observable<FiscalSubmissionView | null> {
    return this.http.get<FiscalSubmissionView | null>(`${this.baseUrl}/invoices/${invoiceId}/status`);
  }

  /** Transmit it now, or ask the authority again about one already sent. */
  submitInvoice(invoiceId: string, consent: Consent<'submit_fiscal_document'>): Observable<FiscalSubmissionView> {
    return this.http.post<FiscalSubmissionView>(`${this.baseUrl}/invoices/${invoiceId}/submit`, {});
  }

  /**
   * A person authorizes resending a document of unknown fate (H-02). Requires a fresh step-up
   * (`RECONCILE_FISCAL_DOCUMENT`) and a reason, which is kept as evidence.
   */
  authorizeRetransmission(submissionId: string, consent: Consent<'authorize_retransmission'>): Observable<FiscalSubmissionView> {
    return this.http.post<FiscalSubmissionView>(`${this.baseUrl}/regime/submissions/${submissionId}/authorize-retransmission`, { reason: consent.reason });
  }

  /** A person records the handle the authority gave the document; it is confirmed with the authority at once. */
  recordAuthorityHandle(submissionId: string, trackingId: string, consent: Consent<'record_authority_handle'>): Observable<FiscalSubmissionView> {
    return this.http.post<FiscalSubmissionView>(`${this.baseUrl}/regime/submissions/${submissionId}/authority-handle`, { trackingId, reason: consent.reason });
  }

  /** The same, from the fiscal-settings screen, where a submission is known by its own id. */
  retrySubmission(submissionId: string): Observable<FiscalSubmissionView> {
    return this.http.post<FiscalSubmissionView>(`${this.baseUrl}/regime/submissions/${submissionId}/retry`, {});
  }

  downloadXml(invoiceId: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/invoices/${invoiceId}/xml`, { responseType: 'blob' });
  }

  // ── Delivery to the buyer's electronic receptor (audit 2026-12-12, N-01) ─────
  /** `null` when the document has no delivery: a consumer, or not yet swept into the outbox. */
  getDelivery(invoiceId: string): Observable<CounterpartyDeliveryView | null> {
    return this.http.get<CounterpartyDeliveryView | null>(`${this.baseUrl}/invoices/${invoiceId}/delivery`);
  }

  /** Another attempt now. Safe to repeat: a delivered document is refused, a pending one is leased. */
  retryDelivery(invoiceId: string): Observable<CounterpartyDeliveryView> {
    return this.http.post<CounterpartyDeliveryView>(`${this.baseUrl}/invoices/${invoiceId}/delivery/retry`, {});
  }

  downloadAcknowledgement(invoiceId: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/invoices/${invoiceId}/delivery/acknowledgement`, { responseType: 'blob' });
  }

  /** What the buyer answered about the document; `null` while it answered nothing. */
  getCustomerAnswer(invoiceId: string): Observable<CustomerAnswerView | null> {
    return this.http.get<CustomerAnswerView | null>(`${this.baseUrl}/invoices/${invoiceId}/customer-answer`);
  }
}
