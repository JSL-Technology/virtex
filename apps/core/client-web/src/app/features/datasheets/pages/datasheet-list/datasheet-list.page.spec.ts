import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authServiceMock } from '../../../../../testing/service-mocks';
import { AuthService } from '../../../../core/services/auth';
import { API_URL } from '../../../../core/tokens/api-url.token';
import { DatasheetListPage } from './datasheet-list.page';

describe('DatasheetListPage', () => {
  function render(permissions: string[]) {
    TestBed.configureTestingModule({
      imports: [DatasheetListPage],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: API_URL, useValue: '/api/v1' },
        { provide: AuthService, useValue: { ...authServiceMock({ user: { id: 'u1' }, permissions }), hasModule: () => true, hasFeature: () => true } },
      ],
    });
    const fixture = TestBed.createComponent(DatasheetListPage);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/datasheets'))
      .flush([{ id: 'b1', name: 'QA- Presupuesto', modifiedAt: '2026-12-01T10:00:00Z', owner: null }]);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { root, create: root.querySelector<HTMLAnchorElement>('a[href="/datasheets/new"]') };
  }

  it('shows the books to whoever can read them, and no way to make one they could not save (auditoría V-06)', () => {
    const { root, create } = render(['datasheets:view']);
    expect(root.textContent).toContain('QA- Presupuesto');
    expect(create?.hidden).toBe(true);
  });

  it('offers a new book to whoever can save it', () => {
    expect(render(['datasheets:view', 'datasheets:manage']).create?.hidden).toBe(false);
  });
});
