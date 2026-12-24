import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** A month of a busy account; each match may have an entry of its own to reverse. */
const MAX_UNMATCHED_AT_ONCE = 2000;

/**
 * Clear a group of statement lines against a group of ledger lines.
 *
 * The two sides are arrays because the everyday cases are not one-to-one: a deposit slip covering
 * five cheques is one statement line against five ledger lines, and a transfer whose fee the bank
 * charged separately is one ledger entry against two statement lines. The service requires the two
 * sides to sum to the same figure before it writes anything.
 */
export class ConfirmMatchDto {
  @IsUUID()
  @IsNotEmpty()
  statementId: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(50, { message: 'validation.constraints.array_max_size|{"max":50}' })
  @IsUUID('4', { each: true })
  bankTransactionIds: string[];

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(50, { message: 'validation.constraints.array_max_size|{"max":50}' })
  @IsUUID('4', { each: true })
  journalEntryLineIds: string[];

  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  notes?: string;
}

/** The matches one action made, to take back that action and nothing else. */
export class UnmatchManyDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(MAX_UNMATCHED_AT_ONCE, { message: `validation.constraints.array_max_size|{"max":${MAX_UNMATCHED_AT_ONCE}}` })
  @IsUUID('4', { each: true })
  matchIds: string[];
}
