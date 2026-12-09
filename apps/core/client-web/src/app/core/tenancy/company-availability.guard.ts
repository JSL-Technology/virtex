import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';

import { AuthService } from '../services/auth';
import { companyUnavailableUrl } from './company-availability';
import { slugFromUrl } from './organization-url';

/**
 * Ninguna página de una empresa que no se puede atender: en su lugar, la que explica por qué.
 *
 * Corre como `canActivateChild` de `e/:org`, así que llega después de `organizationRouteGuard`, que
 * ya hizo que la sesión describa la empresa de la ruta. Su `availability` es la de esa empresa, y
 * leerla no cuesta una petición: el guard corre en cada navegación dentro de la empresa.
 *
 * El servidor decide cada petición (`CompanyPlacementGuard`); esto evita que alguien entre a una
 * pantalla que va a fallar entera con el mismo motivo. Una disponibilidad que no se leyó, o un
 * rechazo sin motivo, dejan pasar: el servidor sigue decidiendo, y si rechaza, el interceptor de la
 * empresa lleva a la misma página.
 */
export const companyAvailabilityGuard: CanActivateChildFn = (_childRoute, state) => {
  const organization = inject(AuthService).currentUser()?.organization;
  const availability = organization?.availability;
  if (!availability || availability.available || !availability.reason) return true;

  return companyUnavailableUrl(inject(Router), {
    reason: availability.reason,
    company: organization?.slug ?? slugFromUrl(state.url),
    url: state.url,
  });
};
