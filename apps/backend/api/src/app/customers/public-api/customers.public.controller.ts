import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { PublicApi, PublicIdempotent } from '../../common/public-api/public-api.decorators';
import { ApiProblems } from '../../common/public-api/problem-details';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';
import { CustomersService } from '../customers.service';
import { CreateCustomerDto } from '../dto/create-customer.dto';
import {
  CreatePublicCustomer,
  ListPublicCustomersQuery,
  PublicCustomer,
  PublicCustomerPage,
  UpdatePublicCustomer,
  fromPublicCustomer,
  toPublicCustomer,
} from './public-customer.dto';

/** A program assigns no price list: that is a discount, and the public API has no permission for one. */
const NO_PRICE_LIST = { mayAssignPriceList: false };

@PublicApi('Customers')
@InModule('ventas')
@Controller('public/customers')
export class CustomersPublicController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @HasPermission(PERMISSIONS.CUSTOMERS_VIEW)
  @ApiOperation({ summary: 'List customers', description: 'Newest first.' })
  @ApiOkResponse({ type: PublicCustomerPage })
  @ApiProblems()
  async listCustomers(@Query() query: ListPublicCustomersQuery, @CurrentUser() user: AuthenticatedUser): Promise<PublicCustomerPage> {
    const { items, nextCursor } = await this.customers.page(user.organizationId, query);
    return { data: items.map(toPublicCustomer), nextCursor };
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.CUSTOMERS_VIEW)
  @ApiOperation({ summary: 'Get a customer' })
  @ApiOkResponse({ type: PublicCustomer })
  @ApiProblems(404)
  async getCustomer(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser): Promise<PublicCustomer> {
    return toPublicCustomer(await this.customers.findOne(id, user.organizationId));
  }

  @Post()
  @PublicIdempotent()
  @HasPermission(PERMISSIONS.CUSTOMERS_CREATE)
  @ApiOperation({ summary: 'Create a customer' })
  @ApiCreatedResponse({ type: PublicCustomer })
  @ApiProblems(409, 422)
  async createCustomer(@Body() body: CreatePublicCustomer, @CurrentUser() user: AuthenticatedUser): Promise<PublicCustomer> {
    return toPublicCustomer(await this.customers.create(fromPublicCustomer(body) as CreateCustomerDto, user.organizationId, NO_PRICE_LIST));
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.CUSTOMERS_EDIT)
  @ApiOperation({ summary: 'Update a customer', description: 'Only the fields sent change.' })
  @ApiOkResponse({ type: PublicCustomer })
  @ApiProblems(404, 409, 422)
  async updateCustomer(
    @Param('id', UuidParamPipe) id: string,
    @Body() body: UpdatePublicCustomer,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PublicCustomer> {
    return toPublicCustomer(await this.customers.update(id, fromPublicCustomer(body), user.organizationId, NO_PRICE_LIST));
  }
}
