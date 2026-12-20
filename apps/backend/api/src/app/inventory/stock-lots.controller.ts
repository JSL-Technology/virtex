import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { StockLotsService } from './stock-lots.service';
import { AvailableStockLotsQueryDto, CorrectStockLotDto, StockLotStatusChangeDto, StockLotsQueryDto } from './dto/stock-lot.dto';

/**
 * Lots and serial numbers (V4): what is held of each, what is about to expire, where each one went,
 * and holding, releasing or recalling one. Registered before the catalogue controller, whose
 * `GET inventory/:id` would otherwise take «lots» for a product id.
 */
@ApiTags('Inventory')
@InModule('inventario')
@Controller('inventory/lots')
export class StockLotsController {
  constructor(private readonly lots: StockLotsService) {}

  @Get()
  @HasPermission(PERMISSIONS.INVENTORY_VIEW_STOCK)
  @ApiOperation({ summary: 'Lotes y números de serie con su existencia, por vencimiento.' })
  list(@Query() query: StockLotsQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.findAll(user.organizationId, query);
  }

  // Declared before `:id`, which would otherwise take «available» for an id.
  @Get('available')
  @HasPermission(PERMISSIONS.INVENTORY_VIEW_STOCK)
  @ApiOperation({ summary: 'Los lotes de un artículo que un documento puede tomar de un almacén, en orden FEFO.' })
  available(@Query() query: AvailableStockLotsQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.available(user.organizationId, query.productId, query.warehouseId, query.sellableOnly ?? false, query.branchId);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.INVENTORY_VIEW_STOCK)
  @ApiOperation({ summary: 'Un lote: existencias, trazabilidad hacia atrás y hacia adelante, e historial.' })
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.trace(id, user.organizationId);
  }

  @Post(':id/quarantine')
  @HasPermission(PERMISSIONS.INVENTORY_MANAGE_LOTS)
  @ApiOperation({ summary: 'Retener un lote: no se vende, transfiere ni consume hasta liberarlo.' })
  quarantine(@Param('id', UuidParamPipe) id: string, @Body() dto: StockLotStatusChangeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.quarantine(id, user.organizationId, dto, user.id);
  }

  @Post(':id/release')
  @HasPermission(PERMISSIONS.INVENTORY_MANAGE_LOTS)
  @ApiOperation({ summary: 'Liberar un lote retenido.' })
  release(@Param('id', UuidParamPipe) id: string, @Body() dto: StockLotStatusChangeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.release(id, user.organizationId, dto, user.id);
  }

  @Post(':id/recall')
  @HasPermission(PERMISSIONS.INVENTORY_MANAGE_LOTS)
  @ApiOperation({ summary: 'Retirar un lote del mercado: definitivo, y devuelve a quién llegó.' })
  recall(@Param('id', UuidParamPipe) id: string, @Body() dto: StockLotStatusChangeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.recall(id, user.organizationId, dto, user.id);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.INVENTORY_MANAGE_LOTS)
  @ApiOperation({ summary: 'Corregir las fechas de un lote, con su motivo.' })
  correct(@Param('id', UuidParamPipe) id: string, @Body() dto: CorrectStockLotDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lots.correct(id, user.organizationId, dto, user.id);
  }
}
