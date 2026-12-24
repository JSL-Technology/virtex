import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, shareReplay } from 'rxjs';

import { InventoryService } from './inventory.service';
import { TrackingMethod } from './stock.service';

/** How a product is followed through the warehouse, as a document line needs to know it (V4). */
export interface ProductTracking {
  productId: string;
  name: string;
  trackingMethod: TrackingMethod;
  tracksExpiry: boolean;
}

const UNTRACKED = (productId: string): ProductTracking => ({ productId, name: '', trackingMethod: 'NONE', tracksExpiry: false });

/**
 * The tracking of the products a screen's lines name, read once per product and shared: a form of
 * forty lines of the same medicine asks the server once. A product that cannot be read counts as
 * untracked — the server still refuses a tracked line that names no lot, with its reason.
 */
@Injectable({ providedIn: 'root' })
export class ProductTrackingService {
  private readonly inventory = inject(InventoryService);
  private readonly cache = new Map<string, Observable<ProductTracking>>();

  of(productId: string | null | undefined): Observable<ProductTracking> {
    if (!productId) return of(UNTRACKED(''));
    let tracking = this.cache.get(productId);
    if (!tracking) {
      tracking = this.inventory.getProductById(productId).pipe(
        map((product) => ({
          productId,
          name: product.name,
          trackingMethod: product.trackingMethod ?? 'NONE',
          tracksExpiry: Boolean(product.tracksExpiry),
        })),
        catchError(() => {
          this.cache.delete(productId);
          return of(UNTRACKED(productId));
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.cache.set(productId, tracking);
    }
    return tracking;
  }

  /** Forget a product, after its tracking changed on this client. */
  forget(productId: string): void {
    this.cache.delete(productId);
  }
}
