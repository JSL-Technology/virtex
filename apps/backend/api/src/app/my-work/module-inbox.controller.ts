import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ModuleInbox } from '@virtex/shared/types';
import { DataSource } from 'typeorm';

import { loadViewer } from '../organizations/contracts/viewer.contract';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { ModuleInboxService } from './module-inbox.service';
import { InModule } from '../shared/product-scope/product-scope';

@ApiTags('My Work')
@InModule('reportes')
@Controller('me/inbox')
export class ModuleInboxController {
  constructor(
    private readonly inbox: ModuleInboxService,
    private readonly dataSource: DataSource,
  ) {}

  @Get()
  @AuthenticatedOnly(
    'Devuelve lo pendiente de quien pregunta, módulo a módulo. Cada cola declara los permisos que ' +
      'hacen falta para resolverla y solo se le pregunta a quien los tiene, dentro de sus ' +
      'sucursales, así que quien no puede hacer nada recibe una lista vacía. Un permiso para la ' +
      'bandeja entera solo podría cerrarla a quien sí tiene trabajo en ella.',
  )
  @ApiOperation({ summary: 'Trabajo pendiente por módulo, ordenado por lo que lleva más esperando' })
  async forMe(@CurrentUser() user: AuthenticatedUser): Promise<ModuleInbox[]> {
    return this.inbox.forViewer(await loadViewer(this.dataSource.manager, user));
  }
}
