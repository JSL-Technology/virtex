import { Body, Controller, Delete, Get, Header, HttpCode, Ip, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireStepUp, StepUpScope } from '../../auth/contracts/step-up.contract';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';
import { WebhookDeliveriesService, WebhookDeliveryDetail, WebhookDeliveryView } from './webhook-deliveries.service';
import { IssuedWebhookSecret, WebhookEndpointView, WebhookEndpointsService } from './webhook-endpoints.service';
import { ListWebhookDeliveriesQuery, RotateWebhookSecretDto, SaveWebhookEndpointDto } from './webhooks.dto';

@ApiTags('Integrations')
@ApiBearerAuth()
@InModule('configuracion')
@Controller('integrations/webhooks')
export class WebhooksController {
  constructor(
    private readonly endpoints: WebhookEndpointsService,
    private readonly deliveries: WebhookDeliveriesService,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'The company’s webhook endpoints, without their secrets.' })
  list(@CurrentUser() user: AuthenticatedUser): Promise<WebhookEndpointView[]> {
    return this.endpoints.list(user.organizationId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequireStepUp(StepUpScope.MANAGE_INTEGRATIONS)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Add an endpoint. The answer is the only time its secret is shown.' })
  create(@Body() dto: SaveWebhookEndpointDto, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string): Promise<IssuedWebhookSecret> {
    return this.endpoints.create(dto, user, ip);
  }

  /** With a step-up: changing the address is sending the company's data somewhere else. */
  @Put(':id')
  @RequireStepUp(StepUpScope.MANAGE_INTEGRATIONS)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Change what an endpoint is told of, or where it is.' })
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: SaveWebhookEndpointDto,
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
  ): Promise<WebhookEndpointView> {
    return this.endpoints.update(id, dto, user, ip);
  }

  @Post(':id/rotate-secret')
  @Header('Cache-Control', 'no-store')
  @RequireStepUp(StepUpScope.MANAGE_INTEGRATIONS)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Replace the secret. Messages carry the signature of both for the hours asked.' })
  rotateSecret(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RotateWebhookSecretDto,
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
  ): Promise<IssuedWebhookSecret> {
    return this.endpoints.rotateSecret(id, dto.overlapHours, user, ip);
  }

  /** Without a step-up, like removing it: whoever sees data go where it should not has to stop it at once. */
  @Post(':id/pause')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Send nothing for now. What happens meanwhile is kept.' })
  pause(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string): Promise<WebhookEndpointView> {
    return this.endpoints.pause(id, user, ip);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Send again, starting with what was kept.' })
  resume(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string): Promise<WebhookEndpointView> {
    return this.endpoints.resume(id, user, ip);
  }

  @Delete(':id')
  @HttpCode(204)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Remove an endpoint, its log and what it was waiting for.' })
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string): Promise<void> {
    return this.endpoints.remove(id, user, ip);
  }

  @Post(':id/test')
  @HttpCode(202)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Send a message that means nothing, to see that it arrives.' })
  test(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser): Promise<{ deliveryId: string }> {
    return this.endpoints.sendTest(id, user.organizationId);
  }

  @Get(':id/deliveries')
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'What was sent to an endpoint and how it went, newest first.' })
  log(
    @Param('id', UuidParamPipe) id: string,
    @Query() query: ListWebhookDeliveriesQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ data: WebhookDeliveryView[]; nextCursor: string | null }> {
    return this.deliveries.list(id, query, user.organizationId);
  }

  @Post(':id/deliveries/resend-failed')
  @HttpCode(202)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Send again everything that was given up on.' })
  resendFailed(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser): Promise<{ queued: number }> {
    return this.deliveries.resendFailed(id, user.organizationId);
  }

  @Get(':id/deliveries/:deliveryId')
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'One message: what it said, and every attempt.' })
  delivery(
    @Param('id', UuidParamPipe) id: string,
    @Param('deliveryId', UuidParamPipe) deliveryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WebhookDeliveryDetail> {
    return this.deliveries.detail(id, deliveryId, user);
  }

  @Post(':id/deliveries/:deliveryId/resend')
  @HttpCode(202)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Send a message again, with its same identifier.' })
  resend(
    @Param('id', UuidParamPipe) id: string,
    @Param('deliveryId', UuidParamPipe) deliveryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.deliveries.resend(id, deliveryId, user.organizationId);
  }
}
