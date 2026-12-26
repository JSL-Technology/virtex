import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { CursorQueryDto } from '../../common/public-api/cursor-page';

/** A page of what suppliers sent. */
export class ListReceivedDocumentsDto extends CursorQueryDto {
  /** Only what is still a purchase to enter. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  pending?: boolean;
}
