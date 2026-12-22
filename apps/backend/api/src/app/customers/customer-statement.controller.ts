import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { StatementQueryDto } from '../shared/statements/statement-query.dto';
import { TieOutQueryDto } from '../shared/statements/tie-out-query.dto';
import { CustomerStatementService } from './customer-statement.service';
import { InModule } from '../shared/product-scope/product-scope';

/** The statement of account (audit H-17): the partner ledger, from the subledger documents. */
@ApiTags('Statements')
@ApiBearerAuth()
@InModule('ventas')
@Controller('customers')
export class CustomerStatementsController {
  constructor(private readonly statements: CustomerStatementService) {}

  /** The subledger against its control accounts, party by party: who does not tie, and by how much (C-08). */
  @Get('statements/tie-out')
  @HasPermission(PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW)
  @ApiOperation({ summary: 'Cuadre del submayor con sus cuentas de control en el mayor, por cliente y moneda.' })
  tieOut(@Query() query: TieOutQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.statements.companyTieOut(user.organizationId, query.asOf, user.id);
  }

  @Get(':id/statement')
  @HasPermission(PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW)
  @ApiOperation({ summary: 'Estado de cuenta del cliente: documentos, cobros y saldo corrido.' })
  statement(
    @Param('id', UuidParamPipe) id: string,
    @Query() query: StatementQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.statements.statement(user.organizationId, id, query, user.id);
  }
}
