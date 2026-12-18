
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
 * `refresh-view` y `synchronize-view` actuaban sobre `analytical_report_data`, una sola vista
 * materializada para toda la instalación, y por eso piden un permiso de PLATAFORMA (que el `'*'`
 * de un rol de inquilino no satisface) y, la reconstrucción, un step-up de un solo uso.
 *
 * Desde AUDIT-003 el cubo es `analytical_ledger_facts`, una tabla con RLS que la base mantiene al
 * día en la misma transacción que cambia el libro. Las dos rutas recalculan ahora solo los datos
 * de la empresa que llama, sin DDL (`AnalyticalReportingService.rebuildFacts`). Los controles se
 * conservan tal cual: recalcular sigue siendo una operación de mantenimiento, no de usuario, y
 * aflojar un control de acceso no forma parte de este cambio. Se mantienen las dos rutas por
 * compatibilidad con quien ya las llama.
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
   * Recalcula los datos analíticos de la empresa que llama. Se ESPERA la promesa: un fallo llega
   * al llamante como un 400 con su causa.
   */
  @Post('refresh-view')
  @HasPermission(PERMISSIONS.ANALYTICS_MANAGE_VIEWS)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.ANALYTICS_REFRESH_VIEW)
  @HttpCode(HttpStatus.OK)
  async refreshView() {
    return this.reportingService.rebuildFacts();
  }

  /**
   * Antes destruía y recreaba la vista con las columnas de dimensión de toda la instalación. Las
   * dimensiones son ahora claves de un `jsonb`, así que no hay forma que sincronizar: recalcula
   * los datos de la empresa que llama, como `refresh-view`.
   */
  @Post('synchronize-view')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.SYSTEM_MANAGE_VIEWS)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.ANALYTICS_REBUILD_VIEW)
  @RequireStepUp(StepUpScope.REBUILD_ANALYTICAL_VIEW)
  async synchronizeView() {
    return this.reportingService.rebuildFacts();
  }
}
