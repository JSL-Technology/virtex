import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { authServiceMock } from '../../../testing/service-mocks';
import { AuthService } from '../../core/services/auth';
import { StatusBarService } from './status-bar.service';

describe('StatusBarService', () => {
  function barOf(permissions: string[]) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions }) }],
    });
    return { bar: TestBed.inject(StatusBarService), http: TestBed.inject(HttpTestingController) };
  }

  it('does not ask for the accounting period on behalf of whoever cannot see it (V-21)', () => {
    const { bar, http } = barOf(['invoices:view', 'products:view']);
    bar.refresh();
    http.verify();
    expect(bar.period()).toBeNull();
  });

  it('asks for whoever can', () => {
    const { bar, http } = barOf(['accounting:view']);
    bar.refresh();
    const period = { id: 'p1', startDate: '2026-09-01', endDate: '2026-09-30', status: 'OPEN' };
    http.expectOne((request) => request.url.endsWith('/accounting/current-period')).flush({ period });
    expect(bar.period()).toEqual(period);
  });

  it('forgets one company\'s period as soon as it is about another, before its own arrives', () => {
    const { bar, http } = barOf(['accounting:view']);
    const ask = () => http.expectOne((request) => request.url.endsWith('/accounting/current-period'));
    const session = TestBed.inject(AuthService).currentUser as unknown as WritableSignal<{ organizationId: string }>;
    session.set({ organizationId: 'org-a' });
    bar.refresh();
    ask().flush({ period: { id: 'p1', startDate: '2026-09-01', endDate: '2026-09-30', status: 'OPEN' } });

    session.set({ organizationId: 'org-b' });
    bar.refresh();
    expect(bar.period()).toBeNull();
    ask().flush('', { status: 503, statusText: 'Error' });
    expect(bar.period()).toBeNull();
  });
});
