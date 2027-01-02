import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import type { AddressLocality, PublicAddressModel } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';
import { AddressModelService } from './address-model.service';
import {
  BR_ADDRESS_MODEL,
  BR_LOCALITIES,
} from './address-model.service.testing';

describe('AddressModelService', () => {
  let service: AddressModelService;
  let http: HttpTestingController;
  const modelUrl = (country: string) =>
    `${environment.apiUrl}/localization/countries/${country}/address-model`;
  const localitiesUrl = (country: string, division: string) =>
    `${environment.apiUrl}/localization/countries/${country}/divisions/${division}/localities`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AddressModelService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks for a country’s model once, by its code, and shares the answer', () => {
    const answers: PublicAddressModel[] = [];
    service.modelOf(' br ').subscribe((model) => answers.push(model));
    service.modelOf('BR').subscribe((model) => answers.push(model));
    http.expectOne(modelUrl('BR')).flush(BR_ADDRESS_MODEL);
    service.modelOf('br').subscribe((model) => answers.push(model));
    expect(answers).toEqual([
      BR_ADDRESS_MODEL,
      BR_ADDRESS_MODEL,
      BR_ADDRESS_MODEL,
    ]);
  });

  it('gives the caller a failure, and asks again the next time instead of remembering it', () => {
    const failures: unknown[] = [];
    service
      .modelOf('BR')
      .subscribe({ error: (error: unknown) => failures.push(error) });
    http
      .expectOne(modelUrl('BR'))
      .flush('unavailable', { status: 503, statusText: 'Service Unavailable' });
    expect(failures).toHaveLength(1);

    const answers: PublicAddressModel[] = [];
    service.modelOf('BR').subscribe((model) => answers.push(model));
    http.expectOne(modelUrl('BR')).flush(BR_ADDRESS_MODEL);
    expect(answers).toEqual([BR_ADDRESS_MODEL]);
  });

  it('asks for the localities of each division apart, once each', () => {
    const lists: AddressLocality[][] = [];
    service.localitiesOf('br', 'SP').subscribe((list) => lists.push(list));
    service.localitiesOf('BR', 'SP').subscribe((list) => lists.push(list));
    service.localitiesOf('BR', 'RJ').subscribe((list) => lists.push(list));
    http.expectOne(localitiesUrl('BR', 'SP')).flush(BR_LOCALITIES['SP']);
    http.expectOne(localitiesUrl('BR', 'RJ')).flush(BR_LOCALITIES['RJ']);
    expect(lists).toEqual([
      BR_LOCALITIES['SP'],
      BR_LOCALITIES['SP'],
      BR_LOCALITIES['RJ'],
    ]);
  });

  it('puts what it is given in the path as one segment each', () => {
    const statuses: number[] = [];
    service
      .localitiesOf('BR', 'S/P')
      .subscribe({
        error: (error: { status: number }) => statuses.push(error.status),
      });
    http
      .expectOne(localitiesUrl('BR', 'S%2FP'))
      .flush('not found', { status: 404, statusText: 'Not Found' });
    expect(statuses).toEqual([404]);
  });
});
