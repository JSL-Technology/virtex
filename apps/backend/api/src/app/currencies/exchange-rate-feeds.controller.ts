import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { RequiresPlatformPermission } from '../security/decorators/platform-permission.decorator';
import { PLATFORM_PERMISSIONS } from '../security/platform-permissions';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { CompareOfficialRatesDto, CorrectOfficialRateDto, CorrectedRateParamsDto, OfficialRateFeedRunsQueryDto, RunOfficialRateFeedDto, SetOfficialRateFeedStatusDto } from './dto/official-rate-feed.dto';
import { OfficialRatesService } from './official-rates.service';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * The official-rate feeds (FINB-03), for the platform's operators.
 *
 * A feed writes the official rate every company of its market converts with, so operating it is a
 * platform right on top of the tenant one — which no tenant role can hold. Activating a feed, which
 * is what makes its figures official, takes the reference-data right; reading one and looking at
 * its log take the right to refresh the shared rates.
 */
@ApiTags('Official exchange-rate feeds')
@ApiBearerAuth()
@InModule('plataforma')
@Controller('exchange-rate-feeds')
export class ExchangeRateFeedsController {
  constructor(private readonly official: OfficialRatesService) {}

  @Get()
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @ApiOperation({ summary: 'Cada fuente de tasa oficial: qué lee, en qué estado está y su última lectura.' })
  list() {
    return this.official.feeds();
  }

  @Get(':code')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @ApiOperation({ summary: 'Una fuente de tasa oficial.' })
  feed(@Param('code') code: string) {
    return this.official.feed(code);
  }

  @Get(':code/runs')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @ApiOperation({ summary: 'Las lecturas de una fuente, de la más reciente a la más antigua.' })
  runs(@Param('code') code: string, @Query() query: OfficialRateFeedRunsQueryDto) {
    return this.official.history(code, query.limit);
  }

  @Post(':code/runs')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lee la fuente ahora: compara en observación, escribe si está activa.' })
  run(@Param('code') code: string, @Body() dto: RunOfficialRateFeedDto, @CurrentUser() user: AuthenticatedUser) {
    return this.official.run(code, { trigger: 'OPERATOR', actorUserId: user.id, ...dto });
  }

  @Put(':code/status')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  // Activating a feed is what makes its figures every company's official rate.
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @ApiOperation({ summary: 'Activa la fuente, la devuelve a observación o la desactiva.' })
  setStatus(@Param('code') code: string, @Body() dto: SetOfficialRateFeedStatusDto, @CurrentUser() user: AuthenticatedUser) {
    return this.official.setStatus(code, dto.status, user.id);
  }

  @Post(':code/comparison')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Contrasta las tasas guardadas con una tabla que publica otra autoridad.' })
  compare(@Param('code') code: string, @Body() dto: CompareOfficialRatesDto) {
    return this.official.compare(code, dto.rates);
  }

  @Put(':code/corrections')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  // One figure every company of the market converts with: the right that approves reference data.
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Escribe la tasa oficial de un día en lugar de la publicada, con su motivo.' })
  correct(@Param('code') code: string, @Body() { reason, ...figure }: CorrectOfficialRateDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.official.correct(code, figure, reason, user.id);
  }

  @Delete(':code/corrections/:currency/:effectiveOn')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Devuelve a la fuente un día corregido.' })
  release(@Param() { code, ...day }: CorrectedRateParamsDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.official.release(code, day, user.id);
  }
}
