import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf } from 'class-validator';
import type { DocumentLot } from './stock-lots.contract';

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
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001)
  quantity: number;

  @IsOptional()
  @IsDateString({ strict: true })
  expiryDate?: string | null;

  @IsOptional()
  @IsDateString({ strict: true })
  manufacturedOn?: string | null;
}
