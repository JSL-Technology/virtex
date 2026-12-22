import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';

export type LedgerFindingKind = 'ACCRUAL_NOT_REVERSED' | 'ENTRY_MISTYPED' | 'YEAR_RESULT_NOT_CLEARED' | 'CONTROL_LINES_WITHOUT_PARTY';

export interface LedgerFinding {
  subject: { type: 'JOURNAL_ENTRY' | 'FISCAL_YEAR' | 'ACCOUNT'; id: string; label: string };
  date: string | null;
  amount: number | null;
  count: number | null;
  reason: { messageKey: string; params: Record<string, unknown> } | null;
}

export interface LedgerDiagnostics {
  asOf: string;
  currencyCode: string;
  findings: Array<{ kind: LedgerFindingKind; count: number; items: LedgerFinding[] }>;
}

/** What there is to correct in the books, with where to correct it. It changes nothing. */
@Injectable({ providedIn: 'root' })
export class LedgerDiagnosticsService {
  private readonly http = inject(HttpClient);

  run(): Observable<LedgerDiagnostics> {
    return this.http.get<LedgerDiagnostics>(`${environment.apiUrl}/accounting/ledger-diagnostics`);
  }
}
