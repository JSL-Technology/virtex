import { IsString, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsCheckoutSessionId } from '../../common/validators/is-checkout-session-id.validator';

/** Confirms a signup after returning from the payment page. */
export class RegisterConfirmDto {
  @ApiProperty({ example: 'cs_test_...', description: 'The checkout session the payment provider sent the browser back with' })
  @IsString({ message: 'validation.register_confirm.session_not_valid' })
  @IsNotEmpty({ message: 'validation.register_confirm.session_required' })
  @IsCheckoutSessionId('validation.register_confirm.session_not_valid')
  sessionId: string;
}
