import { IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { RECEIVED_ANSWER_VERDICTS, type ReceivedAnswerVerdict } from '../../contracts/fiscal-records/received-document-answer.contract';

/**
 * The company's answer to a document it received. The document is the one the route names, so its
 * issuer, number, date and total are read from it: they used to be typed here again, and a figure
 * that did not match the document was refused by the authority (QA-16).
 */
export class ReceivedAnswerDto {
  @IsIn(RECEIVED_ANSWER_VERDICTS, { message: 'validation.received_answer.verdict_not_known' })
  verdict!: ReceivedAnswerVerdict;

  /** Why it is rejected. Required on a rejection; the service refuses one without it. */
  @ValidateIf((dto: ReceivedAnswerDto) => dto.verdict === 'REJECTED')
  @IsString()
  @MaxLength(250, { message: 'validation.constraints.max_length|{"max":250}' })
  @IsOptional()
  reason?: string;
}
