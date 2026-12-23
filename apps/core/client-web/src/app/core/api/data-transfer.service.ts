import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DownloadedFile, fileFromResponse } from '../files/browser-files';
import { readBlobError } from '../http/read-blob-error';

export type DataTransferFormat = 'csv' | 'xlsx';
export type DataTransferStatus = 'COMPLETED' | 'VALIDATED' | 'FAILED' | 'PARTIAL';

export interface DataTransferDataset {
  id: string;
  labelKey: string;
  /** What to know before importing it, when the dataset has rules a template cannot show. */
  hintKey?: string | null;
  importable: boolean;
  columns: Array<{ key: string; required: boolean }>;
}

/** A row-level problem, in the API's error contract (`key` + `params`). */
export interface DataTransferProblem {
  row: number;
  column?: string;
  key: string;
  params: Record<string, unknown>;
}

export interface DataTransferRun {
  id: string;
  kind: 'EXPORT' | 'IMPORT';
  dataset: string;
  format: DataTransferFormat;
  fileName: string | null;
  status: DataTransferStatus;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  problems: DataTransferProblem[];
  userName: string | null;
  createdAt: string;
}

export interface ImportReport {
  runId: string;
  status: DataTransferStatus;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  problems: DataTransferProblem[];
  /** What is worth knowing of the rows and stopped none of them. */
  remarks: DataTransferProblem[];
}

/** Which header of a file is which key, as the server proposes it. */
export interface ColumnMappingProposal {
  headers: string[];
  sample: Array<Record<string, string>>;
  /** Header → dataset key, or null to leave the column out. */
  mapping: Record<string, string | null>;
  /** `template`: the file already uses the keys; `headers`: matched by name; `ai`: the assistant helped. */
  source: 'template' | 'headers' | 'ai';
  /** Required keys no header is mapped to yet. */
  missing: string[];
  columns: Array<{ key: string; required: boolean }>;
}

/** Export and import of the datasets the API offers (QA A-10). */
@Injectable({ providedIn: 'root' })
export class DataTransferService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/data-transfer`;

  datasets(): Observable<DataTransferDataset[]> {
    return this.http.get<DataTransferDataset[]>(`${this.apiUrl}/datasets`);
  }

  runs(kind: 'EXPORT' | 'IMPORT'): Observable<DataTransferRun[]> {
    return this.http.get<DataTransferRun[]>(`${this.apiUrl}/runs`, { params: { kind } });
  }

  export(dataset: string, format: DataTransferFormat): Observable<DownloadedFile> {
    return this.http
      .post(`${this.apiUrl}/exports`, { dataset, format }, { observe: 'response', responseType: 'blob' })
      .pipe(
        map((response) => fileFromResponse(response, `${dataset}.${format}`)),
        catchError(readBlobError),
      );
  }

  template(dataset: string): Observable<DownloadedFile> {
    return this.http
      .get(`${this.apiUrl}/datasets/${encodeURIComponent(dataset)}/template`, {
        observe: 'response',
        responseType: 'blob',
      })
      .pipe(
        map((response) => fileFromResponse(response, `${dataset}_plantilla.csv`)),
        catchError(readBlobError),
      );
  }

  /** Propose which header of a file is which key. Imports nothing. */
  columnMapping(dataset: string, file: File): Observable<ColumnMappingProposal> {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.http.post<ColumnMappingProposal>(`${this.apiUrl}/datasets/${dataset}/column-mapping`, body);
  }

  /** `mapping`, when the file is not the template: the header → key choice the person confirmed. */
  import(dataset: string, file: File, mode: 'validate' | 'commit', mapping?: Record<string, string | null> | null): Observable<ImportReport> {
    const body = new FormData();
    body.append('file', file, file.name);
    if (mapping) body.append('mapping', JSON.stringify(mapping));
    const params = new HttpParams().set('dataset', dataset).set('mode', mode);
    return this.http.post<ImportReport>(`${this.apiUrl}/imports`, body, { params });
  }
}
