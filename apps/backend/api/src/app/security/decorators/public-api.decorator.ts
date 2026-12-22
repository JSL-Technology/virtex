import { ExecutionContext, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const PUBLIC_API_ROUTE = 'virtex:public-api-route';

/**
 * The route belongs to the public API: it answers API keys, and only them.
 *
 * An allow-list, for the reason every other control here is one: a key that worked wherever it was
 * not forbidden would reach each new screen's endpoint the day it was written. The session of a
 * person at a browser does not open these routes either, so the two credentials never share a path
 * and CSRF, which rides on cookies, has nothing to ride on.
 */
export const PublicApiRoute = () => SetMetadata(PUBLIC_API_ROUTE, true);

export function isPublicApiRoute(reflector: Reflector, context: ExecutionContext): boolean {
  return reflector.getAllAndOverride<boolean>(PUBLIC_API_ROUTE, [context.getHandler(), context.getClass()]) === true;
}
