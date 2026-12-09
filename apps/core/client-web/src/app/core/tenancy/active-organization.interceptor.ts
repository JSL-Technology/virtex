import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';

import { ActiveOrganizationService } from './active-organization.service';
import { CompanyUnavailableNotice, unavailableReasonOf } from './company-availability';
import { ACTIVE_ORGANIZATION_HEADER } from './organization-url';

/**
 * Manda la empresa de ESTA ventana en cada llamada a la API.
 *
 * Es la mitad cliente de la decisión: la empresa activa ya no es una propiedad de la sesión —que
 * comparten todas las pestañas— sino de la ventana, y la ventana la declara en cada petición. Dos
 * pestañas en dos empresas distintas son dos cabeceras distintas sobre la misma sesión.
 *
 * Solo se añade a las llamadas a la propia API: una petición a un tercero no tiene por qué saber
 * en qué empresa está trabajando quien la origina. Y solo cuando la URL trae una empresa, de modo
 * que las pantallas públicas —iniciar sesión, el alta, el retorno del pago— salen exactamente
 * igual que antes.
 *
 * Una petición que ya nombra su empresa se respeta. Al entrar en otra empresa, la ventana lee la
 * sesión de la empresa a la que va (`AuthService.adoptOrganization`) mientras su URL todavía es
 * la de la empresa de la que sale. Sellarla con la URL describiría la empresa equivocada.
 *
 * Que la cabecera la ponga el cliente no la hace confiable, y el servidor no la trata como tal:
 * `ActiveTenantGuard` resuelve el slug y comprueba la pertenencia en cada petición. Esto es
 * conveniencia; la autorización está al otro lado.
 *
 * Y como sabe en qué empresa actuó la petición, es quien reconoce que el servidor la rechazó porque
 * esa empresa no se puede atender (`CompanyPlacementGuard`: en traslado, suspendida, cerrada, en
 * otra celda). La ventana va entonces a la página que lo explica, una vez, en lugar de mostrar cada
 * llamada fallida. Las peticiones que nombran otra empresa no se tocan: su rechazo es de esa
 * empresa, no de la de la ventana.
 */
export const activeOrganizationInterceptor: HttpInterceptorFn = (request, next) => {
  const isOwnApi = request.url.startsWith('/api/') || request.url.includes('/api/v1/');
  if (!isOwnApi) return next(request);
  if (request.headers.has(ACTIVE_ORGANIZATION_HEADER)) return next(request);

  const slug = inject(ActiveOrganizationService).slug();
  if (!slug) return next(request);

  const notice = inject(CompanyUnavailableNotice);
  return next(request.clone({ setHeaders: { [ACTIVE_ORGANIZATION_HEADER]: slug } })).pipe(
    catchError((error: unknown) => {
      const reason = unavailableReasonOf(error);
      if (reason) notice.show(reason, slug);
      // Quien hizo la llamada sigue recibiendo su error: la página se abre, pero nadie se queda
      // esperando una respuesta que no llega.
      return throwError(() => error);
    }),
  );
};
