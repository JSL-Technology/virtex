import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Ip, Post, Query, Res } from '@nestjs/common';
import type { HttpResponse as Response } from '../common/http/http.types';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { DesktopAuthService } from './services/desktop-auth.service';
import { CookieService } from './services/cookie.service';
import { Public } from '../security/decorators/public.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { UserResponseDto } from './dto/user-response.dto';
import { DesktopAuthStartDto, DesktopAuthApproveDto, DesktopAuthExchangeDto } from './dto/desktop-auth.dto';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * Browser-handoff sign-in for the desktop (Electron) shell. See `DesktopAuthService` for the model
 * and its security rationale (RFC 8628 / RFC 8252, PKCE, explicit consent on a matching user code).
 *
 * `start`, `info` and `exchange` are @Public: they run before the desktop has a session. `approve`
 * is the only authenticated route — it is the signed-in browser authorising the desktop — and is the
 * single point where a user is bound to a handoff.
 */
@ApiTags('Auth')
@InModule('identidad')
@AllowInactiveSubscription()
@Controller('auth/desktop')
@AuthenticatedOnly(
  'Only `approve` is authenticated — the signed-in browser authorising a desktop. The rest run\n' +
  'before the desktop has a session and are @Public and rate-limited.',
)
export class AuthDesktopController {
  constructor(
    private readonly desktopAuth: DesktopAuthService,
    private readonly cookieService: CookieService,
  ) {}

  @Public()
  @Post('start')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Open a desktop sign-in handoff' })
  start(@Body() dto: DesktopAuthStartDto) {
    return this.desktopAuth.start(dto.codeChallenge);
  }

  @Public()
  @Get('info')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'The user code and status for a handoff (for the browser consent screen)' })
  info(@Query('handoff') handoffId: string) {
    return this.desktopAuth.info(handoffId);
  }

  @Post('approve')
  @ApiOperation({ summary: 'Authorise a desktop handoff from the signed-in browser' })
  async approve(@CurrentUser() user: AuthenticatedUser, @Body() dto: DesktopAuthApproveDto) {
    await this.desktopAuth.approve(dto.handoffId, { id: user.id, organizationId: user.organizationId });
    return { success: true };
  }

  @Public()
  @Post('exchange')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Redeem an approved handoff for a session (polled by the desktop)' })
  async exchange(
    @Body() dto: DesktopAuthExchangeDto,
    @Res({ passthrough: true }) res: Response,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const result = await this.desktopAuth.exchange(dto.handoffId, dto.codeVerifier, ip, userAgent);
    if (result.status === 'pending') {
      return { status: 'pending' as const };
    }
    // The desktop made this request, so the cookies land in ITS jar — the whole point of the handoff.
    this.cookieService.setAuthCookies(res, result.accessToken, result.refreshToken, { userId: result.user.id });
    return {
      status: 'approved' as const,
      user: plainToInstance(UserResponseDto, result.user, { excludeExtraneousValues: true }),
    };
  }
}
