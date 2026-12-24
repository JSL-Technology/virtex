import { Injectable, Signal, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, of, shareReplay } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { leaveToWindow } from '../../../core/http/reads/leave-to-window';

/** One unit a document line of a product can be in, and the stock units one of it holds. */
export interface ProductUnitOption {
  unitOfMeasure: string;
  factor: number;
}

/** What the server says a product's lines can be in (`GET /inventory/:id/units`, INV-14). */
export interface ProductUnits {
  productId: string;
  stockUnit: string;
  purchaseUnit: string;
  salesUnit: string;
  /** The stock unit first. */
  units: ProductUnitOption[];
}

/** Six decimals, the scale quantities and unit prices are kept at. */
const SCALE = 1_000_000;
const round6 = (value: number): number => Math.round(value * SCALE) / SCALE;

/** A price or cost per stock unit, per unit of the line. */
export function pricePerLineUnit(perStockUnit: number, factor: number | null | undefined): number {
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return f === 1 ? perStockUnit : round6(perStockUnit * f);
}

/** A line quantity in stock units. */
export function quantityInStockUnits(quantity: number, factor: number | null | undefined): number {
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return f === 1 ? quantity : round6(quantity * f);
}

/** The factor of `unit` among `units`; 1 when it is not there (the stock unit, or no product). */
export function factorOf(units: ProductUnits | null | undefined, unit: string | null | undefined): number {
  if (!units || !unit) return 1;
  return units.units.find((option) => option.unitOfMeasure === unit)?.factor ?? 1;
}

/**
 * The units each product's document lines can be in (audit 2026-11-07, INV-14).
 *
 * The invoice, quote, purchase order, requisition and supplier bill forms offer a line only units
 * the server will accept, and scale the catalogue's price — kept per stock unit — by the factor of
 * the unit chosen. One request per product per page life: the answer is shared by every line of
 * every form that asks, and a failure leaves the line in its stock unit rather than in error.
 */
@Injectable({ providedIn: 'root' })
export class ProductUnitsService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/inventory`;
  private readonly cache = new Map<string, Observable<ProductUnits | null>>();

  unitsOf(productId: string): Observable<ProductUnits | null> {
    let request = this.cache.get(productId);
    if (!request) {
      request = this.http.get<ProductUnits>(`${this.apiUrl}/${productId}/units`).pipe(
        catchError(() => {
          this.cache.delete(productId);
          return of(null);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.cache.set(productId, request);
    }
    return request;
  }

  /** A tracker of the units of one form's lines. */
  forForm(): LineUnits {
    return new LineUnits(this);
  }

  /** After a product's units or packagings changed. */
  forget(productId: string): void {
    this.cache.delete(productId);
  }
}

/**
 * The units of the products on one form's lines: what each line's unit select offers, the factor
 * of the unit chosen, and the stock unit it converts to. One per form (`ProductUnitsService.forForm`);
 * the answers themselves are shared through the service's cache.
 */
export class LineUnits {
  private readonly loaded = signal<ReadonlyMap<string, ProductUnits>>(new Map());
  /** The units of every product loaded so far, by product. */
  readonly byProduct: Signal<ReadonlyMap<string, ProductUnits>> = this.loaded.asReadonly();

  constructor(private readonly service: ProductUnitsService) {}

  /** Loads a product's units; `then` runs once they are known (never, if the server fails). */
  load(productId: string | null | undefined, then?: (units: ProductUnits) => void): void {
    if (!productId) return;
    this.service.unitsOf(productId).pipe(leaveToWindow()).subscribe((units) => {
      if (!units) return;
      if (this.loaded().get(productId) !== units) this.loaded.update((map) => new Map(map).set(productId, units));
      then?.(units);
    });
  }

  of(productId: string | null | undefined): ProductUnits | null {
    return productId ? (this.loaded().get(productId) ?? null) : null;
  }

  /** The units a line of the product can be in; the line's own while they load. */
  options(productId: string | null | undefined, current?: string | null): string[] {
    const units = this.of(productId);
    if (units) return units.units.map((option) => option.unitOfMeasure);
    return current ? [current] : [];
  }

  factor(productId: string | null | undefined, unit: string | null | undefined): number {
    return factorOf(this.of(productId), unit);
  }

  stockUnit(productId: string | null | undefined): string | null {
    return this.of(productId)?.stockUnit ?? null;
  }
}
