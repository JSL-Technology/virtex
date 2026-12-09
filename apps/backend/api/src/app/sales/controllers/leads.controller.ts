
import { Controller, Post, Body, Get, Param } from '@nestjs/common';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { User } from '../../users/entities/user.entity/user.entity';
import { LeadsService } from '../services/leads.service';
import { CreateLeadDto } from '../dto/create-lead.dto';
import { AuthenticatedUser } from '../../security/principal';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../../shared/permissions';
import { Idempotent } from '../../shared/idempotency/idempotent.decorator';
import { InModule } from '../../shared/product-scope/product-scope';

@InModule('ventas')
@Controller('sales/leads')
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  @Post()
  @HasPermission(PERMISSIONS.CRM_MANAGE)
  create(@Body() createDto: CreateLeadDto, @CurrentUser() user: AuthenticatedUser) {
    return this.leadsService.create(createDto, user.organizationId, user.id);
  }

  @Get()
  @HasPermission(PERMISSIONS.CRM_VIEW)
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.leadsService.findAll(user.organizationId);
  }
  
  @Post(':id/convert')
  @Idempotent()
  @HasPermission(PERMISSIONS.CRM_MANAGE)
  convertLead(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.leadsService.convertLeadToOpportunity(id, user.organizationId);
  }
}