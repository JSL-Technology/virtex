import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';

/**
 * An optional text field left blank is ABSENT, not an empty value.
 *
 * A form serialises an untouched input as `""`. On an `@IsOptional()` field that is not "not
 * given": `@IsOptional` only skips `null` and `undefined`, so `""` went on to `@IsEmailAddress()` and
 * `@Length(1, 32)` and the whole request was refused. That is how creating a customer or a
 * supplier became impossible from the UI (QA C-04): the form sent `"email": ""` and
 * `"identityDocumentTypeCode": ""`, and every save answered 400.
 *
 * The client now omits blanks too, but a contract that breaks on the most common shape a form
 * produces is a contract every future client has to rediscover. Normalising at the boundary makes
 * the rule hold for all of them. Whitespace-only counts as blank. `null` is preserved, because on
 * an update it means "clear this field".
 */
export function blankToUndefined({ value }: { value: unknown }): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}

export const BlankToUndefined = () => applyDecorators(Transform(blankToUndefined));
