import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import type { DatasheetModeValue } from '@virtex/shared/types';
import { API_URL } from '../../../core/tokens/api-url.token';
import type { SheetCells } from '../components/sheet-cells';
import type { ErpAnswer, ErpReference } from './erp-values';

/** What the ERP had answered when a «snapshot» book was saved. */
export interface SheetSnapshot {
  takenAt: string;
  values: Record<string, string | number>;
}

export interface DatasheetSheet {
  /** Absent until it has been saved once. */
  id?: string;
  name: string;
  index: number;
  cells: SheetCells;
  snapshot: SheetSnapshot | null;
}

export interface DatasheetBook {
  id?: string;
  name: string;
  mode: DatasheetModeValue;
  sheets: DatasheetSheet[];
}

/** A book as the list shows it. */
export interface DatasheetSummary {
  id: string;
  name: string;
  modifiedAt: string;
  owner?: { id: string; firstName: string; lastName: string } | null;
}

/** A figure a sheet can use. What it means is `datasheets.variable.<nameEn>` in the catalogue. */
export interface ERPVariable {
  nameEn: string;
  nameEs: string;
  module: string;
  params?: string[];
}

@Injectable({ providedIn: 'root' })
export class DatasheetVariablesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${inject(API_URL)}/datasheets`;

  getVariables(): Observable<ERPVariable[]> {
    return this.http.get<ERPVariable[]>(`${this.url}/variables`);
  }

  resolveVariables(variables: ErpReference[]): Observable<Record<string, ErpAnswer>> {
    return this.http.post<Record<string, ErpAnswer>>(`${this.url}/resolve-variables`, { variables });
  }

  saveBook({ id, ...book }: DatasheetBook): Observable<DatasheetBook> {
    return id ? this.http.patch<DatasheetBook>(`${this.url}/${id}`, book) : this.http.post<DatasheetBook>(this.url, book);
  }

  /** The caller's books and the ones shared with them, most recently modified first. */
  listBooks(): Observable<DatasheetSummary[]> {
    return this.http.get<DatasheetSummary[]>(this.url);
  }

  getBook(id: string): Observable<DatasheetBook> {
    return this.http.get<DatasheetBook>(`${this.url}/${id}`);
  }
}
