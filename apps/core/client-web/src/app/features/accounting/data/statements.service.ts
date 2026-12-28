import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import type { OwedMovementKind, PartnerStatement } from '@virtex/shared/types';

import { environment } from '../../../../environments/environment';

export type PartnerKind = 'customer' | 'supplier';

/** Statements of account (audit H-17): one partner's documents and running balance. */
@Injectable({ providedIn: 'root' })
export class StatementsService {
  private readonly http = inject(HttpClient);

  statement(kind: PartnerKind, partnerId: string, query: { from?: string; to?: string; currency?: string | null }): Observable<PartnerStatement> {
    let params = new HttpParams();
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
    if (query.currency) params = params.set('currency', query.currency);
    const base = kind === 'customer' ? 'customers' : 'suppliers';
    return this.http.get<PartnerStatement>(`${environment.apiUrl}/${base}/${partnerId}/statement`, { params });
  }
}

/** The page of the document behind each kind of line; a receipt has none of its own. */
const DOCUMENT_PAGE: Record<OwedMovementKind, string | null> = {
  invoice: '/invoices',
  invoice_void: '/invoices',
  debit_note: '/invoices',
  debit_note_void: '/invoices',
  credit_note: '/invoices',
  credit_note_void: '/invoices',
  receipt: null,
  receipt_void: null,
  bill: '/accounts-payable',
  bill_void: '/accounts-payable',
  payment: '/accounts-payable/payments',
  payment_void: '/accounts-payable/payments',
  vendor_debit_note: '/accounts-payable/debit-notes',
  vendor_debit_note_void: '/accounts-payable/debit-notes',
};

/** Where a statement line opens: the document it came from. */
export function documentRoute(kind: OwedMovementKind, documentId: string): unknown[] | null {
  const page = DOCUMENT_PAGE[kind];
  return page === null ? null : [page, documentId];
}
