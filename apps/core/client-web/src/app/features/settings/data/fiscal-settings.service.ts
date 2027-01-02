import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, map } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  DownloadedFile,
  fileFromResponse,
} from '../../../core/files/browser-files';
import { readBlobError } from '../../../core/http/read-blob-error';
import type { FiscalNoticeView } from '../../../core/services/einvoicing';
import type { AuthorityMessageView } from '@virtex/shared/ui-i18n';

/** Where the tenant is registered to collect tax, and at what rate. */
export interface TaxJurisdiction {
  id: string;
  countryCode: string;
  stateCode: string;
  county?: string | null;
  city?: string | null;
  postalCode?: string | null;
  level: 'STATE' | 'COUNTY' | 'CITY' | 'SPECIAL';
  name: string;
  /** As a fraction: `0.0825` is 8.25 %. */
  rate: number;
  isRegistered: boolean;
  sourcing: 'DESTINATION' | 'ORIGIN';
  effectiveFrom: string;
  effectiveTo?: string | null;
}

export type TaxJurisdictionInput = Omit<TaxJurisdiction, 'id'>;

/** What the server shows of the transmission channel: never the credential. */
export interface TransmissionSettings {
  countryCode: string;
  transmissionEndpoint: string | null;
  statusEndpoint: string | null;
  soapAction: string | null;
  credentialScheme: 'BEARER' | 'BASIC' | null;
  hasCredential: boolean;
  credentialUpdatedAt: string | null;
  configured: boolean;
}

export interface TransmissionSettingsInput {
  transmissionEndpoint?: string | null;
  statusEndpoint?: string | null;
  soapAction?: string | null;
  credentialScheme?: 'BEARER' | 'BASIC' | null;
  /** Write-only: sent when replaced, `null` to remove. */
  credential?: string | null;
}

/** A withholding regime the tenant maintains for itself. */
export interface WithholdingRegime {
  id: string;
  code: string;
  label: string;
  kind: 'VAT' | 'INCOME';
  rate: number;
  payers: string[];
  payees: string[];
  scope: 'SERVICES' | 'GOODS' | 'ANY';
  legalBasis: string;
  isActive: boolean;
}

export type WithholdingRegimeInput = Omit<WithholdingRegime, 'id'>;

/** What the product does and does not do in the tenant's market. */
export interface CapabilityCoverage {
  capability: string;
  /** `not-applicable`: the market has no such obligation (a US invoice carries no fiscal stamp). */
  level:
    | 'implemented'
    | 'needs-credentials'
    | 'needs-configuration'
    | 'not-implemented'
    | 'not-applicable';
  detail?: string;
  requires?: string;
}

/** A comprobante type the tenant's tax authority publishes (`GET localization/fiscal-document-types`). */
export interface FiscalDocumentTypeView {
  code: string;
  labelKey: string | null;
  /** The authority's own name, the label when the catalogue has no translation for it. */
  name: string;
  sequenceFormat: string | null;
  expirationRequired: boolean;
  isElectronic: boolean;
  side: 'sales' | 'purchase' | 'either';
  isCreditNote: boolean;
  requiresBuyerTaxId: boolean;
}

/**
 * A document type as a person reads it: `E31 · Factura de Crédito Fiscal Electrónica`.
 *
 * Every market's catalogue label starts with the code already; the authority's own name, which
 * stands in where there is none, does not. Screens that wrote the code before the label showed it
 * twice, so none of them composes it: they translate what this returns.
 */
export function fiscalDocumentTypeLabel(
  types: readonly FiscalDocumentTypeView[],
  code: string,
): string {
  const type = types.find((candidate) => candidate.code === code);
  if (!type) return code;
  return type.labelKey ?? `${type.code} · ${type.name}`;
}

export interface MarketCoverage {
  countryCode: string;
  capabilities: CapabilityCoverage[];
}

/**
 * Which of the authority's environments the tenant transmits to: pre-certification (the DGII's
 * TesteCF, where the market has one), certification, or production — the only one with legal effect.
 */
export type FiscalEnvironment = 'PRODUCTION' | 'CERTIFICATION' | 'TEST';

/** The environment the company is in, and the ones its market offers. */
export interface AuthorityEnvironment {
  environment: FiscalEnvironment;
  offered: FiscalEnvironment[];
  /**
   * What each offered environment cannot do, as message keys (audit 2026-12-13, A-04): the DGII's
   * certification environment publishes no receiver directory, so nothing is delivered there.
   */
  limitations?: Partial<Record<FiscalEnvironment, string[]>>;
}

