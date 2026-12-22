import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ForbiddenError, UnauthorizedError } from '../../i18n/localized.exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { isPublicApiRoute } from '../decorators/public-api.decorator';
import { API_KEY_PREFIX, ApiKeyAuthenticator } from '../ports/api-key-authenticator.port';
import type { AuthenticatedUser } from '../principal';

interface KeyedRequest {
  user?: AuthenticatedUser;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Authenticates the public API, and keeps its credential out of everything else.
 *
 * Registered before `JwtAuthGuard`: on a public API route the key is the only way in, and the
 * principal it yields goes through the same guards as a person's — company, rate limit, placement,
 * permissions, product — because those decide what may be done, and this only decides who asks.
 */
@Injectable()
export class PublicApiGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly keys: ApiKeyAuthenticator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<KeyedRequest>();
    const token = presentedApiKey(request.headers);

    if (!isPublicApiRoute(this.reflector, context)) {
      // Said plainly rather than answered 401: the key may be good, and rotating it would not help.
      // A route anyone may call (the contract itself, a health check) minds no credential.
      const open = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
      if (token && !open) throw new ForbiddenError('integrations.route_not_public');
      return true;
    }

    const principal = token ? await this.keys.authenticate(token, request.ip ?? null) : null;
    if (!principal) {
      context.switchToHttp().getResponse<{ header(name: string, value: string): unknown }>()
        .header('www-authenticate', token ? 'Bearer error="invalid_token"' : 'Bearer');
      throw new UnauthorizedError('integrations.invalid_api_key');
    }
    request.user = principal;
    return true;
  }
}

/** The API key of an `Authorization: Bearer` header; null when it carries none, or another kind of token. */
function presentedApiKey(headers: KeyedRequest['headers']): string | null {
  const header = headers['authorization'];
  const token = /^Bearer\s+(\S+)$/i.exec(typeof header === 'string' ? header : '')?.[1];
  return token?.startsWith(API_KEY_PREFIX) ? token : null;
}
