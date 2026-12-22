import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { DEFAULT_TERMINAL_ID } from '@virtex/shared/types';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import {
  AuthorizeSigningDeviceDto,
  OfflineSigningKitDto,
  RequestSigningDeviceDto,
  RevokeSigningDeviceDto,
  SaveOfflinePolicyDto,
} from './dto/offline-signing.dto';
import { PosOfflinePolicyService } from './pos-offline-policy.service';
import { PosSigningDevicesService } from './pos-signing-devices.service';

/**
 * Tills that sign the company's documents without the server (R-05).
 *
 * Two audiences. The till asks to be authorised, reads where it stands and collects its kit; the
 * company's administrator decides the policy and which devices may. Whatever widens who can sign
 * for the company — turning it on, authorising a device — demands proving again who is asking;
 * taking it away does not, because the day it is needed there is no time for it.
 */
@InModule('ventas')
@Controller('pos/offline-signing')
export class PosOfflineSigningController {
  constructor(
    private readonly policies: PosOfflinePolicyService,
    private readonly devices: PosSigningDevicesService,
  ) {}

  // ── The till ─────────────────────────────────────────────────────────────────

  /** Whether this terminal may sign, and where its device's request stands. */
  @Get('terminal')
  @HasPermission(PERMISSIONS.POS_OPERATE)
  terminal(@Query('terminalId') terminalId: string, @Query('fingerprint') fingerprint: string, @CurrentUser() user: AuthenticatedUser) {
    return this.devices.state(user.organizationId, terminalId ?? DEFAULT_TERMINAL_ID, fingerprint || null);
  }

  /** Ask for this device to be authorised: a supervisor's act, at the till. */
  @Post('devices')
  @HasPermission(PERMISSIONS.POS_MANAGE_SHIFTS)
  request(@Body() dto: RequestSigningDeviceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.devices.request(user.organizationId, user.id, dto);
  }

  /** The sealed key and what the till needs beside it, for as long as the policy says. */
  @Post('kit')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.POS_OPERATE)
  kit(@Body() dto: OfflineSigningKitDto, @CurrentUser() user: AuthenticatedUser) {
    return this.devices.kit(user.organizationId, user.id, dto);
  }

  // ── The administrator ────────────────────────────────────────────────────────

  @Get('policy')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  policy(@CurrentUser() user: AuthenticatedUser) {
    return this.policies.view(user.organizationId);
  }

  @Put('policy')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequireStepUp(StepUpScope.MANAGE_FISCAL_CREDENTIALS)
  savePolicy(@Body() dto: SaveOfflinePolicyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.policies.save(user.organizationId, user.id, dto);
  }

  @Get('devices')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.devices.list(user.organizationId);
  }

  @Post('devices/:id/authorize')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequireStepUp(StepUpScope.MANAGE_FISCAL_CREDENTIALS)
  authorize(@Param('id', UuidParamPipe) id: string, @Body() dto: AuthorizeSigningDeviceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.devices.authorize(user.organizationId, user.id, id, dto.fingerprint);
  }

  @Post('devices/:id/revoke')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  revoke(@Param('id', UuidParamPipe) id: string, @Body() dto: RevokeSigningDeviceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.devices.revoke(user.organizationId, user.id, id, dto.reason);
  }

  /** Give up for lost the numbers of a device that will not come back. */
  @Post('devices/:id/retire-numbers')
  @HttpCode(200)
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  retireNumbers(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.devices.retireNumbers(user.organizationId, user.id, id);
  }
}
