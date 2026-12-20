import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ProductUnits, ProductUnitsService, factorOf, pricePerLineUnit, quantityInStockUnits } from './product-units.service';
import { environment } from '../../../../environments/environment';

describe('ProductUnitsService (INV-14)', () => {
  let service: ProductUnitsService;
  let http: HttpTestingController;
  const chair: ProductUnits = {
    productId: 'p1',
    stockUnit: 'UND',
    purchaseUnit: 'CJ',
    salesUnit: 'UND',
    units: [
      { unitOfMeasure: 'UND', factor: 1 },
      { unitOfMeasure: 'CJ', factor: 24 },
    ],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ProductUnitsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks once per product and shares the answer', () => {
    const seen: Array<ProductUnits | null> = [];
    service.unitsOf('p1').subscribe((units) => seen.push(units));
    service.unitsOf('p1').subscribe((units) => seen.push(units));
    http.expectOne(`${environment.apiUrl}/inventory/p1/units`).flush(chair);
    expect(seen).toEqual([chair, chair]);
  });

  it('answers null on failure and asks again next time', () => {
    let answer: ProductUnits | null | undefined;
    service.unitsOf('p1').subscribe((units) => (answer = units));
    http.expectOne(`${environment.apiUrl}/inventory/p1/units`).flush('no', { status: 500, statusText: 'Error' });
    expect(answer).toBeNull();
    service.unitsOf('p1').subscribe();
    http.expectOne(`${environment.apiUrl}/inventory/p1/units`).flush(chair);
  });

  it('scales prices and quantities by the factor of the unit chosen', () => {
    expect(factorOf(chair, 'CJ')).toBe(24);
    expect(factorOf(chair, 'XX')).toBe(1);
    expect(factorOf(null, 'CJ')).toBe(1);
    expect(pricePerLineUnit(20, 24)).toBe(480);
    expect(pricePerLineUnit(1.5, 0.001)).toBe(0.0015);
    expect(quantityInStockUnits(10, 24)).toBe(240);
    expect(quantityInStockUnits(3, undefined)).toBe(3);
  });
});
