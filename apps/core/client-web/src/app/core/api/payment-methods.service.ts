import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import type { PaymentMethodRow, LocalizedName, PaymentSettlementKind } from '@virtex/shared/types';

export interface PaymentMethodInput {
  code: string;
  name: string;
  nameTranslations?: LocalizedName;
  kind: PaymentSettlementKind;
  fiscalCode?: string | null;
  sortOrder?: number;
}

/** The company's payment methods: listed by every form that records how a document is paid. */
@Injectable({ providedIn: 'root' })
export class PaymentMethodsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/treasury/payment-methods`;

  /** Every method, retired ones included — what the master screen shows. */
  list(): Observable<PaymentMethodRow[]> {
    return this.http.get<PaymentMethodRow[]>(this.base);
  }

  /** The methods a document may be recorded with now. */
  active(): Observable<PaymentMethodRow[]> {
    return this.http.get<PaymentMethodRow[]>(this.base, { params: { activeOnly: 'true' } });
  }

  create(input: PaymentMethodInput): Observable<PaymentMethodRow> {
    return this.http.post<PaymentMethodRow>(this.base, input);
  }

  update(id: string, input: Partial<PaymentMethodInput> & { isActive?: boolean }): Observable<PaymentMethodRow> {
    return this.http.patch<PaymentMethodRow>(`${this.base}/${id}`, input);
  }
}