/**
 * The exchange with the authority stopped because it refused the company's credentials (audit
 * 2026-12-13, F-02): since when, in which environment, and what the authority said.
 */
export interface AuthoritySuspension {
  since: string;
  environment: FiscalEnvironment;
  certificateId: string | null;
  /** What the authority said, joined into one text, as the log keeps it. */
  reason: string | null;
  /** What the authority said, one message at a time, worded in the reader's language where known. */
  authorityMessages?: AuthorityMessageView[];
}

/** A document no longer retried or queried automatically, which a person has to look at. */
export interface SubmissionForReview {
  id: string;
  invoiceId: string | null;
  posSaleId: string | null;
  posSaleReturnId: string | null;
  /** The purchase a document the company issued itself backs (E41, E43, E47). */
  vendorBillId?: string | null;
  fiscalNumber: string | null;
  documentType: string | null;
  status: string;
  environment: FiscalEnvironment | null;
  lastError: string | null;
  /** The authority's words on its latest answer, verbatim (QA-25). */
  messages: string[];
  /** The same words as the API worded them: each in the reader's language where the market's catalogue knows it. */
  authorityMessages?: AuthorityMessageView[];
  /** This application's notice on where the document stands, if any (QA-25). */
  notice?: FiscalNoticeView | null;
  statusPolls: number;
  reviewRequiredAt: string;
  sentAt: string | null;
}

/** One exchange with the authority, as the delivery ledger recorded it (audit 2026-12-13, H-02). */
export interface SubmissionAttempt {
  id: string;
  attempt: number;
  kind: string;
  environment: string | null;
  startedAt: string;
  finishedAt: string | null;
  delivery: string | null;
  outcome: string | null;
  httpStatus: number | null;
  trackingId: string | null;
  authorizedBy: string | null;
  /** What the authority said in this exchange, verbatim (QA-25). */
  messages?: string[];
  /** The same words as the API worded them: each in the reader's language where the market's catalogue knows it. */
  authorityMessages?: AuthorityMessageView[];
  /** This application's own word on the exchange (QA-25). */
  notice?: { messageKey: string; params?: Record<string, unknown> } | null;
}

/** One change of state of a document, written by the database itself. */
export interface SubmissionTransition {
  id: string;
  attempt: number;
  fromStatus: string | null;
  toStatus: string;
  trackingId: string | null;
  reason: string | null;
  actorId: string | null;
  reviewRequired: boolean;
  createdAt: string;
}

export interface SubmissionHistory {
  attempts: SubmissionAttempt[];
  transitions: SubmissionTransition[];
}

/**
 * The tenant's operational configuration for their market's e-invoicing regime.
 *
 * Every field is optional because the seven regimes need different subsets — asking a Chilean
 * tenant for an IBGE municipality code would be nonsense. Which ones THIS tenant needs is decided
 * by their country, and the adapter names precisely what is missing when it cannot build.
 */
export interface FiscalRegimeSettings {
  environment: FiscalEnvironment;
  establishment?: string | null;
  emissionPoint?: string | null;
  numericCode?: string | null;
  stateCode?: string | null;
  municipalityCode?: string | null;
  resolutionNumber?: string | null;
  originCity?: string | null;
  /** Chile: the SII's resolution of the company — `NroResol`, up to six digits, with its date. */
  issuerResolutionNumber?: number | null;
  /** Chile: `FchResol`, `YYYY-MM-DD`. */
  issuerResolutionDate?: string | null;
  /** The company's electronic receptor requires counterparties to authenticate first. */
  inboundAuthentication?: boolean;
}

/**
 * The services the company exposes to its counterparties as an electronic receptor, and the
 * addresses it registers with its authority. `ready` is whether they answer today.
 */
export interface ReceptorServices {
  ready: boolean;
  inboundAuthentication: boolean;
  baseUrl: string | null;
  authenticationUrl: string | null;
  receptionUrl: string | null;
  commercialApprovalUrl: string | null;
}

/**
 * A range of document numbers the authority authorised.
 *
 * `hasSecret` and never the secret itself: the CAF holds the RSA key that seals the taxpayer's
 * folios and Colombia's ClaveTécnica is what makes a CUFE theirs. Either one read back through an
 * API lets whoever reads it issue fiscal documents in the taxpayer's name, so it goes in and never
 * comes out — replacing it means uploading a new one.
 */
