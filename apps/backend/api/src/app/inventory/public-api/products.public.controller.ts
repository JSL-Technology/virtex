import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { PublicApi } from '../../common/public-api/public-api.decorators';
import { ApiProblems } from '../../common/public-api/problem-details';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';
import { standardSalesTaxRate } from '../../taxes/contracts/document-tax-rates.contract';
import { InventoryService } from '../inventory.service';
import { ListPublicProductsQuery, PublicProduct, PublicProductPage, toPublicProduct } from './public-product.dto';

@PublicApi('Products')
@InModule('inventario')
@Controller('public/products')
export class ProductsPublicController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly dataSource: DataSource,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  @ApiOperation({ summary: 'List products and services', description: 'Newest first.' })
  @ApiOkResponse({ type: PublicProductPage })
  @ApiProblems()
  async listProducts(@Query() query: ListPublicProductsQuery, @CurrentUser() user: AuthenticatedUser): Promise<PublicProductPage> {
    const { items, nextCursor } = await this.inventory.page(user.organizationId, query);
    const standardRate = await standardSalesTaxRate(this.dataSource.manager, user.organizationId);
    return { data: items.map((product) => toPublicProduct(product, standardRate)), nextCursor };
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  @ApiOperation({ summary: 'Get a product or service' })
  @ApiOkResponse({ type: PublicProduct })
  @ApiProblems(404)
  async getProduct(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser): Promise<PublicProduct> {
    const product = await this.inventory.findOne(id, user.organizationId);
    return toPublicProduct(product, await standardSalesTaxRate(this.dataSource.manager, user.organizationId));
  }
}
