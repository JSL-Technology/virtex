import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';

import { AuthenticatedUser } from '../../security/principal';
import { ForbiddenError } from '../../i18n/localized.exception';
import { ActiveCompanyDenial, ActiveCompanyResolver, requestedCompanyOf } from './active-company';

export { ACTIVE_ORGANIZATION_HEADER } from './active-company';

/**
 * La petición, tipada con el principal de la APLICACIÓN.
 *
 * No se usa `AuthenticatedRequest` de `@virtex/shared/util-auth` porque su `user.roles` es
 * `string[]` mientras el principal que construye `UserIdentityService` lleva objetos: los dos
 * tipos se desviaron y aquí hay que ESCRIBIR el principal, no solo leerle el `organizationId`
 * como hace el interceptor de conexión. Tipar lo que de verdad se maneja evita el cast que
 * ocultaría la diferencia.
 */
interface TenantScopedRequest {
  user?: AuthenticatedUser;
  headers?: Record<string, string | string[] | undefined>;
}

/**
 * Resuelve la empresa en la que actúa CADA petición, y la autoriza.
 *
 * ## El problema que resuelve
 *
 * El inquilino vivía solo en el token, y cambiar de empresa emitía tokens nuevos. Como el token
 * lo comparten todas las pestañas del navegador, cambiar de empresa en una cambiaba en silencio
 * la empresa en la que escribían las demás: una pestaña mostrando los libros de A y posteando en
 * los de B. En un ERP eso no es una molestia de interfaz, es un asiento en el libro equivocado.
 *
 * Ahora la empresa activa viaja por petición, en una cabecera que el cliente deriva de la propia
 * URL (`/e/{slug}/...`). Dos pestañas en dos empresas distintas son dos cabeceras distintas sobre
 * la misma sesión, y ninguna afecta a la otra.
 *
 * ## Por qué esto no es un agujero
 *
 * La cabecera la controla el cliente, así que **no se cree nada**: se resuelve el slug a una
 * empresa y se comprueba la pertenencia del usuario a ESA empresa contra
 * `user_organizations`, exactamente por el mismo camino que ya autorizaba un token con
 * `organizationId` explícito. Si no pertenece, la petición se rechaza con 403 y se registra.
 *
 * Y el principal no se parchea a medias: se vuelve a resolver completo para la empresa pedida, de
 * modo que los roles y permisos que evalúa `PermissionsGuard` son los de esa empresa y no los de
 * la del token. Copiar solo el `organizationId` habría dejado a un usuario actuando en la empresa
 * B con los permisos que tiene en la A, que es un agujero peor que el que se venía a cerrar.
 *
 * ## Orden
 *
 * Se registra después de `JwtAuthGuard` —necesita `request.user`— y antes de `PermissionsGuard`,
 * que es quien lee los permisos que este guard acaba de recalcular. Ese orden es el de
 * declaración en `app.module.ts`, y `active-tenant.guard.spec.ts` lo fija.
 *
 * Sin cabecera, no cambia nada: la empresa sigue siendo la del token. Eso mantiene funcionando a
 * cualquier cliente antiguo y al POS, y hace que este guard sea aditivo.
 *
 * ## Una regla, tres usos
 *
 * La decisión es de `ActiveCompanyResolver`, la misma que usan el arranque de la sesión y su
 * renovación para describir al cliente quién es en esa ventana. Este guard solo decide qué hacer
 * con una negativa: registrarla y responder 403, igual para una empresa que no existe que para una
 * ajena.
 */
@Injectable()
export class ActiveTenantGuard implements CanActivate {
  private readonly logger = new Logger(ActiveTenantGuard.name);

  constructor(private readonly activeCompany: ActiveCompanyResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const request = context.switchToHttp().getRequest<TenantScopedRequest>();
    const user = request.user;
    if (!user) return true; // Ruta pública: no hay empresa que resolver.

    const decision = await this.activeCompany.decide(user, requestedCompanyOf(request.headers));
    switch (decision.outcome) {
      case 'token':
        return true;
      case 'switched':
        // El principal completo de la empresa pedida: roles y permisos de ESA empresa, que son los
        // que evalúa `PermissionsGuard` a continuación.
        request.user = decision.principal;
        return true;
      case 'denied':
        // Una empresa que no existe, una ajena y una a la que una suplantación no puede seguir
        // responden LO MISMO a propósito: la diferencia permitiría enumerar qué empresas hay en el
        // producto probando slugs. El motivo queda en el registro, no en la respuesta.
        this.logDenial(user, decision.reason, decision.requested);
        throw new ForbiddenError('auth.organization_not_accessible');
    }
  }

  private logDenial(user: AuthenticatedUser, reason: ActiveCompanyDenial, requested: string): void {
    if (reason === 'unknown_company') {
      this.logger.warn(
        { event: 'active_tenant_unknown', userId: user.id, requested },
        'La cabecera de empresa activa no resuelve a ninguna empresa',
      );
    } else if (reason === 'impersonation') {
      this.logger.warn(
        { event: 'impersonation_tenant_escape_denied', userId: user.id, requested },
        'Una sesión de suplantación intentó actuar fuera de la empresa para la que se autorizó',
      );
    } else if (reason === 'api_key') {
      this.logger.warn(
        { event: 'api_key_tenant_escape_denied', userId: user.id, apiKeyId: user.apiKey?.id, requested },
        'Una clave de API intentó actuar en una empresa que no es la suya',
      );
    } else {
      this.logger.warn(
        { event: 'active_tenant_denied', userId: user.id, requested },
        'El usuario no pertenece a la empresa que pide la cabecera',
      );
    }
  }
}
