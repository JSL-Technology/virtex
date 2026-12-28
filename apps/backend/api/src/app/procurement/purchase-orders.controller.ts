import { BranchScoped } from '../organizations/contracts/branch-scope.interceptor';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { Idempotent } from '../shared/idempotency/idempotent.decorator';
import { PurchaseOrdersService } from './purchase-orders.service';
import {
  CreatePurchaseOrderDto,
  PurchaseOrderQueryDto,
  PurchaseTaxRatesQueryDto,
  ReceivePurchaseOrderDto,
  RejectDto,
  UpdatePurchaseOrderDto,
} from './dto/purchase-order.dto';
import { OrderFromRequisitionDto } from './dto/order-from-requisition.dto';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * Purchase orders.
 *
 * There was no controller and no table: the purchasing screen listed four orders invented in the
 * browser. See {@link PurchaseOrdersService} for why none of these routes posts to the ledger.
 *
 * Approval is its own permission. Raising an order and authorising the spend are the two halves of
 * the control, and a role that can do both is not a control.
 */
@ApiTags('Procurement')
@ApiBearerAuth()
@InModule('compras')
@Controller('procurement/orders')
// Every `:id` here is one of these documents: acting on it needs access to its branch.
@BranchScoped(PurchaseOrder)
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  /** What the order's screen receives: the order, and why this person cannot approve it if they cannot. */
  private async forViewer(order: Promise<PurchaseOrder>, user: AuthenticatedUser) {
    return this.orders.forApproval(await order, user.id);
  }

  @Get()
  @HasPermission(PERMISSIONS.PROCUREMENT_VIEW)
  @ApiOperation({ summary: 'Lista las órdenes de compra del inquilino.' })
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: PurchaseOrderQueryDto) {
    return this.orders.findAll(user.organizationId, query, user.id);
  }

  /** The tax rates the lines of a purchase of that day, from that supplier, may carry. */
  @Get('tax-rates')
  @HasPermission(PERMISSIONS.PROCUREMENT_VIEW)
  taxRates(@CurrentUser() user: AuthenticatedUser, @Query() query: PurchaseTaxRatesQueryDto) {
    return this.orders.taxRates(user.organizationId, query);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.PROCUREMENT_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.orders.findOne(id, user.organizationId, user.id), user);
  }

  @Post()
  @Idempotent()
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  @ApiOperation({ summary: 'Crea una orden de compra en borrador.' })
  create(@Body() dto: CreatePurchaseOrderDto, @CurrentUser() user: AuthenticatedUser) {
    return this.orders.create(dto, user.organizationId, user.id);
  }

  @Post('from-requisition/:requisitionId')
  @Idempotent()
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  @ApiOperation({ summary: 'Convierte una requisición aprobada en una orden a un proveedor.' })
  fromRequisition(
    @Param('requisitionId', UuidParamPipe) requisitionId: string,
    @Body() body: OrderFromRequisitionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.orders.createFromRequisition(
      requisitionId,
      body.supplierId,
      user.organizationId,
      user.id,
    );
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdatePurchaseOrderDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.forViewer(this.orders.update(id, dto, user.organizationId, user.id), user);
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  submit(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.orders.submit(id, user.organizationId, user.id), user);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_APPROVE)
  approve(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.orders.approve(id, user.organizationId, user.id), user);
  }

  /** Send it back to its author with the reason (QA A-11). */
  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_APPROVE)
  reject(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RejectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.forViewer(this.orders.reject(id, user.organizationId, user.id, dto.reason), user);
  }

  /**
   * Take a request for approval back to draft. Whoever prepares orders withdraws their own request:
   * it asked for the approver's permission, whose own answer — to refuse it, with a reason — is
   * another route, and no screen ever offered it to anybody (auditoría V-31).
   */
  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  reopen(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.orders.reopen(id, user.organizationId), user);
  }

  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  @ApiOperation({ summary: 'Marca la orden como enviada al proveedor.' })
  send(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.orders.send(id, user.organizationId), user);
  }

  // Idempotent like `POST /procurement/receipts`: a retried delivery is answered once.
  @Post(':id/receive')
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  @ApiOperation({ summary: 'Registra lo recibido contra la orden, línea por línea.' })
  receive(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReceivePurchaseOrderDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.orders.receive(id, dto, user.organizationId, user.id);
  }

  @Get(':id/receipts')
  @HasPermission(PERMISSIONS.PROCUREMENT_VIEW)
  @ApiOperation({ summary: 'Las recepciones registradas contra la orden, con su asiento.' })
  receipts(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.orders.receipts(id, user.organizationId);
  }

  /** Close the outstanding balance of a partly delivered order (CMP-15). */
  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_APPROVE)
  close(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RejectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.forViewer(this.orders.close(id, user.organizationId, dto.reason), user);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_APPROVE)
  cancel(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RejectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.orders.cancel(id, user.organizationId, dto.reason);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.orders.remove(id, user.organizationId);
  }
}
