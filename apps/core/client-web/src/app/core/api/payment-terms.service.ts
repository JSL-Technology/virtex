import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, shareReplay } from 'rxjs';
import { environment } from '../../../environments/environment';
import type { EarlyPaymentDiscount, LocalizedName, PaymentTermInstallment } from '@virtex/shared/types';

/** One of the company's payment terms, as the master screen reads it (`GET /payment-terms`). */
export interface PaymentTermRow {
  id: string;
  code: string;
  name: string;
  nameTranslations?: LocalizedName;
  isDefault: boolean;
  isActive: boolean;
  earlyDiscountPercentage: number | string | null;
  earlyDiscountDays: number | null;
  installments: Array<{ sequence: number; percentage: number | string; dueDays: number }>;
  version: number;
}

/** A term as a document form offers it (`GET /payment-terms/options`): active ones only. */
export interface PaymentTermOption {
  id: string;
  code: string;
  name: string;
  nameTranslations?: LocalizedName;
  isDefault: boolean;
  installments: PaymentTermInstallment[];
  earlyPaymentDiscount: EarlyPaymentDiscount | null;
}

export interface PaymentTermInput {
  code: string;
  name: string;
  nameTranslations?: LocalizedName;
  isDefault?: boolean;
  installments: PaymentTermInstallment[];
  earlyPaymentDiscount?: EarlyPaymentDiscount | null;
  version?: number;
}

/** A customer or supplier whose old free-text term the migration could not read for certain. */
export interface PaymentTermException {
  id: string;
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string | null;
  originalText: string | null;
  originalDays: number | null;
  assignedTermId: string | null;
  assignedTerm?: { code: string; name: string; nameTranslations?: LocalizedName } | null;
  reason: 'TEXT_NOT_UNDERSTOOD' | 'TEXT_CONTRADICTS_DAYS' | 'DAYS_FROM_TEXT';
}

/**
 * The company's payment terms (ARQ-11): the master, and the options every document form offers.
 * The options are cached for the session — a form opens many times; the master screen refreshes
 * them after each change.
 */
@Injectable({ providedIn: 'root' })
export class PaymentTermsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/payment-terms`;
  private options$?: Observable<PaymentTermOption[]>;

  /** Active terms, for a customer, supplier, invoice or bill form. */
  options(): Observable<PaymentTermOption[]> {
    this.options$ ??= this.http.get<PaymentTermOption[]>(`${this.base}/options`).pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.options$;
  }

  list(includeInactive = true): Observable<PaymentTermRow[]> {
    const params = new HttpParams().set('includeInactive', String(includeInactive));
    return this.http.get<PaymentTermRow[]>(this.base, { params });
  }

  create(input: PaymentTermInput): Observable<PaymentTermRow> {
    return this.changed(this.http.post<PaymentTermRow>(this.base, input));
  }

  update(id: string, input: PaymentTermInput): Observable<PaymentTermRow> {
    return this.changed(this.http.put<PaymentTermRow>(`${this.base}/${id}`, input));
  }

  setActive(id: string, active: boolean): Observable<PaymentTermRow> {
    return this.changed(this.http.patch<PaymentTermRow>(`${this.base}/${id}/active`, { active }));
  }

  remove(id: string): Observable<void> {
    return this.changed(this.http.delete<void>(`${this.base}/${id}`));
  }

  exceptions(): Observable<PaymentTermException[]> {
    return this.http.get<PaymentTermException[]>(`${this.base}/migration-exceptions`);
  }

  resolveException(id: string): Observable<void> {
    return this.http.post<void>(`${this.base}/migration-exceptions/${id}/resolve`, {});
  }

  /** Any change to the master makes the cached options stale. */
  private changed<T>(request: Observable<T>): Observable<T> {
    this.options$ = undefined;
    return request;
  }
}
