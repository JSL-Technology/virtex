import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../../shared/permissions';
import { PaymentMethodsService } from './payment-methods.service';
import { CreatePaymentMethodDto, UpdatePaymentMethodDto } from '../dto/payment-method.dto';
import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { InModule } from '../../shared/product-scope/product-scope';

/**
 * The company's payment methods: read by every form that records how a document is paid, edited
 * from Treasury › Payment methods where the market lets the company shape them.
 *
 * Reading is `treasury:view`, like the bank catalogue beside it; writing is the grant that manages
 * the bank catalogue and accounts, because it is the same kind of master data.
 */
@ApiTags('Treasury — Payment methods')
@ApiBearerAuth()
@InModule('finanzas')
@Controller('treasury/payment-methods')
export class PaymentMethodsController {
  constructor(private readonly methods: PaymentMethodsService) {}

  @Get()
  @AuthenticatedOnly(
    'The payment-form catalogue the invoice, receipt and bill forms offer. It holds no balance ' +
      'or account data; a seller creating an invoice met a 403 reading it (QA R3-M04).',
  )
  @ApiOperation({ summary: 'Formas de pago de la empresa (incluye las retiradas salvo activeOnly=true).' })
  findAll(@CurrentUser() user: AuthenticatedUser, @Query('activeOnly') activeOnly?: string) {
    return this.methods.findAll(user.organizationId, activeOnly !== 'true');
  }

  // step-up-exempt: adds a label to the payment-form catalogue, mapped to a DGII code. It moves no
  // money and names no account or credential; what a payment debits is chosen on the payment.
  @Post()
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  create(@Body() dto: CreatePaymentMethodDto, @CurrentUser() user: AuthenticatedUser) {
    return this.methods.create(dto, user.organizationId);
  }

  /** Rename, re-map, reorder, retire or reinstate. Never delete: documents keep the code. */
  // step-up-exempt: edits that same catalogue label; no money, account or credential changes.
  @Patch(':id')
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdatePaymentMethodDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.methods.update(id, dto, user.organizationId);
  }
}
