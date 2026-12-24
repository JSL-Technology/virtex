import { Consent } from '@virtex/shared/types';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { AuthorityMessageView } from '@virtex/shared/ui-i18n';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { FiscalNoticeView, FiscalSubmissionStatus } from '../../../core/services/einvoicing';

export type ContingencyScope = 'TOTAL' | 'PARTIAL';

export interface ContingencyBranch {
  id: string;
  code: string;
  name: string;
}

/** A contingency of electronic invoicing the company declared to its authority (R-03). */
export interface Contingency {
  id: string;
  scope: ContingencyScope;
  /** The branches a partial one covers; empty for the whole company. */
  branches: ContingencyBranch[];
  reason: string;
  authorityReference: string | null;
  startedAt: string;
  endedAt: string | null;
  endNote: string | null;
  /** The last moment a paper document may be issued under it. */
  expiresAt: string;
  /** Open past its term: what is issued on paper now is not covered. */
  exceeded: boolean;
  /** The last moment to send the documents that replace the paper ones; null while it is open. */
  replacementDeadline: string | null;
  documents: number;
  pending: number;
  inProcess: number;
  attention: number;
  replaced: number;
}

/** What the company may declare, and what it declared. */
export interface ContingencyOverview {
  /** Null where the market's authority has no such regime: nothing is shown. */
  regime: {
    authority: string;
    termDays: number;
    replacementDays: number;
    issuesElectronically: boolean;
    branches: ContingencyBranch[];
  } | null;
  contingencies: Contingency[];
}

export type ReplacementState = 'PENDING' | 'IN_PROCESS' | 'ATTENTION' | 'REPLACED';

/** A document issued on paper under a contingency, and the electronic one that replaces it. */
export interface PaperDocument {
  contingencyId: string;
  kind: 'INVOICE' | 'POS_SALE' | 'POS_RETURN' | 'PURCHASE';
  invoiceId: string | null;
  posSaleId: string | null;
  posSaleReturnId: string | null;
  vendorBillId: string | null;
  fiscalNumber: string;
  documentType: string;
  electronicType: string;
  issuedOn: string;
  party: string | null;
  total: number;
  currencyCode: string;
  state: ReplacementState;
  deadline: string | null;
  overdue: boolean;
  replacement: {
    submissionId: string;
    fiscalNumber: string | null;
    status: FiscalSubmissionStatus;
    /** Why the authority holds nothing valid under it; null where it may hold something. */
    cause: 'REJECTED' | 'NEVER_DELIVERED' | null;
    authorityMessages: AuthorityMessageView[];
    notice: FiscalNoticeView | null;
    /** Why its market's rules refused it before it was sent. */
    refusal: Array<{ messageKey: string; params: Record<string, unknown> }>;
  } | null;
}

export interface PaperDocumentPage {
  items: PaperDocument[];
  counts: Record<ReplacementState, number>;
}

/** What a batch did, and where the next one starts; `next` is null once all were looked at. */
export interface ReplacementBatch {
  replaced: Array<{ number: string; replacement: string | null }>;
  failed: Array<{ number: string; messageKey: string; params: Record<string, unknown> }>;
  next: string | null;
}

/**
 * The contingencies of electronic invoicing: declaring and ending them, and replacing what was
 * issued on paper meanwhile. The declaration is made at the authority's own portal; here it is
 * recorded, which is what allows the paper documents to be issued.
 */
@Injectable({ providedIn: 'root' })
export class FiscalContingencyService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/einvoicing/contingencies`;

  overview(): Observable<ContingencyOverview> {
    return this.http.get<ContingencyOverview>(this.base);
  }

  declare(input: { scope: ContingencyScope; branchIds?: string[]; reason: string; authorityReference?: string; startedAt: string }): Observable<Contingency> {
    return this.http.post<Contingency>(this.base, input);
  }

  end(id: string, input: { endedAt: string; note?: string }, _asked: Consent<'end_contingency'>): Observable<Contingency> {
    return this.http.post<Contingency>(`${this.base}/${id}/end`, input);
  }

  documents(query: { contingencyId: string; state?: ReplacementState; limit: number; offset: number }): Observable<PaperDocumentPage> {
    let params = new HttpParams().set('contingencyId', query.contingencyId).set('limit', query.limit).set('offset', query.offset);
    if (query.state) params = params.set('state', query.state);
    return this.http.get<PaperDocumentPage>(`${this.base}/documents`, { params });
  }

  /** Issues the electronic document that replaces one, and sends it to the authority. */
  replace(document: PaperDocument, _asked: Consent<'replace_paper_document'>): Observable<{ fiscalNumber: string | null }> {
    const { invoiceId, posSaleId, posSaleReturnId, vendorBillId } = document;
    const ref = Object.fromEntries(Object.entries({ invoiceId, posSaleId, posSaleReturnId, vendorBillId }).filter(([, id]) => id));
    return this.http.post<{ fiscalNumber: string | null }>(`${this.base}/replacements`, ref);
  }

  /**
   * Some of the pending ones, in the order they were issued; `after` is the previous answer's `next`.
   * One consent covers every batch: what was asked is whether to replace them all.
   */
  replaceSome(contingencyId: string, limit: number, after: string | null, _asked: Consent<'replace_paper_documents'>): Observable<ReplacementBatch> {
    return this.http.post<ReplacementBatch>(`${this.base}/${contingencyId}/replacements`, { limit, ...(after ? { after } : {}) });
  }

  /** Sends again, corrected, a replacement the authority rejected or never received. */
  reissue(submissionId: string, consent: Consent<'reissue_paper_replacement'>): Observable<{ fiscalNumber: string | null }> {
    return this.http.post<{ fiscalNumber: string | null }>(`${this.base}/replacements/${submissionId}/reissue`, { reason: consent.reason });
  }
}
