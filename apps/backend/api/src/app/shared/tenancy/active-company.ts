import { Injectable } from '@nestjs/common';

import { AuthenticatedUser } from '../../security/principal';
import { isOrganizationSlug } from './organization-slug';
import { OrganizationLookupPort, PrincipalResolverPort } from './ports/active-tenant.ports';
import { isMembershipDenial } from './membership-denial';

/** La cabecera con la que el cliente dice en qué empresa actúa esta petición. */
export const ACTIVE_ORGANIZATION_HEADER = 'x-virtex-organization';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * La empresa que nombra una petición —su slug o su uuid, sin espacios—, o null si no nombra ninguna.
 *
 * Solo lee: no dice si existe ni si quien pregunta pertenece a ella. Eso lo decide
 * {@link ActiveCompanyResolver}.
 */
export function requestedCompanyOf(headers: Record<string, string | string[] | undefined> | undefined): string | null {
  const value = headers?.[ACTIVE_ORGANIZATION_HEADER];
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' && single.trim() !== '' ? single.trim() : null;
}

/**
 * Por qué una petición no puede actuar en la empresa que nombra.
 *
 * - `unknown_company`: el valor no tiene forma de slug ni de uuid, o no resuelve a ninguna empresa.
 * - `impersonation`: la sesión es una suplantación, autorizada para UNA empresa: la del token.
 * - `not_member`: la empresa existe y esta persona no pertenece a ella.
 *
 * Quien responde a una petición no debe distinguir la primera de la tercera ante el cliente: la
 * diferencia diría qué empresas existen en el producto. El motivo sirve para el registro.
 */
export type ActiveCompanyDenial = 'unknown_company' | 'impersonation' | 'not_member' | 'api_key';

/** En qué empresa actúa una petición, decidido una sola vez y con una sola regla. */
export type ActiveCompanyDecision =
  /** En la del token: la petición no nombra otra, o nombra esa misma. */
  | { readonly outcome: 'token' }
  /** En otra empresa de esta persona, con el principal resuelto COMPLETO para ella. */
  | { readonly outcome: 'switched'; readonly principal: AuthenticatedUser }
  /** En ninguna de las que nombra: la petición no puede actuar ahí. */
  | { readonly outcome: 'denied'; readonly reason: ActiveCompanyDenial; readonly requested: string };

/**
 * La regla que decide en qué empresa actúa una petición, en un solo sitio.
 *
 * ## Por qué existe
 *
 * La empresa activa viaja por petición, en una cabecera que el cliente deriva de su propia URL
 * (`/e/{slug}/...`): dos pestañas en dos empresas son dos cabeceras sobre la misma sesión.
 * `ActiveTenantGuard` aplicaba la regla a cada petición protegida, pero las dos respuestas que le
 * dicen al cliente QUIÉN es en esa ventana —el arranque de la sesión y su renovación— son públicas,
 * el guard no corre en ellas, y describían siempre la empresa del token. Una ventana abierta en la
 * empresa B recibía el principal de la A: sus permisos, su plan, sus productos, su disponibilidad y
 * su país. El menú ofrecía lo que B no tiene y escondía lo que B sí tiene, y el servidor —que sí
 * resolvía B en cada petición— lo negaba o lo permitía al revés de lo que se veía.
 *
 * Dos copias de la regla serían dos sitios donde olvidar una mitad, y la mitad olvidable es la que
 * importa: que una suplantación no sale de su empresa, o que el principal se resuelve entero para
 * la empresa pedida y no solo su `organizationId`. Por eso las dos respuestas y el guard preguntan
 * aquí, y solo difieren en qué hacen con una negativa.
 *
 * ## La regla, en orden
 *
 * 1. Sin cabecera, la empresa del token.
 * 2. La forma se valida ANTES de consultar: un valor con caracteres raros no llega al repositorio
 *    ni al registro.
 * 3. Un slug que no existe y uno ajeno se tratan igual hacia fuera.
 * 4. La empresa del token no necesita resolverse otra vez.
 * 5. Una suplantación no sigue a la persona suplantada a sus otras empresas: estaba autorizada
 *    para una, y seguirla convertiría una herramienta de soporte en acceso a libros de extraños.
 * 6. Para cualquier otra, el principal se resuelve completo para ella, lo que comprueba la
 *    pertenencia y recalcula roles y permisos. Solo la negativa por pertenencia se traduce; una
 *    cuenta desactivada o bloqueada entre dos peticiones habla de quien pregunta, no de la empresa,
 *    y sigue su camino.
 */
@Injectable()
export class ActiveCompanyResolver {
  constructor(
    private readonly organizations: OrganizationLookupPort,
    private readonly identity: PrincipalResolverPort,
  ) {}

  /** En qué empresa actúa `user` cuando la petición nombra `requested`. */
  async decide(user: AuthenticatedUser, requested: string | null): Promise<ActiveCompanyDecision> {
    if (!requested) return { outcome: 'token' };

    const organizationId =
      UUID.test(requested) || isOrganizationSlug(requested) ? await this.organizations.findIdByRef(requested) : null;
    if (!organizationId) return { outcome: 'denied', reason: 'unknown_company', requested };

    if (organizationId === user.organizationId) return { outcome: 'token' };

    if (user.isImpersonating) return { outcome: 'denied', reason: 'impersonation', requested };

    // An API key belongs to one company. The person who issued it may work in others; the key may not.
    if (user.apiKey) return { outcome: 'denied', reason: 'api_key', requested };

    try {
      return { outcome: 'switched', principal: await this.identity.resolveForOrganization(user, organizationId) };
    } catch (error) {
      if (isMembershipDenial(error)) return { outcome: 'denied', reason: 'not_member', requested };
      throw error;
    }
  }

  /**
   * El principal de la empresa que nombra la petición cuando `user` puede actuar en ella, y si no,
   * `user` tal cual.
   *
   * Para las respuestas que DESCRIBEN la sesión en vez de actuar en una empresa —el arranque y la
   * renovación—, que no niegan nada: contestan siempre, y el cliente, al ver que la empresa del
   * principal no es la que pidió, lleva la ventana a una a la que sí pertenece. Una empresa que no
   * existe y una ajena dan la misma respuesta —la del token—, así que no hay oráculo.
   */
  async principalFor(user: AuthenticatedUser, requested: string | null): Promise<AuthenticatedUser> {
    const decision = await this.decide(user, requested);
    return decision.outcome === 'switched' ? decision.principal : user;
  }
}
