import { RecordDependents } from '../../../core/services/safe-delete.service';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import { Product } from './product.model';

export type CreateProductDto = Omit<Product, 'id' | 'organizationId' | 'createdAt' | 'updatedAt'> & {
  /** Where the opening stock is. Omitted: the company's default warehouse. */
  warehouseId?: string;
  /** Photos already stored (`uploadProductImage`); the first becomes the product's image. */
  imageIds?: string[];
};
/**
 * Editing the catalogue entry. Not what is held: the quantity on hand changes through inventory
 * adjustments and transfers, and the cost of stock already held through a revaluing adjustment.
 */
export type UpdateProductDto = Partial<Omit<CreateProductDto, 'stock' | 'warehouseId'>>;

/** A photo as the server kept it. */
export interface StoredPhoto {
  id: string;
  width: number;
  height: number;
}

function photoBody(file: File): FormData {
  const body = new FormData();
  body.append('file', file);
  return body;
}

/**
 * Inventory HTTP client — canonical location is `features/inventory/data/`.
 * `core/api/inventory.service.ts` re-exports everything here for backward compatibility.
 */
@Injectable({ providedIn: 'root' })
export class InventoryService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/inventory`;

  getProducts(): Observable<Product[]> {
    return this.http.get<Product[]>(this.apiUrl);
  }
  /**
   * Los productos que coinciden con `search`, como mucho `limit`.
   *
   * Para los selectores de entidad. `getProducts()` de arriba se trae el catálogo entero, que es lo
   * correcto para una pantalla que los LISTA y lo que no escala para un campo que enseña diez a la
   * vez. Un término vacío es una petición real: significa «la primera página», que es lo que el
   * campo muestra al abrirse y antes de que nadie teclee.
   */
  searchProducts(search: string, limit: number): Observable<Product[]> {
    let params = new HttpParams().set('limit', limit);
    if (search.trim()) params = params.set('search', search.trim());
    return this.http.get<Product[]>(this.apiUrl, { params });
  }

  getProductById(id: string): Observable<Product> {
    return this.http.get<Product>(`${this.apiUrl}/${id}`);
  }

  createProduct(product: CreateProductDto): Observable<Product> {
    return this.http.post<Product>(this.apiUrl, product);
  }

  updateProduct(id: string, product: UpdateProductDto): Observable<Product> {
    return this.http.patch<Product>(`${this.apiUrl}/${id}`, product);
  }

  /** What still uses the product, so the delete can be refused before it is attempted. */
  productDependents(id: string): Observable<RecordDependents> {
    return this.http.get<RecordDependents>(`${this.apiUrl}/${id}/dependents`);
  }

  /**
   * Store a photo for a product being created; creating it claims the photo by id. The server strips
   * its metadata (GPS included) and re-encodes it.
   */
  uploadProductImage(file: File): Observable<StoredPhoto> {
    return this.http.post<StoredPhoto>(`${this.apiUrl}/images`, photoBody(file));
  }

  /** The same for a product that exists: saving it makes the photo its picture. Editing is enough to do it. */
  uploadImageFor(productId: string, file: File): Observable<StoredPhoto> {
    return this.http.post<StoredPhoto>(`${this.apiUrl}/${productId}/images`, photoBody(file));
  }

  deleteProduct(id: string, consent: Consent<'delete_product' | 'delete_products'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }
}
