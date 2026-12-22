import { Injectable, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../../../security/decorators/public.decorator';
import { isPublicApiRoute } from '../../../security/decorators/public-api.decorator';
import { AuthenticatedUser } from '../../../security/principal';
import { UnauthorizedError } from '../../../i18n/localized.exception';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    // Authenticated by its API key, in `PublicApiGuard`, which runs first. Checked rather than
    // assumed: an order changed by mistake must close the route, not open it.
    if (isPublicApiRoute(this.reflector, context)) {
      if (!context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user?.apiKey) {
        throw new UnauthorizedError('integrations.invalid_api_key');
      }
      return true;
    }

    return super.canActivate(context);
  }
}
