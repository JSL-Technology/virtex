import { applyDecorators } from '@nestjs/common';
import { IsString, Matches } from 'class-validator';

/** The level of a price index as it is published, in decimal text: what its column holds, 20 digits and 10 decimals. */
export const PRICE_LEVEL = /^(?:0|[1-9]\d{0,19})(?:\.\d{1,10})?$/;

/** The same for a request. As text, because a JSON number does not carry every digit of a long index. */
export const IsPriceLevel = () =>
  applyDecorators(
    IsString({ message: 'validation.price_indices.value_format' }),
    Matches(PRICE_LEVEL, { message: 'validation.price_indices.value_format' }),
  );
