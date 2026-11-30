import { CreateDatasheetBookDto, CreateDatasheetVersionDto, UpdateDatasheetBookDto } from '../dto/datasheet-book.dto';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';

import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards
} from '@nestjs/common';
import { DatasheetsService } from '../services/datasheets.service';
import { DatasheetVariablesService } from '../services/datasheet-variables.service';
import { DatasheetImportService } from '../services/datasheet-import.service';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { User } from '../../users/entities/user.entity/user.entity';
import { AuthenticatedUser } from '../../security/principal';
import { ImportDatasetDto, ResolveVariablesDto } from '../dto/datasheet-variables.dto';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';

@InModule('reportes')
@Controller('datasheets')
export class DatasheetsController {
  constructor(
    private readonly datasheetsService: DatasheetsService,
    private readonly variablesService: DatasheetVariablesService,
    private readonly importService: DatasheetImportService
  ) {}

  /** Only the datasets this caller may actually read. */
  @Get('import/modules')
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  getImportModules(@CurrentUser() user: AuthenticatedUser) {
    return this.importService.getAvailableModules(user);
  }

  /**
   * Pull a page of one dataset.
   *
   * The permission is checked per dataset inside the service — a single route-level permission
   * cannot express "products need `products:view` and invoices need `invoices:view`".
   */
  @Post('import/data')
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  importData(@Body() dto: ImportDatasetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.importService.importData(dto.module, dto.set, dto.columns, user, {
      page: dto.page,
      pageSize: dto.pageSize,
    });
  }

  @Get('variables')
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  getVariables() {
    return this.variablesService.getRegistry();
  }

  /**
   * Resolve variables for a sheet.
   *
   * Each variable carries its own permission and the service enforces it, which is why this route
   * has none of its own: the answer differs per variable, and a route-level gate would either be
   * too coarse to protect EBITDA or too strict to let anyone read the company's name.
   */
  @Post('resolve-variables')
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  resolveVariables(@Body() dto: ResolveVariablesDto, @CurrentUser() user: AuthenticatedUser) {
    return this.variablesService.resolveBatch(dto.variables, user);
  }

  @Post()
  @HasPermission(PERMISSIONS.DATASHEETS_MANAGE)
  create(@Body() data: CreateDatasheetBookDto, @CurrentUser() user: AuthenticatedUser) {
    return this.datasheetsService.create(data, user);
  }

  @Get()
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.datasheetsService.findAll(user);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.datasheetsService.findOne(id, user);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.DATASHEETS_MANAGE)
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() data: UpdateDatasheetBookDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.datasheetsService.update(id, data, user);
  }

  @Delete(':id')
  @HasPermission(PERMISSIONS.DATASHEETS_MANAGE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.datasheetsService.remove(id, user);
  }

  @Post(':id/versions')
  @HasPermission(PERMISSIONS.DATASHEETS_MANAGE)
  createVersion(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: CreateDatasheetVersionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.datasheetsService.createVersion(id, dto.comment ?? '', user);
  }

  @Get(':id/versions')
  @HasPermission(PERMISSIONS.DATASHEETS_VIEW)
  getVersions(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.datasheetsService.getVersions(id, user);
  }
}
