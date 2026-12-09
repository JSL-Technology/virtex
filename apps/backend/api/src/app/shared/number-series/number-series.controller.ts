import { Body, Controller, Get, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../permissions';
import { InModule } from '../product-scope/product-scope';
import { NumberSeriesService } from './number-series.service';

export class UpdateNumberSeriesDto {
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'validation.constraints.max_length|{"max":20}' })
  prefix?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60, { message: 'validation.constraints.max_length|{"max":60}' })
  pattern?: string;

  @IsOptional()
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  nextNumber?: number;
}

/** Every numbering series of the company, editable in Settings (ARQ-04). */
@InModule('plataforma')
@Controller('number-series')
export class NumberSeriesController {
  constructor(private readonly series: NumberSeriesService) {}

  @Get()
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.series.list(user.organizationId);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateNumberSeriesDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.series.update(user.organizationId, id, dto);
  }
}
