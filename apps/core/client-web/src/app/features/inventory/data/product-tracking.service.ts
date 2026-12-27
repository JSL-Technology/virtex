import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';
import type { TrackingMethodValue } from '@virtex/shared/types';

import { Choices } from '../../../shared/choices';

/** How a product is followed through the warehouse, as a document line needs to know it (V4). */
export interface ProductTracking {
  productId: string;
  name: string;
  trackingMethod: TrackingMethodValue;
  tracksExpiry: boolean;
}

const UNTRACKED = (productId: string): ProductTracking => ({ productId, name: '', trackingMethod: 'NONE', tracksExpiry: false });

/**
 * The tracking of the products a screen's lines name: one question for all the lines, and none for
 * a product already read. One that cannot be read counts as untracked — the server still refuses a
 * tracked line that names no lot, with its reason.
 */
@Injectable({ providedIn: 'root' })
export class ProductTrackingService {
  private readonly products = inject(Choices).products('any');

  of(productId: string | null | undefined): Observable<ProductTracking> {
    if (!productId) return of(UNTRACKED(''));
    return this.products.one(productId).pipe(
      map((product) =>
        product
          ? { productId, name: product.name, trackingMethod: product.trackingMethod, tracksExpiry: product.tracksExpiry }
          : UNTRACKED(productId),
      ),
      catchError(() => of(UNTRACKED(productId))),
    );
  }

  /** Forget a product, after its tracking changed on this client. */
  forget(productId: string): void {
    this.products.forget(productId);
  }
}
