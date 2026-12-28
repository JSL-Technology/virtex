import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authServiceMock } from '../../../../testing/service-mocks';
import { AuthService } from '../../../core/services/auth';
import { HistoryPage } from './history.page';

describe('HistoryPage: the tickets of the till', () => {
  function render(permissions: string[]) {
    TestBed.configureTestingModule({
      imports: [HistoryPage],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: AuthService, useValue: { ...authServiceMock({ user: { id: 'u1' }, permissions }), hasModule: () => true, hasFeature: () => true } },
      ],
    });
    const fixture = TestBed.createComponent(HistoryPage);
    fixture.detectChanges();
    for (const request of TestBed.inject(HttpTestingController).match(() => true)) request.flush([]);
    fixture.detectChanges();
    const sell = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a[href]')].find((one) => one.textContent?.includes('sales.history.new_sale'));
    return { sell };
  }

  // The till is another application: its link is an address, with no route to ask who may open it.
  it.each([
    [['invoices:view'], true],
    [['invoices:view', 'pos:view'], true],
    [['invoices:view', 'pos:view', 'pos:operate'], false],
  ])('offers to sell only to whoever can sell at the till: %j (auditoría V-06)', (permissions, hidden) => {
    expect(render(permissions).sell?.hidden).toBe(hidden);
  });
});
