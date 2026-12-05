import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt/jwt.guard';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { RequiresPlatformPermission } from '../security/decorators/platform-permission.decorator';
import { PLATFORM_PERMISSIONS } from '../security/platform-permissions';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { ExchangeRatesService } from './exchange-rates.service';
import { OfficialRatesService } from './official-rates.service';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import {
  BackfillRatesDto,
  ImportRatesDto,
  RateHistoryQueryDto,
  RecordRateDto,
  RateLookupDto,
} from './dto/exchange-rate.dto';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * Exchange rates.
 *
 * ## Why this route needed a permission more than most
 *
 * `exchange_rates` is deliberately **not** tenant-scoped: what a currency was worth on a given day
 * is a fact about the market, not about the customer. That makes it the one finance table where a
 * write by one tenant changes every other tenant's arithmetic — and `POST /exchange-rates/update`
 * carried `JwtAuthGuard` and nothing else. Any authenticated user of any organization could rewrite
 * the rates the whole platform values its ledgers with, and burn the upstream provider's quota
 * doing it.
 *
 * It is also rate-limited, separately from the global throttle: the refresh calls an external
 * provider that bills per request, and "authorized" is not the same as "unbounded".
 */
@ApiTags('Exchange rates')
@ApiBearerAuth()
@InModule('plataforma')
@Controller('exchange-rates')
export class ExchangeRatesController {
  constructor(
    private readonly exchangeRatesService: ExchangeRatesService,
    private readonly officialRates: OfficialRatesService,
  ) {}

  @Post('update')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  // The shared table every tenant converts with, from a provider billed per request.
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresca las tasas del día desde las fuentes configuradas.' })
  updateRates() {
    return this.exchangeRatesService.updateRates();
  }

  /**
   * Fill in a range of past days.
   *
   * The scheduled refresh only ever asked for *today*, so a tenant that started using the product
   * on Monday had no rate for any document dated before Monday — and a back-dated invoice in a
   * foreign currency simply could not be recorded.
   */
  @Post('backfill')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.EXCHANGE_RATES_REFRESH)
  @Throttle({ default: { limit: 2, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rellena las tasas de un rango de fechas pasadas.' })
  backfill(@Body() dto: BackfillRatesDto) {
    return this.exchangeRatesService.backfill(dto);
  }

  /**
   * Record a rate by hand.
   *
   * Necessary, not a convenience: several authorities in the region publish the rate a taxpayer
   * must use through channels no API covers, and a rate that cannot be entered is a document that
   * cannot be booked.
   */
  @Post()
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registra o corrige la tasa de un par para una fecha.' })
  record(@Body() dto: RecordRateDto, @CurrentUser() user: AuthenticatedUser) {
    // The tenant's OWN rate: only this tenant's documents convert with it.
    return this.exchangeRatesService.record(dto, user.id, user.organizationId);
  }

  @Post('import')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registra muchas tasas a la vez; todo o nada.' })
  importRates(@Body() dto: ImportRatesDto, @CurrentUser() user: AuthenticatedUser) {
    return this.exchangeRatesService.importRates(dto, user.id, user.organizationId);
  }

  @Get('history')
  @HasPermission(PERMISSIONS.CURRENCIES_VIEW)
  @ApiOperation({ summary: 'Las tasas de la empresa y las compartidas, más recientes primero.' })
  history(@Query() query: RateHistoryQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.exchangeRatesService.history(user.organizationId, query);
  }

  @Delete(':id')
  @HasPermission(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Elimina una tasa registrada por la empresa.' })
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.exchangeRatesService.remove(id, user.organizationId, user.id);
  }

  /**
   * Who publishes each market's official rate, and whether it arrives on its own (FINB-03): what a
   * company reads to know where its official rates come from and whether it has to enter them.
   */
  @Get('official-sources')
  @HasPermission(PERMISSIONS.CURRENCIES_VIEW)
  @ApiOperation({ summary: 'La fuente de la tasa oficial de cada mercado y si llega sola.' })
  officialSources() {
    return this.officialRates.sources();
  }

  @Get()
  @HasPermission(PERMISSIONS.CURRENCIES_VIEW)
  @ApiOperation({ summary: 'Tasa aplicable a un par en una fecha, con su origen.' })
  lookup(@Query() query: RateLookupDto) {
    return this.exchangeRatesService.explain(
      query.from,
      query.to,
      query.date,
      query.rateType,
    );
  }
}
