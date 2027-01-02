import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { PaymentTermDto, SetActiveDto, UpdatePaymentTermDto } from './dto/payment-term.dto';
import { PaymentTermsService } from './payment-terms.service';

/**
 * The payment-terms master (ARQ-11). `finanzas` is part of every product's foundation, so every
 * company that sells or buys reaches it.
 */
@ApiTags('Payment terms')
@InModule('finanzas')
@Controller('payment-terms')
export class PaymentTermsController {
  constructor(private readonly terms: PaymentTermsService) {}

  @Get('options')
  @AuthenticatedOnly(
    'Los formularios de factura, cotización, factura de proveedor, cliente y proveedor ofrecen un ' +
      'término de pago y muestran el calendario que da: quien puede redactar cualquiera de ellos necesita ' +
      'la lista de términos activos. Solo devuelve nombres y plazos, ningún importe ni dato de un tercero.',
  )
  @ApiOperation({ summary: 'Términos activos, para los selectores de los documentos.' })
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.terms.options(user.organizationId);
  }

  @Get()
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_VIEW)
  findAll(@CurrentUser() user: AuthenticatedUser, @Query('includeInactive') includeInactive?: string) {
    return this.terms.findAll(user.organizationId, { includeInactive: includeInactive === 'true' });
  }

  @Get('migration-exceptions')
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_VIEW)
  @ApiOperation({ summary: 'Términos en texto libre que la normalización no pudo interpretar, para revisar.' })
  exceptions(@CurrentUser() user: AuthenticatedUser) {
    return this.terms.openExceptions(user.organizationId);
  }

  @Post('migration-exceptions/:id/resolve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_MANAGE)
  resolveException(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.terms.resolveException(id, user.organizationId);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.terms.findOne(id, user.organizationId);
  }

  @Post()
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_MANAGE)
  create(@Body() dto: PaymentTermDto, @CurrentUser() user: AuthenticatedUser) {
    return this.terms.create(dto, user.organizationId);
  }

  @Put(':id')
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_MANAGE)
  update(@Param('id', UuidParamPipe) id: string, @Body() dto: UpdatePaymentTermDto, @CurrentUser() user: AuthenticatedUser) {
    return this.terms.update(id, dto, user.organizationId);
  }

  @Patch(':id/active')
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_MANAGE)
  setActive(@Param('id', UuidParamPipe) id: string, @Body() dto: SetActiveDto, @CurrentUser() user: AuthenticatedUser) {
    return this.terms.setActive(id, dto.active, user.organizationId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.PAYMENT_TERMS_MANAGE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.terms.remove(id, user.organizationId);
  }
}
