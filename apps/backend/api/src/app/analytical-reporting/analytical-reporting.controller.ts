
import { Controller, Post, Body, HttpCode, HttpStatus, Query } from '@nestjs/common';
import { AnalyticalReportingService } from './analytical-reporting.service';
import { AnalyticalQueryDto, PaginationOptionsDto } from './dto/analytical-query.dto';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { RequiresPlatformPermission } from '../security/decorators/platform-permission.decorator';
import { PLATFORM_PERMISSIONS } from '../security/platform-permissions';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * El cubo analítico.
 *
 * ## Dos clases de ruta viven aquí
 *
 * `query` lee los datos de UN inquilino: un permiso de inquilino es el guard correcto.
 *
 * `rebuild-facts` recalcula los hechos de la empresa que llama desde su libro
 * (`AnalyticalReportingService.rebuildFacts`). La base los mantiene al día en la misma transacción
 * que cambia el libro, y la comprobación horaria repara por sí sola la deriva que encuentre: un
 * recálculo a mano es trabajo de soporte. Por eso pide un permiso de PLATAFORMA (que el `'*'` de un
 * rol de inquilino no satisface), su permiso de inquilino y un step-up de un solo uso.
 *
 * Hasta `AnalyticsRebuildFactsPermission1790203200000` había dos rutas que hacían lo mismo,
 * `refresh-view` y `synchronize-view`, «por compatibilidad con quien ya las llama». No las llamaba
 * nadie, y el step-up de la segunda no protegía nada: la misma operación se alcanzaba por la
 * primera sin él. Esta ruta pide los controles de las dos.
 *
 * Cada ruta de plataforma sigue declarando también su permiso de inquilino: el `PermissionsGuard`
 * global deniega toda ruta que no declare ninguno, así que sin él quedarían inalcanzables en lugar
 * de protegidas, y `route-authorisation.spec.ts` fallaría.
 */
@InModule('reportes')
@Controller('analytical-reporting')
export class AnalyticalReportingController {
  constructor(private readonly reportingService: AnalyticalReportingService) {}

  @Post('query')
  @HasPermission(PERMISSIONS.ANALYTICS_QUERY)
  @HttpCode(HttpStatus.OK)
  query(
    @Body() queryDto: AnalyticalQueryDto,
    @Query() paginationDto: PaginationOptionsDto,
    @CurrentUser() user: AuthenticatedUser
  ) {

    return this.reportingService.query(user.organizationId, queryDto, paginationDto);
  }

  /**
   * Recalcula los hechos analíticos de la empresa que llama. Un fallo llega al manejador central de
   * errores con su causa intacta, como cualquier otro: no es un error del llamante.
   */
  @Post('rebuild-facts')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.ANALYTICS_REBUILD_FACTS)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.ANALYTICS_REBUILD_FACTS)
  @RequireStepUp(StepUpScope.REBUILD_ANALYTICAL_FACTS)
  async rebuildFacts() {
    return this.reportingService.rebuildFacts();
  }
}
