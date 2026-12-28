// app/core/api/price-lists.service.ts
import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import { PriceList, PricedLine, ResolvePricesRequest } from '../../../core/models/price-list.model';

export type CreatePriceListDto = Omit<PriceList, 'id' | 'organizationId' | 'createdAt' | 'updatedAt' | 'items'> & {
  items: { productId: string; price: number; minQuantity?: number }[];
};
export type UpdatePriceListDto = Partial<CreatePriceListDto>;

@Injectable({ providedIn: 'root' })
export class PriceListsService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/price-lists`;

  getPriceLists(): Observable<PriceList[]> {
    return this.http.get<PriceList[]>(this.apiUrl);
  }

  getPriceListById(id: string): Observable<PriceList> {
    return this.http.get<PriceList>(`${this.apiUrl}/${id}`);
  }

  createPriceList(priceList: CreatePriceListDto): Observable<PriceList> {
    return this.http.post<PriceList>(this.apiUrl, priceList);
  }

  updatePriceList(id: string, priceList: UpdatePriceListDto): Observable<PriceList> {
    return this.http.patch<PriceList>(`${this.apiUrl}/${id}`, priceList);
  }

  /**
   * The price each line of a document being composed will carry: the customer's list, the
   * default list for the currency, then the catalogue. Behind `products:view` on the server.
   */
  resolvePrices(request: ResolvePricesRequest): Observable<PricedLine[]> {
    return this.http.post<PricedLine[]>(`${this.apiUrl}/resolve`, {
      ...request,
      customerId: request.customerId || undefined,
      currencyCode: request.currencyCode || undefined,
      date: request.date || undefined,
    });
  }

  deletePriceList(id: string, consent: Consent<'delete_price_list'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }
}