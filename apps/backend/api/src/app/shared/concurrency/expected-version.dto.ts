import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * The version of a document its reader was shown, sent back with a decision on it.
 *
 * Extend (or copy the property into) the body of any endpoint that decides on a versioned
 * document, then hand the value to `assertExpectedVersion` inside the decision's transaction.
 * Optional, so that existing clients keep working; every screen that shows the document sends it.
 */
export class ExpectedVersionDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  expectedVersion?: number;
}
