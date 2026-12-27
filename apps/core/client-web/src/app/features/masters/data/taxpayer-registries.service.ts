import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { RegisteredTaxpayerKind, TaxpayerStatus } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import type { Page } from '../../../core/api/page';

export type RegistryVersionStatus =
  | 'RECEIVED'
  | 'READING'
  | 'QUARANTINED'
  | 'RELEASED'
  | 'ACTIVE'
  | 'SUPERSEDED'
  | 'REJECTED'
  | 'DISCARDED'
  | 'FAILED';

export type RegistryWarningCode = 'first_version' | 'removed' | 'status_changed' | 'name_changed' | 'added' | 'overtaken';
export type RegistryChangeKind = 'status_changed' | 'name_changed' | 'removed' | 'added';

/** One file of the registry: what it brought, how it compares with the one in force and who decided on it. */
export interface RegistryVersion {
  id: number;
  status: RegistryVersionStatus;
  publishedOn: string;
  fileName: string;
  fileBytes: number;
  fileSha256: string;
  rowCount: number | null;
  companyCount: number | null;
  activeCount: number | null;
  exceptionCount: number | null;
  doubtfulCount: number | null;
  correctedCount: number | null;
  added: number | null;
  removed: number | null;
  statusChanged: number | null;
  nameChanged: number | null;
  report: {
    transitions: Array<{ from: TaxpayerStatus; to: TaxpayerStatus; count: number }>;
    examples: Partial<Record<RegistryChangeKind, Array<{ taxId: string; name: string; from: string | null; to: string | null }>>>;
  } | null;
  warnings: Array<{ code: RegistryWarningCode; count?: number; limit?: number; version?: number }>;
  rejection: { reason: string; line?: number; column?: number } | null;
  restoresId: number | null;
  /** Null when the platform collected it. */
  uploadedBy: string | null;
  uploadedByName: string | null;
  uploadedAt: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  activatedAt: string | null;
  fileKept: boolean;
}

export interface RegistrySettings {
  mode: 'OBSERVE' | 'ACTIVE';
  stopSuspendedIssuer: boolean;
  showIndividualNames: boolean;
  maxRemovedBp: number;
  maxStatusChangedBp: number;
  maxNameChangedBp: number;
  maxAddedBp: number;
  warnAfterDays: number;
  alertAfterDays: number;
  individualHistoryDays: number;
  sourceFileDays: number;
}

export interface RegistryOverview {
  countryCode: string;
  authority: string;
  publication: string;
  publishedAt: string;
  settings: RegistrySettings;
  inForce: RegistryVersion | null;
  ageDays: number | null;
  freshness: 'none' | 'current' | 'late' | 'stale';
  moving: RegistryVersion | null;
  waiting: RegistryVersion[];
  openCorrections: number;
}

export interface RegistryEntryView {
  taxId: string;
  kind: RegisteredTaxpayerKind;
  legalName: string;
  sourceName: string | null;
  status: TaxpayerStatus;
  regimeKey: string | null;
  activity: string | null;
  startedOn: string | null;
}

export interface RegisteredTaxpayerRecord {
  entry: RegistryEntryView | null;
  history: Array<RegistryEntryView & { until: string; removed: boolean }>;
}

export interface NameCorrection {
  id: string;
  taxId: string;
  status: 'PROPOSED' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN' | 'LAPSED';
  previousValue: string;
  correctedValue: string;
  reason: string;
  proposedBy: string;
  proposedByName: string | null;
  proposedAt: string;
}

/** The registries of taxpayers the platform keeps, one per market that publishes one (ADR-0034). */
@Injectable({ providedIn: 'root' })
export class TaxpayerRegistriesService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/taxpayer-registries`;

  all(): Observable<RegistryOverview[]> {
    return this.http.get<RegistryOverview[]>(this.apiUrl);
  }

  one(country: string): Observable<RegistryOverview> {
    return this.http.get<RegistryOverview>(`${this.apiUrl}/${country}`);
  }

  configure(country: string, settings: RegistrySettings): Observable<RegistryOverview> {
    return this.http.put<RegistryOverview>(`${this.apiUrl}/${country}/settings`, settings);
  }

  versions(country: string, page: number, pageSize: number): Observable<Page<RegistryVersion>> {
    return this.http.get<Page<RegistryVersion>>(`${this.apiUrl}/${country}/versions`, { params: paging(page, pageSize) });
  }

  /** The file exactly as downloaded: the server opens it, reads it and refuses what is not the registry. */
  send(country: string, file: File, publishedOn: string | null): Observable<RegistryVersion> {
    const body = new FormData();
    if (publishedOn) body.append('publishedOn', publishedOn);
    body.append('file', file, file.name);
    return this.http.post<RegistryVersion>(`${this.apiUrl}/${country}/versions`, body);
  }

  decide(country: string, versionId: number, decision: 'release' | 'discard' | 'restore', reason: string): Observable<RegistryVersion> {
    return this.http.post<RegistryVersion>(`${this.apiUrl}/${country}/versions/${versionId}/${decision}`, { reason });
  }

  taxpayer(country: string, taxId: string): Observable<RegisteredTaxpayerRecord> {
    return this.http.get<RegisteredTaxpayerRecord>(`${this.apiUrl}/${country}/taxpayers/${encodeURIComponent(taxId)}`);
  }

  doubtfulNames(country: string, page: number, pageSize: number): Observable<Page<RegistryEntryView>> {
    return this.http.get<Page<RegistryEntryView>>(`${this.apiUrl}/${country}/doubtful-names`, { params: paging(page, pageSize) });
  }

  openCorrections(country: string, page: number, pageSize: number): Observable<Page<NameCorrection>> {
    return this.http.get<Page<NameCorrection>>(`${this.apiUrl}/${country}/corrections`, { params: paging(page, pageSize).set('status', 'PROPOSED') });
  }

  proposeName(country: string, correction: { taxId: string; name: string; reason: string }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(`${this.apiUrl}/${country}/corrections`, correction);
  }

  decideName(country: string, id: string, decision: 'APPROVED' | 'DECLINED' | 'WITHDRAWN'): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${country}/corrections/${id}/decision`, { decision });
  }
}

function paging(page: number, pageSize: number): HttpParams {
  return new HttpParams().set('page', page).set('pageSize', pageSize);
}