export interface FiscalRange {
  id: string;
  documentType: string;
  series: string;
  startsAt: number;
  endsAt: number;
  currentSequence: number;
  remaining: number;
  isActive: boolean;
  validUntil: string | null;
  authorizationCode: string | null;
  hasSecret: boolean;
  secretKind: string | null;
  /** In force with fewer than 50 numbers, or a tenth of the range, left — the server's reading. */
  runningLow: boolean;
  /** The authorisation lapsed, in the tenant's own calendar. */
  expired: boolean;
}

/** A document the authority has not received yet. */
export interface WaitingDocument {
  submissionId: string;
  fiscalNumber: string | null;
  documentType: string | null;
  invoiceId: string | null;
  posSaleId: string | null;
  posSaleReturnId: string | null;
  vendorBillId: string | null;
  issuedAt: string;
  /** Since when an outage keeps it from the authority; null where that is not why it waits. */
  owedSince: string | null;
  nextAttemptAt: string | null;
}

/** Whether the authority answers, what waits for it and how long is left to send it (QA-18). */
export interface AuthorityStatus {
  authority: string;
  exchange: {
    /** When the outage in course was found; null while the authority answers. */
    unreachableSince: string | null;
    unreachableAt: string | null;
    recoveredAt: string | null;
    /** What the authority says of its own services; null where it does not say. */
    announcedAvailable: boolean | null;
  };
  documents: {
    waiting: number;
    owedFromOutage: number;
    oldestOwedSince: string | null;
    /** Hours the market gives to send them once the authority answers again. */
    termHours: number | null;
    /** Null during the outage — the term has not started — and where nothing is owed. */
    deadline: string | null;
    overdue: boolean;
    awaitingVerdict: number;
    needsReview: number;
    oldest: WaitingDocument[];
  };
  declarations: { waiting: number; oldestWaitingSince: string | null };
}

/** Consecutive authorised numbers no document carries, which may be declared void (QA-15). */
export interface VoidableStretch {
  rangeId: string;
  documentType: string;
  series: string;
  from: number;
  to: number;
  count: number;
  /** The ends as the authority writes them. */
  firstNumber: string;
  lastNumber: string;
  /**
   * Past the last number issued; given back by a document that was withdrawn or annulled; or set
   * aside when the database was restored, because a document lost with it may carry them.
   */
  origin: 'UNISSUED' | 'RELEASED' | 'RECOVERED';
  /** Its range is in force: the next documents of its type take these numbers. */
  inForce: boolean;
  validUntil: string | null;
}

export interface VoidableNumbers {
  /** Why nothing can be declared where the company works now; null where it can. */
  limitation: { messageKey: string; params: Record<string, unknown> } | null;
  stretches: VoidableStretch[];
}

/** A stretch declared void, and where that declaration stands with the authority. */
export interface NumberVoid {
  id: string;
  documentType: string;
  sequenceFrom: string;
  sequenceTo: string;
  firstNumber: string;
  lastNumber: string;
  count: number;
  status:
    | 'PENDING'
    | 'CONTINGENCY'
    | 'SENT'
    | 'ACCEPTED'
    | 'ACCEPTED_WITH_OBSERVATIONS'
    | 'REJECTED'
    | 'ERROR';
  trackingId: string | null;
  authorityMessages: AuthorityMessageView[];
  /** This application's notice on the declaration, apart from the authority's words (QA-25). */
  notice: FiscalNoticeView | null;
  createdAt: string;
  /** The signed declaration can be downloaded. */
  hasDeclaration: boolean;
  /** Closed here and not taken by the authority yet. */
  resendable: boolean;
}

export interface RegisterFiscalRangeInput {
  documentType: string;
  series?: string;
  startsAt: number;
  endsAt: number;
  validUntil?: string;
  authorizationCode?: string;
  /** What the authority issued with the range; its kind is the market's, and the server's to know. */
  secret?: string;
}

/**
 * The fiscal configuration a tenant maintains, and the coverage statement beside it.
 *
 * These two tables are what make a document priceable in the markets where the product cannot
 * decide the rate on its own: the jurisdictions where the tenant has nexus, and the withholding
 * regimes their authority designated them for. Until they existed the rate came off the request
 * with nothing checking it; until these screens existed they were reachable only by API.
 */
/** How many electronic documents a period has, of each kind. */
export interface ArchiveCounts {
  issued: number;
  received: number;
  declared: number;
}

