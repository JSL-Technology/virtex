import { IsObject, IsOptional as IsOptionalField } from 'class-validator';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import {
  DATA_TRANSFER_FORMATS,
  DATA_TRANSFER_MODES,
  DataTransferFormat,
  DataTransferKind,
  DataTransferKindValue,
  DataTransferMode,
} from '@virtex/shared/types';
import { JsonFormField } from '../../common/transformers/json-form-field.transformer';

const DATASET_ID = /^[a-z][a-z0-9_-]{1,63}$/;

export class ExportRequestDto {
  @IsString()
  @Matches(DATASET_ID)
  dataset: string;

  @IsIn(DATA_TRANSFER_FORMATS)
  format: DataTransferFormat;
}

export class ImportQueryDto {
  @IsString()
  @Matches(DATASET_ID)
  dataset: string;

  /** `validate` runs every check and writes nothing. */
  @IsOptional()
  @IsIn(DATA_TRANSFER_MODES)
  mode?: DataTransferMode;
}

export class RunsQueryDto {
  @IsOptional()
  @IsIn(Object.values(DataTransferKind))
  kind?: DataTransferKindValue;
}

export class TemplateParamsDto {
  @IsString()
  @MaxLength(64)
  @Matches(DATASET_ID)
  dataset: string;
}

/**
 * The form fields beside an imported file. The confirmed mapping travels as JSON text in a
 * multipart field and is parsed by its declaration here, so it arrives as an object.
 */
export class ImportFormDto {
  @IsOptionalField()
  @JsonFormField()
  @IsObject()
  mapping?: Record<string, unknown>;
}
