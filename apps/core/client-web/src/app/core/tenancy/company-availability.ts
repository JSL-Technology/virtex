import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Router, UrlTree } from '@angular/router';
import { isCompanyUnavailableReason, type CompanyUnavailableReason } from '@virtex/shared/types';

/**
 * Una empresa que no se puede atender, y la página que lo explica.
 *
 * El plano de control decide si una empresa se puede atender: su inquilino y su organización
 * activos, y su celda, esta (M5; `CompanyPlacementGuard` en el servidor). Cuando no se puede, el
 * servidor rechaza cada ruta de la empresa con el mismo motivo, y la sesión lo dice en
 * `organization.availability`. El cliente muestra una sola página con ese motivo en vez de una
 * pantalla llena de errores: la persona no puede hacer nada en esa empresa, y lo que sí puede hacer
 * —volver a intentarlo, ir a otra de sus empresas, cerrar la sesión— está en esa página.
 */

/** La página que explica que una empresa no se puede atender. Fuera de las rutas de la empresa. */
export const COMPANY_UNAVAILABLE_PATH = '/unavailable';

/** El prefijo de la clave con la que el servidor redacta cada motivo (`unavailableMessageKey`). */
const MESSAGE_KEY_PREFIX = 'organizations.unavailable.';

/** Los estados con los que el servidor rechaza una empresa que no atiende (`refusalFor`). */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([403, 421, 503]);

/** La clave del catálogo que explica `reason`. */
export function unavailableMessageKey(reason: CompanyUnavailableReason): string {
  return `${MESSAGE_KEY_PREFIX}${reason}`;
}

/**
 * El motivo de una respuesta de la API que rechaza una empresa que no se puede atender, o null si es
 * otra cosa.
 *
 * Se lee la clave del mensaje, no el texto: el texto está en el idioma de quien pregunta. Y solo en
 * los estados con los que el servidor rechaza una empresa, para que un 400 que mencione la clave
 * por otra razón no se confunda con esto.
 */
export function unavailableReasonOf(error: unknown): CompanyUnavailableReason | null {
  if (!(error instanceof HttpErrorResponse) || !REFUSAL_STATUSES.has(error.status)) return null;
  const key: unknown = (error.error as { messageKey?: unknown } | null)?.messageKey;
  if (typeof key !== 'string' || !key.startsWith(MESSAGE_KEY_PREFIX)) return null;
  const reason = key.slice(MESSAGE_KEY_PREFIX.length);
  return isCompanyUnavailableReason(reason) ? reason : null;
}

/**
 * Si lo que cierra la empresa puede pasar solo, y volver a intentarlo tiene sentido.
 *
 * Un traslado termina; una empresa en otra celda, o en una celda que ya no atiende, se abre de
 * nuevo por la ruta que la lleva a la suya; una empresa que el plano de control no encontró puede
 * aparecer. Una suspensión o un cierre, en cambio, solo los levanta quien administra el servicio, y
 * ofrecer «volver a intentar» prometería algo que no va a pasar.
 */
export function mayPassOnItsOwn(reason: CompanyUnavailableReason): boolean {
  switch (reason) {
    case 'tenant_moving':
    case 'other_cell':
    case 'cell_closed':
    case 'unknown_company':
      return true;
    case 'tenant_suspended':
    case 'tenant_closed':
    case 'organization_suspended':
    case 'organization_closed':
      return false;
  }
}

/** Lo que la página necesita saber: por qué, de qué empresa y desde qué página. */
export interface CompanyUnavailability {
  reason: CompanyUnavailableReason;
  /** El slug de la empresa, si se sabe. */
  company: string | null;
  /** La página que se estaba viendo o abriendo, para volver a ella si la empresa se abre. */
  url: string | null;
}

/** La dirección de la página que explica `unavailability`. */
export function companyUnavailableUrl(router: Router, unavailability: CompanyUnavailability): UrlTree {
  const queryParams: Record<string, string> = { reason: unavailability.reason };
  if (unavailability.company) queryParams['org'] = unavailability.company;
  if (unavailability.url) queryParams['url'] = unavailability.url;
  return router.createUrlTree([COMPANY_UNAVAILABLE_PATH], { queryParams });
}

/** Si `url` es la página que explica que una empresa no se puede atender. */
export function isCompanyUnavailablePage(url: string): boolean {
  const path = url.split('?')[0].split('#')[0];
  return path === COMPANY_UNAVAILABLE_PATH;
}

/**
 * Lleva la ventana a la página que explica que su empresa no se puede atender, una sola vez.
 *
 * Una página dispara una docena de llamadas a la vez, y cuando la empresa no se puede atender
 * fallan todas juntas con el mismo motivo. Cada una que navegara cancelaría la navegación de la
 * anterior: la primera basta, y las demás esperan a que termine.
 */
@Injectable({ providedIn: 'root' })
export class CompanyUnavailableNotice {
  private readonly router = inject(Router);
  private navigating = false;

  show(reason: CompanyUnavailableReason, company: string | null): void {
    if (this.navigating || isCompanyUnavailablePage(this.router.url)) return;
    this.navigating = true;
    const url = companyUnavailableUrl(this.router, { reason, company, url: this.router.url });
    void this.router
      .navigateByUrl(url)
      .catch(() => false)
      .finally(() => (this.navigating = false));
  }
}
