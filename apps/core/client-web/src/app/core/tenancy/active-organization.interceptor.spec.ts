import { TestBed } from '@angular/core/testing';
import { HttpRequest, HttpHandlerFn, HttpEvent, HttpHeaders, HttpErrorResponse } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { signal } from '@angular/core';

import { activeOrganizationInterceptor } from './active-organization.interceptor';
import { ACTIVE_ORGANIZATION_HEADER } from './organization-url';
import { ActiveOrganizationService } from './active-organization.service';
import { CompanyUnavailableNotice } from './company-availability';

/**
 * La cabecera es cómo el servidor sabe en qué empresa actúa esta ventana. Si se pierde, la
 * petición se resuelve con la empresa del token —la de otra pestaña—, que es el error que todo
 * este diseño existe para evitar.
 */
describe('activeOrganizationInterceptor', () => {
  const slug = signal<string | null>('cliente-a');
  let next: jest.Mock<ReturnType<HttpHandlerFn>, [HttpRequest<unknown>]>;
  let show: jest.Mock;

  const send = (
    url: string,
    request: HttpRequest<unknown> = new HttpRequest('GET', url),
    answer: (r: HttpRequest<unknown>) => Observable<HttpEvent<unknown>> = (r) =>
      of({ request: r } as unknown as HttpEvent<unknown>),
  ) => {
    next = jest.fn(answer);
    show = jest.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: ActiveOrganizationService, useValue: { slug } },
        { provide: CompanyUnavailableNotice, useValue: { show } },
      ],
    });
    return TestBed.runInInjectionContext(() =>
      activeOrganizationInterceptor(request, next as unknown as HttpHandlerFn),
    );
  };

  /** Lo que responde el servidor a una empresa que no puede atender (`refusalFor`). */
  const refusal = (status: number, messageKey: string) => () =>
    throwError(() => new HttpErrorResponse({ status, error: { statusCode: status, code: messageKey, messageKey } }));

  beforeEach(() => slug.set('cliente-a'));

  it('sella las llamadas a la propia API', () => {
    send('/api/v1/invoices').subscribe();
    expect(next.mock.calls[0][0].headers.get(ACTIVE_ORGANIZATION_HEADER)).toBe('cliente-a');
  });

  it('no sella una llamada a un tercero: no tiene por qué saber en qué empresa trabajamos', () => {
    send('https://api.stripe.com/v1/tokens').subscribe();
    expect(next.mock.calls[0][0].headers.has(ACTIVE_ORGANIZATION_HEADER)).toBe(false);
  });

  it('sin empresa —login, alta, retorno de pago— la petición sale igual que antes', () => {
    slug.set(null);
    send('/api/v1/auth/login').subscribe();
    expect(next.mock.calls[0][0].headers.has(ACTIVE_ORGANIZATION_HEADER)).toBe(false);
  });

  it('no muta la petición original', () => {
    const result = send('/api/v1/invoices');
    result.subscribe();
    expect(next.mock.calls[0][0]).not.toBe(undefined);
    expect(next.mock.calls[0][0].headers.get(ACTIVE_ORGANIZATION_HEADER)).toBe('cliente-a');
  });

  it('respeta la empresa que la petición ya nombra: la ventana pregunta por la empresa a la que entra', () => {
    // La URL aún es la de cliente-a; la sesión se pide para cliente-b, la empresa de destino.
    const explicit = new HttpRequest('GET', '/api/v1/auth/session', {
      headers: new HttpHeaders({ [ACTIVE_ORGANIZATION_HEADER]: 'cliente-b' }),
    });
    send('/api/v1/auth/session', explicit).subscribe();
    expect(next.mock.calls[0][0].headers.get(ACTIVE_ORGANIZATION_HEADER)).toBe('cliente-b');
  });

  describe('una empresa que no se puede atender', () => {
    it.each([
      [503, 'tenant_moving'],
      [421, 'other_cell'],
      [403, 'organization_suspended'],
    ])('un %s por %s lleva la ventana a la página que lo explica, y quien llamó recibe su error', (status, reason) => {
      const errors: unknown[] = [];
      send('/api/v1/invoices', undefined, refusal(status, `organizations.unavailable.${reason}`)).subscribe({
        error: (e: unknown) => errors.push(e),
      });

      expect(show).toHaveBeenCalledWith(reason, 'cliente-a');
      expect(errors).toHaveLength(1);
      expect((errors[0] as HttpErrorResponse).status).toBe(status);
    });

    it('otro rechazo no lleva a ninguna parte: un permiso que falta es de la persona, no de la empresa', () => {
      send('/api/v1/invoices', undefined, refusal(403, 'errors.forbidden')).subscribe({ error: () => undefined });
      expect(show).not.toHaveBeenCalled();
    });

    it('un motivo que el contrato no conoce tampoco', () => {
      send('/api/v1/invoices', undefined, refusal(503, 'organizations.unavailable.algo_nuevo')).subscribe({
        error: () => undefined,
      });
      expect(show).not.toHaveBeenCalled();
    });

    it('el rechazo de una petición que nombra otra empresa es de esa empresa, no de la ventana', () => {
      const explicit = new HttpRequest('GET', '/api/v1/auth/session', {
        headers: new HttpHeaders({ [ACTIVE_ORGANIZATION_HEADER]: 'cliente-b' }),
      });
      send('/api/v1/auth/session', explicit, refusal(503, 'organizations.unavailable.tenant_moving')).subscribe({
        error: () => undefined,
      });
      expect(show).not.toHaveBeenCalled();
    });
  });
});
