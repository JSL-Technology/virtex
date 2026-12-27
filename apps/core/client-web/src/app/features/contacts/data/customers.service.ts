import { RecordDependents } from '../../../core/services/safe-delete.service';
// app/core/api/customers.service.ts
import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import { Customer } from '../../../core/models/customer.model';

export type CreateCustomerDto = Omit<Customer, 'id' | 'organizationId' | 'createdAt' | 'updatedAt' | 'totalBilled'>;
export type UpdateCustomerDto = Partial<CreateCustomerDto>;

@Injectable({ providedIn: 'root' })
export class CustomersService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/customers`;

  getCustomers(): Observable<Customer[]> {
    return this.http.get<Customer[]>(this.apiUrl);
  }

  getCustomerById(id: string): Observable<Customer> {
    return this.http.get<Customer>(`${this.apiUrl}/${id}`);
  }

  createCustomer(customer: CreateCustomerDto): Observable<Customer> {
    return this.http.post<Customer>(this.apiUrl, customer);
  }

  updateCustomer(id: string, customer: UpdateCustomerDto): Observable<Customer> {
    return this.http.patch<Customer>(`${this.apiUrl}/${id}`, customer);
  }

  /** What still uses the customer, so the delete can be refused before it is attempted. */
  dependents(id: string): Observable<RecordDependents> {
    return this.http.get<RecordDependents>(`${this.apiUrl}/${id}/dependents`);
  }

  deleteCustomer(id: string, consent: Consent<'delete_customer'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }
}