import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ProcurementService } from './procurement.service';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { CreatePurchaseRequisitionDto } from './dto/create-purchase-requisition.dto';
import { PurchaseRequisition } from './entities/purchase-requisition.entity';
import { UpdatePurchaseRequisitionDto } from './dto/update-purchase-requisition.dto';
import { RejectDto } from './dto/purchase-order.dto';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('compras')
@Controller('procurement/requisitions')
export class ProcurementController {
  constructor(private readonly procurementService: ProcurementService) {}

  /** What the requisition's screen receives: the document, and why this person cannot approve it if they cannot. */
  private async forViewer(requisition: Promise<PurchaseRequisition>, user: AuthenticatedUser) {
    return this.procurementService.forApproval(await requisition, user.id);
  }

  @Get()
  @HasPermission(PERMISSIONS.PROCUREMENT_VIEW)
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.procurementService.findAll(user.organizationId, { page, pageSize });
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.PROCUREMENT_VIEW)
  findOne(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.forViewer(this.procurementService.findOne(id, user.organizationId), user);
  }

  @Post()
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  create(
    @Body() dto: CreatePurchaseRequisitionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.procurementService.create(dto, user.organizationId, user.id);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdatePurchaseRequisitionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.forViewer(this.procurementService.update(id, dto, user.organizationId), user);
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  submit(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.procurementService.submit(id, user.organizationId), user);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_APPROVE)
  approve(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.procurementService.approve(id, user.organizationId, user.id), user);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_APPROVE)
  reject(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RejectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.forViewer(this.procurementService.reject(id, user.organizationId, user.id, dto.reason), user);
  }

  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  reopen(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.forViewer(this.procurementService.reopen(id, user.organizationId), user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.PROCUREMENT_MANAGE)
  remove(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.procurementService.remove(id, user.organizationId);
  }
}
