import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { DocumentTemplateType } from '../entities/document-node.entity';

/**
 * The text fields of the multipart upload. `UploadInterceptor` takes the file part out and hands
 * the other fields over as the text they were sent as, before validation.
 */
export class UploadDocumentFieldsDto {
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @IsOptional()
  @IsEnum(DocumentTemplateType)
  templateType?: DocumentTemplateType;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}
