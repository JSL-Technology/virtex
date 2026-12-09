import { TestBed } from '@angular/core/testing';
import { Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Observable, Subject, isObservable, of } from 'rxjs';

import { organizationRouteGuard } from './organization-route.guard';
import { ActiveOrganizationService } from './active-organization.service';
import { AuthService, OrganizationAdoption } from '../services/auth';
import { LanguageService } from '../services/language';
import { ReturnUrlService } from '../auth/return-url';

/**
 * El guard no autoriza —eso lo hace el servidor en cada petición— pero decide dónde aterriza la
 * gente, y ahí es donde se nota si un enlace viejo sigue funcionando. Y decide qué empresa describe
 * la sesión de la ventana cuando abre la página: la de la ruta, no la de la que viene.
 */
describe('organizationRouteGuard', () => {
  const ORG_A = { id: 'org-a', legalName: 'Cliente A', slug: 'cliente-a' };
  const ORG_B = { id: 'org-b', legalName: 'Cliente B', slug: 'cliente-b' };

  type Principal = {
    organization: { id: string; slug?: string; availability?: { available: boolean; reason?: string } } | null;
    organizations: unknown[];
  } | null;

  let principal: Principal;
  let remember: jest.Mock;
  let adoptOrganization: jest.Mock<Observable<OrganizationAdoption>>;
  let rememberReturnUrl: jest.Mock;
  let router: { parseUrl: jest.Mock; createUrlTree: jest.Mock; navigated: boolean };

  const urlTree = (u: string) => ({ toString: () => u }) as unknown as UrlTree;

  const configure = (options: { lastUsed?: string | null; navigated?: boolean } = {}) => {
    remember = jest.fn();
    rememberReturnUrl = jest.fn((url: string) => url);
    router = {
      parseUrl: jest.fn((u: string) => urlTree(u)),
      createUrlTree: jest.fn((commands: string[], extras?: { queryParams?: Record<string, string> }) => {
        const query = new URLSearchParams(extras?.queryParams ?? {}).toString();
        return urlTree(`${commands.join('/').replace('//', '/')}${query ? `?${query}` : ''}`);
      }),
      navigated: options.navigated ?? true,
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        {
          provide: AuthService,
          useValue: {
            currentUser: () => principal,
            adoptOrganization,
            consumeSignOutReason: () => 'expired',
          },
        },
        { provide: LanguageService, useValue: { currentLang: () => 'es' } },
        { provide: ReturnUrlService, useValue: { remember: rememberReturnUrl } },
        {
          provide: ActiveOrganizationService,
          useValue: {
            urlFor: (path: string, slug: string | null) => `/e/${slug}${path === '/' ? '' : path}`,
            remember,
            lastUsed: () => options.lastUsed ?? null,
          },
        },
      ],
    });
  };

  const guard = (url: string) =>
    TestBed.runInInjectionContext(() =>
      organizationRouteGuard({} as never, { url } as RouterStateSnapshot),
    );

  /** Lo que el guard decide, resuelto: síncrono o tras la adopción. */
  const decide = (url: string): boolean | string | undefined => {
    const result = guard(url);
    if (!isObservable(result)) return typeof result === 'boolean' ? result : String(result);
    let settled: boolean | string | undefined;
    (result as Observable<boolean | UrlTree>).subscribe((v) => {
      settled = typeof v === 'boolean' ? v : String(v);
    });
    return settled;
  };

  const run = (url: string, user: Principal, options: { lastUsed?: string | null } = {}) => {
    principal = user;
    configure(options);
    return decide(url);
  };

  const user = { organization: ORG_A, organizations: [ORG_A, ORG_B] };

  beforeEach(() => {
    adoptOrganization = jest.fn<Observable<OrganizationAdoption>, [string]>(() => of('adopted'));
  });

  describe('la empresa que la sesión ya describe', () => {
    it('pasa, sin preguntar nada al servidor', () => {
      expect(run('/e/cliente-a/invoices', user)).toBe(true);
      expect(adoptOrganization).not.toHaveBeenCalled();
    });

    it('anota la empresa por la que se entra', () => {
      run('/e/cliente-a/invoices', user);
      expect(remember).toHaveBeenCalledWith('cliente-a');
    });

    it('reconoce la empresa aunque la URL traiga consulta o fragmento', () => {
      expect(run('/e/cliente-a?vista=resumen', user)).toBe(true);
      expect(run('/e/cliente-a#settings/profile', user)).toBe(true);
    });

    //  QA C-02: con `organizations: []` en el bootstrap de sesión y la empresa recordada en el
    //  navegador, el guard devolvía la misma URL que evaluaba y el router congelaba la pestaña.
    it('acepta la empresa del principal aunque la lista de empresas llegue vacía', () => {
      expect(run('/e/cliente-a/invoices', { organization: ORG_A, organizations: [] })).toBe(true);
    });
  });

  describe('otra empresa de esta persona', () => {
    it('la adopta antes de abrir la página: la sesión describe la empresa a la que entra', () => {
      expect(run('/e/cliente-b/invoices', user)).toBe(true);
      expect(adoptOrganization).toHaveBeenCalledWith('cliente-b');
      expect(remember).toHaveBeenCalledWith('cliente-b');
    });

    it('no abre la página mientras la sesión no la describe', () => {
      const answer = new Subject<OrganizationAdoption>();
      adoptOrganization = jest.fn(() => answer.asObservable());
      principal = user;
      configure();

      const seen: Array<boolean | UrlTree> = [];
      (guard('/e/cliente-b/invoices') as Observable<boolean | UrlTree>).subscribe((v) => seen.push(v));
      expect(seen).toEqual([]);

      answer.next('adopted');
      expect(seen).toEqual([true]);
    });

    it('rechazada: va a la misma página en la empresa por la que contestó el servidor', () => {
      adoptOrganization = jest.fn(() => {
        principal = { organization: ORG_A, organizations: [ORG_A] };
        return of<OrganizationAdoption>('refused');
      });
      expect(run('/e/cliente-b/invoices', user)).toBe('/e/cliente-a/invoices');
      expect(remember).not.toHaveBeenCalled();
    });

    it('rechazada a una suplantación, que sigue viendo la empresa en su lista, no vuelve a ella', () => {
      adoptOrganization = jest.fn(() => of<OrganizationAdoption>('refused'));
      expect(run('/e/cliente-b/invoices', user, { lastUsed: 'cliente-b' })).toBe('/e/cliente-a/invoices');
    });

    it('sin sesión: al inicio de sesión, que dice por qué y devuelve a esta página', () => {
      adoptOrganization = jest.fn(() => {
        principal = null;
        return of<OrganizationAdoption>('signed-out');
      });
      expect(run('/e/cliente-b/invoices', user)).toBe(
        '/es/auth/login?reason=expired&returnUrl=%2Fe%2Fcliente-b%2Finvoices',
      );
      expect(rememberReturnUrl).toHaveBeenCalledWith('/e/cliente-b/invoices');
    });

    it('la API no contesta: la ventana se queda en la página que tenía abierta', () => {
      adoptOrganization = jest.fn(() => of<OrganizationAdoption>('failed'));
      expect(run('/e/cliente-b/invoices', user)).toBe(false);
      expect(remember).not.toHaveBeenCalled();
    });

    it('la API no contesta en la primera navegación: se abre la empresa que la sesión describe', () => {
      adoptOrganization = jest.fn(() => of<OrganizationAdoption>('failed'));
      principal = user;
      configure({ navigated: false });
      expect(decide('/e/cliente-b/invoices')).toBe('/e/cliente-a/invoices');
    });

    it('no anota como última empresa una que no se puede atender', () => {
      adoptOrganization = jest.fn(() => {
        principal = {
          organization: { ...ORG_B, availability: { available: false, reason: 'tenant_moving' } },
          organizations: [ORG_A, ORG_B],
        } as Principal;
        return of<OrganizationAdoption>('adopted');
      });
      // Pasa: la página que lo explica la abre `companyAvailabilityGuard`, que corre después.
      expect(run('/e/cliente-b/invoices', user)).toBe(true);
      expect(remember).not.toHaveBeenCalled();
    });

    it('conserva el fragmento al redirigir', () => {
      adoptOrganization = jest.fn(() => of<OrganizationAdoption>('refused'));
      expect(run('/e/cliente-b/settings#settings/profile', user)).toBe('/e/cliente-a/settings#settings/profile');
    });
  });

  describe('una URL sin empresa, o con una ajena', () => {
    it('una URL SIN empresa se reenvía a la misma página dentro de la del usuario', () => {
      expect(run('/accounting/journal-entries', user)).toBe('/e/cliente-a/accounting/journal-entries');
    });

    it('una empresa ajena se reenvía a la propia, sin decir si existe', () => {
      expect(run('/e/empresa-ajena/invoices', user)).toBe('/e/cliente-a/invoices');
      expect(adoptOrganization).not.toHaveBeenCalled();
    });

    it('prefiere la última empresa usada al respaldar', () => {
      expect(run('/invoices', user, { lastUsed: 'cliente-b' })).toBe('/e/cliente-b/invoices');
    });

    it('descarta una empresa recordada a la que ya no se pertenece', () => {
      expect(run('/e/empresa-antigua/invoices', user, { lastUsed: 'empresa-antigua' })).toBe(
        '/e/cliente-a/invoices',
      );
    });

    it('un usuario sin ninguna empresa va a la pantalla que lo explica', () => {
      expect(run('/invoices', { organization: null, organizations: [] })).toBe('/unauthorized');
    });

    it('nunca redirige a la misma URL que está evaluando', () => {
      // Un principal sin slug utilizable y una empresa recordada que ya no es accesible.
      expect(run('/e/cliente-a/invoices', { organization: { id: 'x' }, organizations: [] }, { lastUsed: 'cliente-a' })).toBe(
        '/unauthorized',
      );
    });
  });

  it('sin principal no decide nada: de eso se encarga authGuard, que corre antes', () => {
    expect(run('/invoices', null)).toBe(true);
  });
});
