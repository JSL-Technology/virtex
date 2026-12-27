import { TENDER_METHODS, type TenderMethod } from '@virtex/shared/types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  IsOptional,
} from 'class-validator';
import { DocumentLotDto, MAX_LOTS_PER_LINE } from '../../inventory/contracts/document-lot.dto';

/** One line coming back: its position on the sale's ticket and how many. */
export class ReturnSaleLineDto {
  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(999, { message: 'validation.constraints.max|{"max":999}' })
  lineIndex: number;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'validation.constraints.min|{"min":0.000001}' })
  @Max(100_000, { message: 'validation.constraints.max|{"max":100000}' })
  quantity: number;
  /**
   * The lots or serial numbers that came back (V4), when the customer returns specific ones.
   * Omitted, the lots the sale took, net of earlier returns.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  lots?: DocumentLotDto[];
}

/**
 * A return of a till sale: which lines, how the money goes back, from which till, and why. The
 * amounts are the server's, from the sale itself; the till only says what came back.
 */
export class ReturnSaleDto {
  /** The till whose open shift pays the refund and takes the goods back. */
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  terminalId: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(200, { message: 'validation.constraints.array_max_size|{"max":200}' })
  @ValidateNested({ each: true })
  @Type(() => ReturnSaleLineDto)
  lines: ReturnSaleLineDto[];

  @IsIn(TENDER_METHODS, { message: 'validation.constraints.is_in' })
  refundMethod: TenderMethod;

  /** Kept on the return and stated on its credit note (`RazonModificacion`). */
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  reason: string;
}
