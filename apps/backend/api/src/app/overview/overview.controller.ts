import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { OverviewActivity, OverviewFigure, UpcomingEvent } from '@virtex/shared/types';
import { DataSource } from 'typeorm';

import { loadViewer } from '../organizations/contracts/viewer.contract';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { AuthenticatedUser } from '../security/principal';
import { InModule } from '../shared/product-scope/product-scope';
import { ActivityQueryDto, EventsQueryDto } from './dto/overview.dto';
import { OverviewFiguresService } from './overview-figures.service';
import { RecentActivityService } from './recent-activity.service';
import { UpcomingEventsService } from './upcoming-events.service';

/**
 * The workspace's home page.
 *
 * No `@HasPermission` here on purpose: it is the page everybody lands on, and each route filters
 * its contents by what that person may read, document type by document type and within their
 * branches. A blanket permission would either lock out the home page or hand a salesperson the
 * ledger. For the same reason the page may call nothing else: whatever it shows has to be here (or
 * in the inboxes), never behind another screen's permission (audit V-21).
 */
@ApiTags('Overview')
@ApiBearerAuth()
@InModule('reportes')
@Controller('overview')
export class OverviewController {
  constructor(
    private readonly recentActivity: RecentActivityService,
    private readonly upcoming: UpcomingEventsService,
    private readonly overviewFigures: OverviewFiguresService,
    private readonly dataSource: DataSource,
  ) {}

  @Get('activity')
  @AuthenticatedOnly(
    'La página de inicio. Cada fila se filtra por el permiso y la sucursal del documento que ' +
      'describe, así que un permiso global aquí solo podría cerrar la página o abrir el mayor.',
  )
  @ApiOperation({ summary: 'Actividad reciente de la empresa, filtrada por lo que la persona puede ver.' })
  async activity(@CurrentUser() user: AuthenticatedUser, @Query() query: ActivityQueryDto): Promise<OverviewActivity[]> {
    return this.recentActivity.list(await loadViewer(this.dataSource.manager, user), query.limit ?? 10);
  }

  @Get('events')
  @AuthenticatedOnly(
    'La página de inicio. Cada vencimiento se filtra por el permiso y la sucursal del documento ' +
      'que vence: quien no puede leer ninguno recibe una lista vacía.',
  )
  @ApiOperation({ summary: 'Próximos vencimientos y cierres, tomados de los propios documentos.' })
  async events(@CurrentUser() user: AuthenticatedUser, @Query() query: EventsQueryDto): Promise<UpcomingEvent[]> {
    return this.upcoming.list(await loadViewer(this.dataSource.manager, user), query.days ?? 30, query.limit ?? 10);
  }

  @Get('figures')
  @AuthenticatedOnly(
    'La página de inicio. Cada cifra se envía solo a quien puede leer los documentos que la ' +
      'componen, dentro de sus sucursales; los indicadores de la empresa entera siguen detrás de ' +
      '`dashboard:view`.',
  )
  @ApiOperation({ summary: 'Las cifras de cabecera que esta persona puede ver.' })
  async figures(@CurrentUser() user: AuthenticatedUser): Promise<OverviewFigure[]> {
    return this.overviewFigures.list(await loadViewer(this.dataSource.manager, user));
  }
}
