
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity/user.entity';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import { clampLimit } from '../common/database/search-term';
import { hasPermission } from '@virtex/shared/util-auth';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('ventas')
@Controller('customers')
/**
 * Customers. The permissions existed in the catalogue and were declared on no route here.
 */
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  @HasPermission(PERMISSIONS.CUSTOMERS_CREATE)
  create(@Body() createCustomerDto: CreateCustomerDto, @CurrentUser() user: AuthenticatedUser) {
    return this.customersService.create(createCustomerDto, user.organizationId, {
      mayAssignPriceList: hasPermission(user.permissions ?? [], [PERMISSIONS.PRICE_LISTS_EDIT]),
    });
  }

  /**
   * The tenant's customers, narrowed by `search` and capped by `limit`.
   *
   * Both parameters are optional and omitting them is the behaviour this route has always had, so
   * the callers that want the whole list keep it. They exist for the entity pickers, which have no
   * business downloading twenty thousand rows to show ten of them.
   *
   * `limit` is clamped rather than trusted: a client asking for a million rows is asking the
   * database to do something no screen can use.
   */
  @Get()
  @HasPermission(PERMISSIONS.CUSTOMERS_VIEW)
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    return this.customersService.findAll(user.organizationId, {
      search,
      limit: clampLimit(limit),
    });
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.CUSTOMERS_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.customersService.findOne(id, user.organizationId);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.CUSTOMERS_EDIT)
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateCustomerDto: UpdateCustomerDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.customersService.update(id, updateCustomerDto, user.organizationId, {
      mayAssignPriceList: hasPermission(user.permissions ?? [], [PERMISSIONS.PRICE_LISTS_EDIT]),
    });
  }

  @Get(':id/dependents')
  @HasPermission(PERMISSIONS.CUSTOMERS_VIEW)
  dependents(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.customersService.dependents(id, user.organizationId);
  }

  @Delete(':id')
  @HasPermission(PERMISSIONS.CUSTOMERS_DELETE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.customersService.remove(id, user.organizationId);
  }
}