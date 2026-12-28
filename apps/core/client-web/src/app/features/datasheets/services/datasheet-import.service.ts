import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { isIsoInstant, leadingIsoDate } from '@virtex/shared/formats';
import { API_URL } from '../../../core/tokens/api-url.token';
import type { CellContent } from '../components/sheet-cells';

/** Records of the ERP this person may read, with the columns they have. Names are catalogue text. */
export interface Dataset {
  id: string;
  set: string;
  columns: string[];
}

export interface ImportedRows {
  rows: CellContent[][];
  total: number;
}

interface DatasetPage {
  rows: Record<string, CellContent>[];
  total: number;
  hasMore: boolean;
}

/** What one import writes at most: beyond this, a sheet is not where to look at them. */
export const IMPORT_ROW_LIMIT = 1_000;
const PAGE_SIZE = 500;

/** A day is a day, not an instant: `2026-12-23T00:00:00.000Z` is written `2026-12-23`. */
const asCell = (value: CellContent): CellContent => (isIsoInstant(value) ? leadingIsoDate(value) : (value ?? null));

@Injectable({ providedIn: 'root' })
export class DatasheetImportService {
  private readonly http = inject(HttpClient);
  private readonly url = `${inject(API_URL)}/datasheets/import`;

  datasets(): Observable<Dataset[]> {
    return this.http.get<Dataset[]>(`${this.url}/modules`);
  }

  /** The first `IMPORT_ROW_LIMIT` records, page by page, and how many there are. */
  rows({ id, set }: Dataset, columns: string[]): Observable<ImportedRows> {
    const page = (number: number) =>
      this.http
        .post<DatasetPage>(`${this.url}/data`, { module: id, set, columns, page: number, pageSize: PAGE_SIZE })
        .pipe(map((answer) => ({ ...answer, number })));
    return page(1).pipe(
      expand(({ hasMore, number }) => (hasMore && number * PAGE_SIZE < IMPORT_ROW_LIMIT ? page(number + 1) : EMPTY)),
      reduce<DatasetPage, ImportedRows>(
        (all, { rows, total }) => ({ total, rows: [...all.rows, ...rows.map((row) => columns.map((column) => asCell(row[column])))] }),
        { rows: [], total: 0 },
      ),
    );
  }
}
