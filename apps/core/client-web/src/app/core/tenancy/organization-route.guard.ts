import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { Observable, map } from 'rxjs';

import { AuthService, OrganizationAdoption } from '../services/auth';
import { injectSignInRedirect } from '../guards/auth-guard';
import { ActiveOrganizationService } from './active-organization.service';
import { pathWithoutOrganization, slugFromUrl } from './organization-url';

/**
 * Asegura que toda ruta autenticada lleve una empresa a la que esta persona pertenece, y que la
 * sesión de la ventana describa esa empresa antes de abrir la página.
 *
 * Cuatro casos, y ninguno deja al usuario en una pantalla vacía:
 *
 * 1. **Sin prefijo** —un enlace viejo, un marcador de antes, la raíz—: redirige a la misma página
 *    dentro de la empresa del principal. Los enlaces existentes siguen funcionando, que es lo que
 *    permite desplegar esto sin romper lo que la gente tiene guardado.
 * 2. **Con una empresa a la que no pertenece** —o que no existe—: redirige a la suya. No se
 *    distingue «no existe» de «no tienes acceso», igual que en el servidor: la diferencia diría a
 *    cualquiera qué empresas hay en el producto.
 * 3. **Con la empresa que la sesión ya describe**: pasa.
 * 4. **Con otra empresa de esta persona** —el selector de empresa, un enlace, el botón atrás—:
 *    la ventana adopta antes esa empresa (`AuthService.adoptOrganization`). Lo que la ventana
 *    puede hacer cambia con la empresa: permisos, productos y módulos, plan, disponibilidad, país,
 *    moneda y zona horaria. Sin esto, la ventana llegaba a la empresa B con todo lo de la A hasta
 *    la siguiente renovación: el menú ofrecía lo que B no tiene, escondía lo que sí tiene, y las
 *    fechas se leían en el calendario de A.
 *
 * El guard NO es la autorización. La autorización la hace el servidor en cada petición
 * (`ActiveTenantGuard` comprueba la pertenencia contra `user_organizations`, y las políticas de
 * la base acotan las filas). Esto es navegación: evita que alguien se quede mirando una pantalla
 * que va a responder 403 a todo, o una que ofrece lo que la empresa no tiene.
 */
export const organizationRouteGuard: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  const auth = inject(AuthService);
  const active = inject(ActiveOrganizationService);
  const signIn = injectSignInRedirect();

  const user = auth.currentUser();
  // Sin principal no hay nada que decidir; `authGuard` ya se ocupa de eso y corre antes.
  if (!user) return true;

  //  La empresa del principal cuenta siempre como accesible, aunque la lista `organizations`
  //  llegue vacía (un bootstrap de sesión antiguo, una caché a medio poblar): el principal ES la
  //  prueba de pertenencia a esa empresa, el servidor la emitió.
  const available = mergeOrganizations(user.organizations ?? [], user.organization);
  const isAvailable = (slug: string | null | undefined): slug is string =>
    !!slug && available.some((o) => o.slug === slug);

  /**
   * La misma página en otra empresa, o la pantalla que explica que no hay ninguna.
   *
   * El fragmento se conserva. `pathWithoutOrganization` lo descarta a propósito —para las
   * pestañas, el fragmento es estado de la ventana y no parte de la página—, pero aquí sí importa:
   * el backend envía por correo enlaces como `/settings/my-profile`, que
   * `settingsModalRedirectGuard` convierte en un fragmento, y perderlo dejaría a quien confirma su
   * cambio de correo mirando el armazón sin la pantalla que venía a ver.
   *
   * Cinturón de seguridad contra bucles: un guard que devuelve la URL que está evaluando obliga al
   * router a re-evaluarla sin fin. Las reglas de arriba no deberían producirlo, pero el coste de
   * equivocarse es una pestaña congelada, así que se corta explícitamente.
   */
  const samePageIn = (slug: string | null | undefined): UrlTree => {
    if (!slug) return router.parseUrl('/unauthorized');
    const hash = state.url.indexOf('#');
    const fragment = hash >= 0 ? state.url.slice(hash) : '';
    const withoutOrg = pathWithoutOrganization(hash >= 0 ? state.url.slice(0, hash) : state.url);
    const target = `${active.urlFor(withoutOrg, slug)}${fragment}`;
    return router.parseUrl(target === state.url ? '/unauthorized' : target);
  };

  /**
   * Pasa, y anota la empresa para volver a ella la próxima vez, si se puede trabajar en ella. Una
   * empresa suspendida o en traslado no es donde alguien quiere aterrizar al volver al producto:
   * `companyAvailabilityGuard` la explica, y la memoria se queda con la última en la que sí se pudo.
   */
  const admit = (slug: string): true => {
    if (auth.currentUser()?.organization?.availability?.available !== false) active.remember(slug);
    return true;
  };

  const requestedSlug = slugFromUrl(state.url);
  if (requestedSlug && isAvailable(requestedSlug)) {
    if (user.organization?.slug === requestedSlug) return admit(requestedSlug);
    return enter(requestedSlug);
  }

  //  Orden del respaldo: la última empresa usada en este navegador, luego la del principal, luego
  //  la primera a la que se tenga acceso. Lo primero es lo que hace que volver al producto te deje
  //  donde estabas en vez de en la empresa que el token traiga.
  //
  //  Cada candidata se valida contra `available`. Antes `lastUsed()` se aceptaba a ciegas: si la
  //  empresa recordada no estaba en la lista (porque la lista llegó vacía o porque el usuario ya
  //  no pertenece), el guard redirigía a LA MISMA URL que acababa de rechazar, y el router entraba
  //  en un bucle infinito que congelaba la pestaña (QA C-02).
  //
  //  Un usuario autenticado sin ninguna empresa no puede usar el producto, y el servidor ya lo
  //  rechaza: `samePageIn(null)` lo lleva a la pantalla que lo explica en vez de a un armazón sin
  //  datos.
  return samePageIn(
    [active.lastUsed(), user.organization?.slug, available[0]?.slug].find(isAvailable) ?? null,
  );

  /**
   * Entra en otra empresa de esta persona: la sesión de la ventana pasa a describirla, y solo
   * entonces se abre la página.
   */
  function enter(slug: string): Observable<boolean | UrlTree> {
    return auth.adoptOrganization(slug).pipe(
      map((adoption: OrganizationAdoption): boolean | UrlTree => {
        switch (adoption) {
          case 'adopted':
            return admit(slug);
          case 'refused':
            // El servidor contestó por otra empresa: la persona ya no pertenece a esta, o es una
            // suplantación, que no sale de la empresa para la que se autorizó. La sesión ya
            // describe la empresa por la que contestó, y la ventana va a la misma página allí.
            return samePageIn(auth.currentUser()?.organization?.slug);
          case 'signed-out':
            return signIn(state.url);
          case 'failed':
            // La API no contestó y nada cambió. Con una página abierta, la ventana se queda en
            // ella: abrir la empresa B con los derechos de la A es justo lo que esto evita, y el
            // selector de empresa avisa de que no pudo cambiar. En la primera navegación no hay
            // página donde quedarse, así que se abre la empresa que la sesión describe.
            return router.navigated ? false : samePageIn(auth.currentUser()?.organization?.slug);
        }
      }),
    );
  }
};

type OrganizationRef = { slug?: string | null };

function mergeOrganizations<T extends OrganizationRef>(
  list: ReadonlyArray<T>,
  principal: T | null | undefined,
): T[] {
  const merged = [...list];
  if (principal?.slug && !merged.some((o) => o.slug === principal.slug)) merged.unshift(principal);
  return merged.filter((o) => !!o.slug);
}
