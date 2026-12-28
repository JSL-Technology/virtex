import { IsIn } from 'class-validator';
import { PARTY_PURPOSES, type PartyPurpose } from '@virtex/shared/types';

import { ChoicesQueryDto } from './choices-query.dto';

export class PartyChoicesQueryDto extends ChoicesQueryDto {
  /** What the customer or the supplier is for; which ones serve is the server's answer. */
  @IsIn(PARTY_PURPOSES, { message: 'validation.constraints.is_in' })
  purpose: PartyPurpose;
}
