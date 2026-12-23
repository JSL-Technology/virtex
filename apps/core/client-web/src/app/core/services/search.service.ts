import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import type { Destination } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';

/**
 * One search hit.
 *
 * Titles and descriptions arrive as a catalogue KEY and its parameters, not as a sentence. The
 * server used to assemble them with template literals — `Factura #…`, `Cliente: …`, and
 * `RNC: ${taxId}` for every tenant in every market — so results were Spanish for every reader and
 * a Brazilian tenant's CNPJ was labelled with the Dominican term.
 *
 * `title` survives as a plain string for hits whose title IS data — a product's name, a customer's
 * company name — which is not text to translate.
 */
export interface SearchResult {
  id: string;
  /** A name that is data, not prose. Present when there is nothing to translate. */
  title?: string;
  titleKey?: string;
  titleParams?: Record<string, unknown>;
  descriptionKey: string;
  descriptionParams?: Record<string, unknown>;
  /** The catalogue code of the customer's identifier, so its own name can be rendered. */
  documentTypeCode?: string | null;
  documentTypeCountry?: string | null;
  /** For documents: the total and its currency, and the state the document is in. */
  amount?: number;
  currency?: string;
  status?: string;
  destination: Destination;
}

export interface SearchResultGroup {
  type: 'Invoices' | 'Products' | 'Customers';
  results: SearchResult[];
}

/** The shortest query the server searches for. */
export const SEARCH_MIN_LENGTH = 2;

@Injectable({
  providedIn: 'root'
})
export class SearchService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/search`;

  /**
   * The server needs two characters at least (one matches half the catalogue and says nothing),
   * so a shorter query is answered here with nothing rather than sent to be refused.
   */
  search(query: string, context?: HttpContext): Observable<SearchResultGroup[]> {
    const q = (query ?? '').trim();
    if (q.length < SEARCH_MIN_LENGTH) return of([]);
    return this.http.get<SearchResultGroup[]>(this.apiUrl, { params: { q }, context });
  }
}
