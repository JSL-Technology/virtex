import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import type { AgingReport } from '@virtex/shared/types';

import { environment } from '../../../../environments/environment';

/**
 * What is owed, and for how long — on both sides.
 *
 * There was no ageing report anywhere in the product: not for payables, not for receivables. It is
 * the report a treasurer opens to decide what to pay next and the one an auditor asks for to
 * substantiate the balance, and neither module could produce it.
 */
@Injectable({ providedIn: 'root' })
export class AgingService {
  private readonly http = inject(HttpClient);

  /** `branchId` narrows to one branch's documents; omitted, every branch the person may see. */
  payables(asOfDate?: string, branchId?: string | null): Observable<AgingReport> {
    return this.http.get<AgingReport>(`${environment.apiUrl}/accounts-payable/aging`, {
      params: this.params(asOfDate, branchId),
    });
  }

  receivables(asOfDate?: string, branchId?: string | null): Observable<AgingReport> {
    return this.http.get<AgingReport>(`${environment.apiUrl}/customer-payments/aging`, {
      params: this.params(asOfDate, branchId),
    });
  }

  private params(asOfDate?: string, branchId?: string | null): HttpParams {
    let params = new HttpParams();
    if (asOfDate) params = params.set('asOfDate', asOfDate);
    if (branchId) params = params.set('branchId', branchId);
    return params;
  }
}
