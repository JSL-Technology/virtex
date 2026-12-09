import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { HttpRequest, HttpResponse } from '../../common/http/http.types';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';
import { ALLOW_UNAVAILABLE_COMPANY_KEY } from '../../shared/tenancy/allow-unavailable-company.decorator';
import { MOVING_RETRY_AFTER_SECONDS, refusalFor } from './company-availability';
import { CompanyPlacementReader } from './company-placement.reader';

/**
 * A request is served only for a company the control plane places here, in a tenant and under a
 * customer that are active (M5, docs/arquitectura/02 §8; ADR-0005, ADR-0011).
 *
 * `ActiveTenantGuard` decides whether the person may enter the company. This guard decides whether
 * the company can be served at all, which no permission, plan or product changes. It answers:
 * - **503** with `Retry-After` while the tenant is frozen to move to another cell. A write accepted
 *   then would be lost, because the copy has already been taken;
 * - **421** when the company lives in another cell, since this one holds none of its data;
 * - **403** when the tenant or its customer is suspended or closed.
 *
 * It runs after `ActiveTenantGuard`, which puts on the request the company it acts in, and before
 * `PermissionsGuard`. Whether the person holds a permission in a company this cell cannot serve is
 * not a question worth asking. The routes that concern the person rather than the company
 * (signing in and out, the session, the list of their companies, switching) say so with
 * `@AllowUnavailableCompany(reason)`.
 */
@Injectable()
export class CompanyPlacementGuard implements CanActivate {
  private readonly logger = new Logger(CompanyPlacementGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly placements: CompanyPlacementReader,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    if (this.reflector.getAllAndOverride<string>(ALLOW_UNAVAILABLE_COMPANY_KEY, targets)) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<HttpRequest & { user?: { id?: string; organization?: { id?: string } } }>();
    // No principal: the authentication guard has already answered. No company: there is nothing to
    // place, and `ProductAccessGuard` refuses a route that needs one.
    const organizationId = request.user?.organization?.id;
    if (!organizationId) return true;

    const availability = await this.placements.availabilityOf(organizationId);
    if (availability.available || !availability.reason) return true;

    this.logger.warn(
      { event: 'company_unavailable', organizationId, reason: availability.reason, userId: request.user?.id, url: request.url },
      '[TENANCY] Refusing a request for a company the control plane does not let this cell serve.',
    );
    if (availability.reason === 'tenant_moving') {
      http.getResponse<HttpResponse>().header('Retry-After', String(MOVING_RETRY_AFTER_SECONDS));
    }
    throw refusalFor(availability.reason);
  }
}