/** What the company has to keep: for how long, by which rule, and the months with something, newest first. */
export interface FiscalArchiveOverview {
  retentionYears: number;
  legalBasis: string | null;
  months: Array<ArchiveCounts & { month: string }>;
}

@Injectable({ providedIn: 'root' })
export class FiscalSettingsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/localization`;
  private readonly einvoicing = `${environment.apiUrl}/einvoicing/regime`;

  coverage(): Observable<MarketCoverage> {
    return this.http.get<MarketCoverage>(`${this.base}/fiscal-coverage`);
  }

  /** The comprobante types of the tenant's market, for the range forms to offer. */
  documentTypes(): Observable<FiscalDocumentTypeView[]> {
    return this.http.get<FiscalDocumentTypeView[]>(
      `${this.base}/fiscal-document-types`,
    );
  }

  jurisdictions(): Observable<TaxJurisdiction[]> {
    return this.http.get<TaxJurisdiction[]>(`${this.base}/tax-jurisdictions`);
  }

  createJurisdiction(input: TaxJurisdictionInput): Observable<TaxJurisdiction> {
    return this.http.post<TaxJurisdiction>(
      `${this.base}/tax-jurisdictions`,
      input,
    );
  }

  updateJurisdiction(
    id: string,
    input: Partial<TaxJurisdictionInput>,
  ): Observable<TaxJurisdiction> {
    return this.http.patch<TaxJurisdiction>(
      `${this.base}/tax-jurisdictions/${id}`,
      input,
    );
  }

  deleteJurisdiction(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/tax-jurisdictions/${id}`);
  }

  withholdingRegimes(): Observable<WithholdingRegime[]> {
    return this.http.get<WithholdingRegime[]>(
      `${this.base}/withholding-regimes`,
    );
  }

  createWithholdingRegime(
    input: WithholdingRegimeInput,
  ): Observable<WithholdingRegime> {
    return this.http.post<WithholdingRegime>(
      `${this.base}/withholding-regimes`,
      input,
    );
  }

  deleteWithholdingRegime(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/withholding-regimes/${id}`);
  }

  // ── E-invoicing regime ────────────────────────────────────────────────────
  //
  // The regime settings and the authorised ranges are what make six markets issuable at all: a
  // Chilean tenant cannot issue without a CAF, an Ecuadorean one without an emission point, a
  // Brazilian one without their IBGE codes. Until this existed the only way to supply any of it
  // was an INSERT, and the product refused to issue — correctly, with no way out.

  /** The tenant's channel to its authority or PAC, without the credential (FAC-EINV-04). */
  transmissionSettings(): Observable<TransmissionSettings> {
    return this.http.get<TransmissionSettings>(
      `${this.einvoicing}/transmission`,
    );
  }

  /** Requires re-authentication (`manage_fiscal_credentials`); the interceptor asks for it. */
  saveTransmissionSettings(
    input: TransmissionSettingsInput,
  ): Observable<TransmissionSettings> {
    return this.http.put<TransmissionSettings>(
      `${this.einvoicing}/transmission`,
      input,
    );
  }

  regimeSettings(): Observable<FiscalRegimeSettings | null> {
    return this.http.get<FiscalRegimeSettings | null>(
      `${this.einvoicing}/settings`,
    );
  }

  saveRegimeSettings(
    input: Partial<FiscalRegimeSettings>,
  ): Observable<FiscalRegimeSettings> {
    return this.http.put<FiscalRegimeSettings>(
      `${this.einvoicing}/settings`,
      input,
    );
  }

  authorityEnvironment(): Observable<AuthorityEnvironment> {
    return this.http.get<AuthorityEnvironment>(
      `${this.einvoicing}/environment`,
    );
  }

  /** Re-authenticated on the server: it decides whether documents have legal effect. */
  setAuthorityEnvironment(
    environment: FiscalEnvironment,
  ): Observable<AuthorityEnvironment> {
    return this.http.put<AuthorityEnvironment>(
      `${this.einvoicing}/environment`,
      { environment },
    );
  }

  authoritySuspension(): Observable<{
    suspension: AuthoritySuspension | null;
  }> {
    return this.http.get<{ suspension: AuthoritySuspension | null }>(
      `${this.einvoicing}/authority/suspension`,
    );
  }

  /** The state of the exchange: an outage, what waits and until when it may be sent. */
  authorityStatus(): Observable<AuthorityStatus> {
    return this.http.get<AuthorityStatus>(
      `${this.einvoicing}/authority/status`,
    );
  }

  /** Re-authenticated on the server: it restarts transmissions with legal effect. */
  resumeAuthority(): Observable<{ requeued: number }> {
    return this.http.post<{ requeued: number }>(
      `${this.einvoicing}/authority/resume`,
      {},
    );
  }

  submissionsForReview(): Observable<SubmissionForReview[]> {
    return this.http.get<SubmissionForReview[]>(
      `${this.einvoicing}/submissions/review`,
    );
  }

  /** Every exchange with the authority and every change of state of one document (H-02). */
  submissionHistory(id: string): Observable<SubmissionHistory> {
    return this.http.get<SubmissionHistory>(
      `${this.einvoicing}/submissions/${id}/history`,
    );
  }

  /** Re-authenticated on the server (`RECONCILE_FISCAL_DOCUMENT`): resend a document of unknown fate. */
  authorizeRetransmission(id: string, reason: string): Observable<unknown> {
    return this.http.post(
      `${this.einvoicing}/submissions/${id}/authorize-retransmission`,
      { reason },
    );
  }

  /** Re-authenticated on the server: the handle the authority's portal shows, confirmed with it at once. */
  recordAuthorityHandle(
    id: string,
    trackingId: string,
    reason: string,
  ): Observable<unknown> {
    return this.http.post(
      `${this.einvoicing}/submissions/${id}/authority-handle`,
      { trackingId, reason },
    );
  }

  retrySubmission(id: string): Observable<unknown> {
    return this.http.post(`${this.einvoicing}/submissions/${id}/retry`, {});
  }

  /** The company's electronic receptor, where its market has one; `null` elsewhere. */
  receptorServices(): Observable<ReceptorServices | null> {
    return this.http.get<ReceptorServices | null>(
      `${environment.apiUrl}/einvoicing/received/services`,
    );
  }

  ranges(): Observable<FiscalRange[]> {
    return this.http.get<FiscalRange[]>(`${this.einvoicing}/ranges`);
  }

  registerRange(input: RegisterFiscalRangeInput): Observable<FiscalRange> {
    return this.http.post<FiscalRange>(`${this.einvoicing}/ranges`, input);
  }

  /**
   * Retires a range, or puts a superseded one back in force (retiring the one in force for its type
   * and series). The row stays on file either way, because past documents were issued under it.
   */
  setRangeActive(id: string, isActive: boolean): Observable<FiscalRange> {
    return this.http.patch<FiscalRange>(`${this.einvoicing}/ranges/${id}`, {
      isActive,
    });
  }

  // ── Numbers that will never be used (QA-15) ───────────────────────────────

  /** The numbers that may be declared void; null in a market whose authority takes no such declaration. */
  voidableNumbers(): Observable<VoidableNumbers | null> {
    return this.http.get<VoidableNumbers | null>(
      `${environment.apiUrl}/einvoicing/sequences/voidable`,
    );
  }

  numberVoids(): Observable<NumberVoid[]> {
    return this.http.get<NumberVoid[]>(
      `${environment.apiUrl}/einvoicing/messages`,
      { params: { kind: 'NUMBER_RANGE_VOID' } },
    );
  }

  /** Closes the numbers for good and declares them; for a stretch already closed, declares it again. */
  voidNumbers(input: {
    type: string;
    from: number;
    to: number;
  }): Observable<NumberVoid> {
    return this.http.post<NumberVoid>(
      `${environment.apiUrl}/einvoicing/sequences/void`,
      input,
    );
  }

  /** The signed declaration, as it was sent. */
  downloadDeclaration(id: string): Observable<Blob> {
    return this.http.get(
      `${environment.apiUrl}/einvoicing/messages/${id}/xml`,
      { responseType: 'blob' },
    );
  }

  // ── The company's own copy of its electronic documents (R-06) ─────────────

  fiscalArchive(): Observable<FiscalArchiveOverview> {
    return this.http.get<FiscalArchiveOverview>(
      `${environment.apiUrl}/einvoicing/archive`,
    );
  }

  /** A month (`2026-12`) or a year (`2026`) of them, in a ZIP named by the server. */
  downloadFiscalArchive(period: string): Observable<DownloadedFile> {
    return this.http
      .get(`${environment.apiUrl}/einvoicing/archive/download`, {
        params: { period },
        responseType: 'blob',
        observe: 'response',
      })
      .pipe(
        map((response) => fileFromResponse(response, `${period}.zip`)),
        catchError(readBlobError),
      );
  }
}
