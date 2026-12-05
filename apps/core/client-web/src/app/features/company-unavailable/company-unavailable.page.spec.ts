import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Observable, of } from 'rxjs';

import { AuthService, OrganizationAdoption } from '../../core/services/auth';
import { ActiveOrganizationService } from '../../core/tenancy/active-organization.service';
import { CompanyUnavailablePage } from './company-unavailable.page';

/**
 * Una empresa que no se puede atender: la página dice por qué, y ofrece solo lo que la persona sí
 * puede hacer. Volver a intentarlo cuando puede pasar solo, sus otras empresas, cerrar la sesión.
 */
describe('CompanyUnavailablePage', () => {
  const ORG_A = { id: 'org-a', legalName: 'Cliente A', slug: 'cliente-a' };
  const ORG_B = { id: 'org-b', legalName: 'Cliente B', slug: 'cliente-b' };

  let principal: { organization: unknown; organizations: unknown[] };
  let adoptOrganization: jest.Mock<Observable<OrganizationAdoption>>;
  let logout: jest.Mock;
  let navigateByUrl: jest.SpyInstance;

  const render = (query: Record<string, string>) => {
    const params = convertToParamMap(query);
    TestBed.configureTestingModule({
      imports: [CompanyUnavailablePage],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: of(params), snapshot: { queryParamMap: params } } },
        { provide: AuthService, useValue: { currentUser: () => principal, adoptOrganization, logout } },
        {
          provide: ActiveOrganizationService,
          useValue: {
            available: () => principal.organizations,
            urlFor: (path: string, slug: string) => `/e/${slug}${path === '/' ? '' : path}`,
          },
        },
      ],
    });
    navigateByUrl = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CompanyUnavailablePage);
    fixture.detectChanges();
    return {
      fixture,
      page: fixture.nativeElement as HTMLElement,
      button: (key: string) =>
        Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) =>
          b.textContent?.includes(key),
        ) as HTMLButtonElement | undefined,
    };
  };

  const moving = { reason: 'tenant_moving', org: 'cliente-b', url: '/e/cliente-b/invoices?status=overdue' };

  beforeEach(() => {
    principal = {
      organization: { ...ORG_B, availability: { available: false, reason: 'tenant_moving' } },
      organizations: [ORG_A, ORG_B],
    };
    adoptOrganization = jest.fn<Observable<OrganizationAdoption>, [string]>(() => of('adopted'));
    logout = jest.fn();
  });

  afterEach(() => TestBed.resetTestingModule());

  it('dice por qué, y nombra la empresa', () => {
    const { page } = render(moving);
    expect(page.querySelector('h1')?.textContent).toContain('organizations.unavailable_page.title');
    expect(page.textContent).toContain('Cliente B');
    expect(page.textContent).toContain('organizations.unavailable.tenant_moving');
  });

  it('ofrece sus otras empresas, cada una en la misma página, y no la que no se puede atender', () => {
    const { page } = render(moving);
    const links = Array.from(page.querySelectorAll('a.company-link')).map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/e/cliente-a/invoices?status=overdue']);
  });

  it('sin otras empresas no hay lista, y cerrar la sesión sigue ahí', () => {
    principal.organizations = [ORG_B];
    const { page, button } = render(moving);
    expect(page.querySelector('.other-companies')).toBeNull();
    expect(button('organizations.unavailable_page.sign_out')).toBeDefined();
  });

  it('un traslado se puede volver a intentar: pasa solo', () => {
    expect(render(moving).button('organizations.unavailable_page.retry')).toBeDefined();
  });

  it('una suspensión, no: solo la levanta quien administra el servicio', () => {
    const suspended = render({ ...moving, reason: 'organization_suspended' });
    expect(suspended.button('organizations.unavailable_page.retry')).toBeUndefined();
    expect(suspended.page.textContent).toContain('organizations.unavailable.organization_suspended');
  });

  it('un motivo que el contrato no conoce se lee como el genérico', () => {
    const { page } = render({ ...moving, reason: 'algo_nuevo' });
    expect(page.textContent).toContain('organizations.unavailable.unknown_company');
  });

  it('una empresa que no es de esta persona no se nombra ni se reintenta', () => {
    const { page, button } = render({ ...moving, org: 'empresa-ajena' });
    expect(page.textContent).not.toContain('empresa-ajena');
    expect(button('organizations.unavailable_page.retry')).toBeUndefined();
  });

  it.each([
    ['de otro sitio', 'https://evil.example/e/cliente-b/invoices'],
    ['de otra empresa', '/e/cliente-a/payroll'],
    ['que no es del espacio de trabajo', '/es/auth/login'],
  ])('ignora una página %s: las otras empresas se abren en su inicio', (_what, url) => {
    const { page } = render({ ...moving, url });
    const links = Array.from(page.querySelectorAll('a.company-link')).map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/e/cliente-a/overview']);
  });

  describe('volver a intentarlo', () => {
    it('vuelve a leer la sesión de la empresa y, si ya se puede atender, abre la página que se dejó', () => {
      adoptOrganization = jest.fn(() => {
        principal.organization = { ...ORG_B, availability: { available: true } };
        return of<OrganizationAdoption>('adopted');
      });
      const { button } = render(moving);
      button('organizations.unavailable_page.retry')?.click();

      expect(adoptOrganization).toHaveBeenCalledWith('cliente-b');
      expect(navigateByUrl).toHaveBeenCalledWith('/e/cliente-b/invoices?status=overdue');
    });

    it('si sigue cerrada, lo dice y se queda', () => {
      const { fixture, page, button } = render(moving);
      button('organizations.unavailable_page.retry')?.click();
      fixture.detectChanges();

      expect(page.textContent).toContain('organizations.unavailable_page.still_unavailable');
      expect(navigateByUrl).not.toHaveBeenCalled();
    });

    it('si la API no contesta, también: nada cambió', () => {
      adoptOrganization = jest.fn(() => of<OrganizationAdoption>('failed'));
      const { fixture, page, button } = render(moving);
      button('organizations.unavailable_page.retry')?.click();
      fixture.detectChanges();

      expect(page.textContent).toContain('organizations.unavailable_page.still_unavailable');
      expect(navigateByUrl).not.toHaveBeenCalled();
    });

    it.each<OrganizationAdoption>(['refused', 'signed-out'])(
      'con %s, la navegación y sus guards deciden a dónde va',
      (adoption) => {
        adoptOrganization = jest.fn(() => of(adoption));
        const { button } = render(moving);
        button('organizations.unavailable_page.retry')?.click();
        expect(navigateByUrl).toHaveBeenCalledWith('/e/cliente-b/invoices?status=overdue');
      },
    );

    it('sin la página de la que se venía, abre el inicio de la empresa', () => {
      adoptOrganization = jest.fn(() => {
        principal.organization = { ...ORG_B, availability: { available: true } };
        return of<OrganizationAdoption>('adopted');
      });
      const { button } = render({ reason: 'tenant_moving', org: 'cliente-b' });
      button('organizations.unavailable_page.retry')?.click();
      expect(navigateByUrl).toHaveBeenCalledWith('/e/cliente-b/overview');
    });
  });

  it('cerrar la sesión es una salida deliberada: sin motivo que explicar', () => {
    const { button } = render(moving);
    button('organizations.unavailable_page.sign_out')?.click();
    expect(logout).toHaveBeenCalledWith();
  });
});
