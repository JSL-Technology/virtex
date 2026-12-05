import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { COMPANY_UNAVAILABLE_REASONS } from '@virtex/shared/types';

import {
  CompanyUnavailableNotice,
  companyUnavailableUrl,
  isCompanyUnavailablePage,
  mayPassOnItsOwn,
  unavailableMessageKey,
  unavailableReasonOf,
} from './company-availability';
import { companyAvailabilityGuard } from './company-availability.guard';
import { AuthService } from '../services/auth';

/**
 * Una empresa que no se puede atender se explica en una página, no en una pantalla de errores.
 * Estas pruebas cubren cómo se reconoce el rechazo del servidor, a dónde lleva y cuántas veces.
 */
describe('una empresa que no se puede atender', () => {
  const refusal = (status: number, messageKey: unknown) =>
    new HttpErrorResponse({ status, error: { statusCode: status, messageKey } });

  describe('unavailableReasonOf', () => {
    it.each([
      [503, 'tenant_moving'],
      [503, 'cell_closed'],
      [421, 'other_cell'],
      [403, 'tenant_suspended'],
      [403, 'organization_closed'],
    ])('reconoce un %s con la clave de %s', (status, reason) => {
      expect(unavailableReasonOf(refusal(status, `organizations.unavailable.${reason}`))).toBe(reason);
    });

    it('lee la clave que el servidor redacta para cada motivo, la misma que muestra la página', () => {
      for (const reason of COMPANY_UNAVAILABLE_REASONS) {
        expect(unavailableReasonOf(refusal(403, unavailableMessageKey(reason)))).toBe(reason);
      }
    });

    it.each([
      ['otro rechazo', refusal(403, 'errors.forbidden')],
      ['un motivo que el contrato no conoce', refusal(503, 'organizations.unavailable.otro')],
      ['la clave con un estado que no es de rechazo', refusal(400, 'organizations.unavailable.tenant_moving')],
      ['un cuerpo sin clave', new HttpErrorResponse({ status: 503, error: null })],
      ['una clave que no es texto', refusal(403, 42)],
      ['algo que no es una respuesta HTTP', new Error('organizations.unavailable.tenant_moving')],
    ])('no confunde %s con esto', (_what, error) => {
      expect(unavailableReasonOf(error)).toBeNull();
    });
  });

  it('solo ofrece volver a intentar cuando lo que cierra la empresa puede pasar solo', () => {
    // Una suspensión o un cierre solo los levanta quien administra el servicio.
    expect(COMPANY_UNAVAILABLE_REASONS.filter((reason) => mayPassOnItsOwn(reason))).toEqual([
      'tenant_moving',
      'other_cell',
      'cell_closed',
      'unknown_company',
    ]);
  });

  describe('la dirección de la página', () => {
    beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

    it('lleva el motivo, la empresa y la página de la que se viene', () => {
      const router = TestBed.inject(Router);
      const url = companyUnavailableUrl(router, {
        reason: 'tenant_moving',
        company: 'cliente-b',
        url: '/e/cliente-b/invoices?status=overdue',
      });
      expect(router.serializeUrl(url)).toBe(
        '/unavailable?reason=tenant_moving&org=cliente-b&url=%2Fe%2Fcliente-b%2Finvoices%3Fstatus%3Doverdue',
      );
    });

    it('sin empresa ni página, solo el motivo', () => {
      const router = TestBed.inject(Router);
      expect(router.serializeUrl(companyUnavailableUrl(router, { reason: 'cell_closed', company: null, url: null }))).toBe(
        '/unavailable?reason=cell_closed',
      );
    });

    it('reconoce la página, con o sin consulta', () => {
      expect(isCompanyUnavailablePage('/unavailable')).toBe(true);
      expect(isCompanyUnavailablePage('/unavailable?reason=tenant_moving')).toBe(true);
      expect(isCompanyUnavailablePage('/e/cliente-a/unavailable')).toBe(false);
      expect(isCompanyUnavailablePage('/unauthorized')).toBe(false);
    });
  });

  describe('CompanyUnavailableNotice', () => {
    let navigateByUrl: jest.Mock;
    let resolveNavigation: (value: boolean) => void;
    let url: string;

    const notice = () => {
      navigateByUrl = jest.fn(
        () => new Promise<boolean>((resolve) => (resolveNavigation = resolve)),
      );
      TestBed.configureTestingModule({
        providers: [
          CompanyUnavailableNotice,
          {
            provide: Router,
            useValue: {
              get url() {
                return url;
              },
              navigateByUrl,
              createUrlTree: (commands: string[], extras: { queryParams: Record<string, string> }) =>
                ({ toString: () => `${commands[0]}?${new URLSearchParams(extras.queryParams)}` }) as unknown as UrlTree,
            },
          },
        ],
      });
      return TestBed.inject(CompanyUnavailableNotice);
    };

    beforeEach(() => (url = '/e/cliente-b/invoices'));

    it('lleva a la página con el motivo, la empresa y la página que se veía', () => {
      notice().show('tenant_moving', 'cliente-b');
      expect(navigateByUrl).toHaveBeenCalledTimes(1);
      expect(String(navigateByUrl.mock.calls[0][0])).toBe(
        '/unavailable?reason=tenant_moving&org=cliente-b&url=%2Fe%2Fcliente-b%2Finvoices',
      );
    });

    it('una vez, aunque fallen juntas todas las llamadas de la página', async () => {
      const shown = notice();
      shown.show('tenant_moving', 'cliente-b');
      shown.show('tenant_moving', 'cliente-b');
      shown.show('tenant_moving', 'cliente-b');
      expect(navigateByUrl).toHaveBeenCalledTimes(1);

      // Terminada esa navegación, un rechazo nuevo sí vuelve a llevar a la página.
      resolveNavigation(false);
      await Promise.resolve();
      await Promise.resolve();
      shown.show('tenant_moving', 'cliente-b');
      expect(navigateByUrl).toHaveBeenCalledTimes(2);
    });

    it('no navega si la ventana ya está en la página', () => {
      url = '/unavailable?reason=tenant_moving&org=cliente-b';
      notice().show('tenant_moving', 'cliente-b');
      expect(navigateByUrl).not.toHaveBeenCalled();
    });
  });

  describe('companyAvailabilityGuard', () => {
    const guard = (organization: unknown, url = '/e/cliente-b/invoices') => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: AuthService, useValue: { currentUser: () => (organization === undefined ? null : { organization }) } },
        ],
      });
      const result = TestBed.runInInjectionContext(() =>
        companyAvailabilityGuard({} as never, { url } as RouterStateSnapshot),
      );
      return result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : result;
    };

    it('deja pasar una empresa que se puede atender', () => {
      expect(guard({ slug: 'cliente-b', availability: { available: true } })).toBe(true);
    });

    it('lleva una empresa que no se puede atender a la página que lo explica', () => {
      expect(guard({ slug: 'cliente-b', availability: { available: false, reason: 'tenant_suspended' } })).toBe(
        '/unavailable?reason=tenant_suspended&org=cliente-b&url=%2Fe%2Fcliente-b%2Finvoices',
      );
    });

    it.each([
      ['una disponibilidad que no se leyó', { slug: 'cliente-b' }],
      ['un rechazo sin motivo', { slug: 'cliente-b', availability: { available: false } }],
      ['una sesión sin empresa', null],
      ['una ventana sin principal', undefined],
    ])('deja decidir al servidor ante %s', (_what, organization) => {
      expect(guard(organization)).toBe(true);
    });
  });
});
