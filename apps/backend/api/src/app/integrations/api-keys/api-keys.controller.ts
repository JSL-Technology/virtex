import { Body, Controller, Get, Header, HttpCode, Ip, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireStepUp, StepUpScope } from '../../auth/contracts/step-up.contract';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';
import { CreateApiKeyDto, RotateApiKeyDto } from './api-keys.dto';
import { ApiKeyView, ApiKeysService, IssuedApiKey } from './api-keys.service';

@ApiTags('Integrations')
@ApiBearerAuth()
@InModule('configuracion')
@Controller('integrations/api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'The company’s API keys, without their secrets.' })
  list(@CurrentUser() user: AuthenticatedUser): Promise<ApiKeyView[]> {
    return this.keys.list(user.organizationId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequireStepUp(StepUpScope.MANAGE_INTEGRATIONS)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Issue a key. The answer is the only time it is shown.' })
  create(@Body() dto: CreateApiKeyDto, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string): Promise<IssuedApiKey> {
    return this.keys.create(dto, user, ip);
  }

  @Post(':id/rotate')
  @Header('Cache-Control', 'no-store')
  @RequireStepUp(StepUpScope.MANAGE_INTEGRATIONS)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Issue a key in place of another, which keeps working for the hours asked.' })
  rotate(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RotateApiKeyDto,
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
  ): Promise<IssuedApiKey> {
    return this.keys.rotate(id, dto.overlapHours, user, ip);
  }

  /** Without a step-up: whoever finds a leaked key has to be able to stop it at once. */
  @Post(':id/revoke')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Stop a key for good.' })
  revoke(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string): Promise<ApiKeyView> {
    return this.keys.revoke(id, user, ip);
  }
}
