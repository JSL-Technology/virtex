import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { GeoLocationService } from './geo-location.service';

/** «Pareces estar en otro país»: asked of whoever opened a sign-up form, and only while it is open. */
describe('GeoLocationService', () => {
  let service: GeoLocationService;
  let http: HttpTestingController;
  const events = new Subject<unknown>();
  const where = () => http.expectOne((request) => request.url.endsWith('/geo/location'));

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Router, useValue: { events } }] });
    service = TestBed.inject(GeoLocationService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('says where the person is only when it is another country', fakeAsync(() => {
    service.compareWith('do');
    tick(2000);
    where().flush({ country: 'DO', ip: '' });
    expect(service.mismatch()).toBeNull();

    service.compareWith('mx');
    tick(2000);
    where().flush({ country: 'DO', ip: '' });
    expect(service.mismatch()).toEqual({ detected: 'DO', current: 'MX' });
    service.settle();
    expect(service.mismatch()).toBeNull();
  }));

  it('does not ask on a page the person has already left', fakeAsync(() => {
    service.compareWith('mx');
    tick(1000);
    events.next(new NavigationStart(1, '/es/auth/login'));
    tick(5000);
    http.expectNone((request) => request.url.endsWith('/geo/location'));

    // Nor listens to an answer that was on its way.
    service.compareWith('mx');
    tick(2000);
    const slow = where();
    events.next(new NavigationStart(2, '/es/auth/login'));
    expect(slow.cancelled).toBe(true);
    expect(service.mismatch()).toBeNull();
  }));
});
