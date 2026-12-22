import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { LedgerDiagnosticsService } from './ledger-diagnostics.service';

@ApiTags('Accounting')
@ApiBearerAuth()
@InModule('contabilidad')
@Controller('accounting/ledger-diagnostics')
export class LedgerDiagnosticsController {
  constructor(private readonly diagnostics: LedgerDiagnosticsService) {}

  @Get()
  @HasPermission(PERMISSIONS.ACCOUNTING_VIEW)
  @ApiOperation({ summary: 'Lo que hay que corregir en los libros y ninguna operación rechaza ya, con dónde corregirlo.' })
  run(@CurrentUser() user: AuthenticatedUser) {
    return this.diagnostics.run(user.organizationId);
  }
}
