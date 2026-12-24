import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { documentRoute, type DocumentType } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';

export type PartnerKind = 'customer' | 'supplier';

export interface StatementMovement {
  date: string;
  kind: string;
  documentId: string;
  reference: string | null;
  amount: number;
  balance: number;
}

export interface PartnerStatement {
  partnerId: string;
  partnerName: string;
  currencyCode: string;
  currencies: string[];
  from: string;
  to: string;
  openingBalance: number;
  movements: StatementMovement[];
  totals: { increases: number; decreases: number };
  closingBalance: number;
}

/** What the documents state and what the ledger holds, in one currency. `difference` is the first less the second. */
export interface TieOutTotal {
  currencyCode: string;
  subledger: number;
  ledger: number;
  difference: number;
}

export interface TieOutGap extends TieOutTotal {
  /** Null for lines of the control account that name nobody. */
  partyId: string | null;
  partyName: string | null;
}

/** The subledger against its control accounts on one date (audit 2026-12-21, C-08). */
export interface PartnerTieOut {
  asOf: string;
  totals: TieOutTotal[];
  gaps: TieOutGap[];
  tied: boolean;
}

/** Statements of account (audit H-17): one partner's documents and running balance. */
@Injectable({ providedIn: 'root' })
export class StatementsService {
  private readonly http = inject(HttpClient);

  statement(kind: PartnerKind, partnerId: string, query: { from?: string; to?: string; currency?: string | null }): Observable<PartnerStatement> {
    let params = new HttpParams();
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
    if (query.currency) params = params.set('currency', query.currency);
    return this.http.get<PartnerStatement>(`${this.base(kind)}/${partnerId}/statement`, { params });
  }

  tieOut(kind: PartnerKind, asOf?: string): Observable<PartnerTieOut> {
    return this.http.get<PartnerTieOut>(`${this.base(kind)}/statements/tie-out`, { params: asOf ? { asOf } : {} });
  }

  private base(kind: PartnerKind): string {
    return `${environment.apiUrl}/${kind === 'customer' ? 'customers' : 'suppliers'}`;
  }
}

/** The document each kind of statement line is, so its address is the one the whole product uses. */
const DOCUMENTS: Readonly<Record<string, DocumentType>> = {
  invoice: 'SALES_INVOICE',
  credit_note: 'SALES_INVOICE',
  debit_note: 'SALES_INVOICE',
  bill: 'VENDOR_BILL',
  bill_void: 'VENDOR_BILL',
  payment: 'VENDOR_PAYMENT',
  payment_void: 'VENDOR_PAYMENT',
  vendor_debit_note: 'VENDOR_DEBIT_NOTE',
  vendor_debit_note_void: 'VENDOR_DEBIT_NOTE',
  journal_entry: 'JOURNAL_ENTRY',
};

/** Where a statement line opens, relative to the company (`appLink`); null for one with no page of its own. */
export function statementLineRoute(kind: string, documentId: string): string | null {
  const type = DOCUMENTS[kind];
  return type ? documentRoute(type, documentId) : null;
}
