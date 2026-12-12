import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { InModule } from '../shared/product-scope/product-scope';
import { ReceivedBillsService } from './received-bills.service';

/**
 * The suppliers' electronic documents the company's receptor accepted, as purchases to enter: each
 * with the bill already entered from it, or a suggested bill read from the signed document.
 */
@ApiTags('Accounts Payable')
@ApiBearerAuth()
@InModule('compras')
@Controller('accounts-payable/received-documents')
export class ReceivedBillsController {
  constructor(private readonly received: ReceivedBillsService) {}

  @Get()
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_VIEW)
  @ApiOperation({
    summary:
      'Suppliers’ electronic documents received, with the bill entered from each.',
  })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.received.list(user.organizationId);
  }

  @Post(':id/suggestion')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_CREATE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Read a received electronic document into a suggested bill. Keeps the XML; records no bill.',
  })
  suggest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
  ) {
    return this.received.suggest(user.organizationId, user.id, id);
  }
}
