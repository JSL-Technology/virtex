

import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Query,
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { AccountChoicesService } from './account-choices.service';
import { ChartOfAccountsService } from './chart-of-accounts.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { AccountChoicesQueryDto } from './dto/account-choices.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity/user.entity';
import { BatchDeactivateAccountsDto } from './dto/batch-operations.dto';
import { MergeAccountsDto, MergePreviewQueryDto } from './dto/merge-accounts.dto';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('contabilidad')
@Controller('chart-of-accounts')
export class ChartOfAccountsController {
  constructor(
    private readonly chartOfAccountsService: ChartOfAccountsService,
    private readonly choices: AccountChoicesService,
  ) {}

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_CREATE)
  @Post()
  create(
    @Body() createAccountDto: CreateAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chartOfAccountsService.create(
      createAccountDto,
      user.organizationId,
    );
  }

  /** El plan contable. */
  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_VIEW)
  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.chartOfAccountsService.findAllForOrg(user.organizationId);
  }

  /** The accounts a field offers, for what the account is wanted for. */
  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_VIEW)
  @Get('choices')
  chooseFrom(@Query() asked: AccountChoicesQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.choices.page(user.organizationId, asked);
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_VIEW)
  @Get('tree/roots')
  findTreeRoots(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit: number,
  ) {
    return this.chartOfAccountsService.findTreeRoots(user.organizationId, {
      page,
      limit,
    });
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_VIEW)
  @Get('tree/children/:parentId')
  findTreeChildren(
    @Param('parentId', UuidParamPipe) parentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chartOfAccountsService.findChildrenOf(
      parentId,
      user.organizationId,
    );
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_VIEW)
  @Get(':id')
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.chartOfAccountsService.findOne(id, user.organizationId);
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_EDIT)
  @Patch(':id')
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateAccountDto: UpdateAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {

    return this.chartOfAccountsService.update(
      id,
      updateAccountDto,
      user.organizationId,
      user.id,
    );
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_EDIT)
  @Patch(':id/deactivate')
  @HttpCode(HttpStatus.OK)
  deactivate(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chartOfAccountsService.deactivate(id, user.organizationId);
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_EDIT)
  @Patch(':id/block')
  @HttpCode(HttpStatus.OK)
  block(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.chartOfAccountsService.blockForPosting(
      id,
      user.organizationId,
      user.id,
    );
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_EDIT)
  @Patch(':id/unblock')
  @HttpCode(HttpStatus.OK)
  unblock(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.chartOfAccountsService.unblockForPosting(
      id,
      user.organizationId,
      user.id,
    );
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_EDIT)
  @Post('batch/deactivate')
  @HttpCode(HttpStatus.OK)
  batchDeactivate(
    @Body() dto: BatchDeactivateAccountsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chartOfAccountsService.batchDeactivate(
      dto.accountIds,
      user.organizationId,
    );
  }

  /**
   * What merging one account into another would move, and every reason it would be refused —
   * asked before the merge is queued, so the person confirming it reads real figures.
   */
  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_MERGE)
  @Get('merge/preview')
  previewMerge(@Query() query: MergePreviewQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.chartOfAccountsService.previewMerge(
      query.sourceAccountId,
      query.destinationAccountId,
      user.organizationId,
    );
  }

  @HasPermission(PERMISSIONS.CHART_OF_ACCOUNTS_MERGE)
  @Post('merge')
  @HttpCode(HttpStatus.OK)
  mergeAccounts(@Body() mergeDto: MergeAccountsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.chartOfAccountsService.merge(
      mergeDto,
      user.organizationId,
      user.id,
    );
  }
}
