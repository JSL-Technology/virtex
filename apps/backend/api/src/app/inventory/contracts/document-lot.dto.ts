import { Type } from 'class-transformer';
import { IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import type { DocumentLot } from './stock-lots.contract';
import { IsIsoDate } from '../../common/validators/formats';
import { IsQuantity } from '../../common/validators/quantity';

export { MAX_LOTS_PER_LINE } from './stock-lots.contract';

/*
 * Kept apart from `stock-lots.contract.ts` on purpose: that file is imported by services, which
 * must not load validation decorators (and the metadata they need) just to convert lot quantities.
 */
/** The request body form of `DocumentLot`, for any DTO whose lines carry lots. */
export class DocumentLotDto implements DocumentLot {
  @ValidateIf((lot: DocumentLotDto) => !lot.code)
  @IsUUID()
  lotId?: string | null;

  @ValidateIf((lot: DocumentLotDto) => !lot.lotId)
  @IsString()
  @MaxLength(80)
  code?: string | null;

  @Type(() => Number)
  @IsQuantity()
  quantity: number;

  @IsOptional()
  @IsIsoDate()
  expiryDate?: string | null;

  @IsOptional()
  @IsIsoDate()
  manufacturedOn?: string | null;
}
