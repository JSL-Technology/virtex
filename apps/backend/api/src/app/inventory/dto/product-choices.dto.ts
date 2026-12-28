import { IsIn } from 'class-validator';
import { PRODUCT_PURPOSES, type ProductPurpose } from '@virtex/shared/types';

import { ChoicesQueryDto } from '../../common/dto/choices-query.dto';

export class ProductChoicesQueryDto extends ChoicesQueryDto {
  /** What the product is for; which ones serve is the server's answer. */
  @IsIn(PRODUCT_PURPOSES, { message: 'validation.constraints.is_in' })
  purpose: ProductPurpose;
}
