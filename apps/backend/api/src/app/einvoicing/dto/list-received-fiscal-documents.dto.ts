import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CursorQueryDto } from '../../common/public-api/cursor-page';

/** A page of what the company received as a receptor, of one kind or of every kind. */
export class ListReceivedFiscalDocumentsDto extends CursorQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(24, { message: 'validation.constraints.max_length|{"max":24}' })
  kind?: string;
}
