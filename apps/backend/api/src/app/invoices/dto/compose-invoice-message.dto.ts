import { IsIn } from 'class-validator';
import { MESSAGE_TONES, MessageTone } from '@virtex/shared/types';


export class ComposeInvoiceMessageDto {
  @IsIn(MESSAGE_TONES, { message: 'validation.constraints.is_in' })
  tone: MessageTone;
}
