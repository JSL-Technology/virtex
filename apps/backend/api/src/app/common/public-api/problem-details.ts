import { applyDecorators } from '@nestjs/common';
import { ApiExtraModels, ApiProperty, ApiPropertyOptional, ApiResponse, getSchemaPath } from '@nestjs/swagger';

/** Media type of every error of the public API (RFC 9457). */
export const PROBLEM_MEDIA_TYPE = 'application/problem+json';

/** Whether a path belongs to the public API: what decides the shape of its errors, a wrong path's included. */
export function isPublicApiPath(url: string): boolean {
  return /^(?:\/[^/?#]+)*?\/v\d+\/public(?:[/?#]|$)/.test(url);
}

export class FieldProblem {
  @ApiProperty({ example: 'lines.0.quantity', description: 'The field of the request, as a path.' })
  field: string;

  @ApiProperty({ description: 'What is wrong with it, in the language asked for.' })
  detail: string;
}

/** An error of the public API. */
export class ProblemDetails {
  @ApiProperty({ example: 'urn:virtex:problem:validation-failed', description: 'The kind of problem. Stable: decide on this or on `code`, never on the text.' })
  type: string;

  @ApiProperty({ example: 'Bad Request', description: 'The HTTP status in words.' })
  title: string;

  @ApiProperty({ type: 'integer', example: 400 })
  status: number;

  @ApiProperty({ description: 'What happened, for a person, in the language of `Accept-Language` (es, en or pt).' })
  detail: string;

  @ApiProperty({ example: 'validation_failed', description: 'The kind of problem as a code. Stable.' })
  code: string;

  @ApiProperty({ description: 'The path that was called.' })
  instance: string;

  @ApiProperty({ description: 'Quote it when asking for help: it finds this request in the logs. Also in the `x-request-id` header.' })
  requestId: string;

  @ApiPropertyOptional({ type: [FieldProblem], description: 'The fields that were refused, when the body or the query was.' })
  errors?: FieldProblem[];
}

const PROBLEMS: Record<number, string> = {
  400: 'The request is malformed or a field was refused.',
  401: 'No API key, or one that does not work.',
  403: 'The key lacks the permission, or the company’s plan does not include it.',
  404: 'No such record in the company of the key.',
  409: 'The record is not in a state that allows it, or the `Idempotency-Key` was used for another request.',
  422: 'The request is well formed, but a rule of the business or of the tax authority refuses it.',
  429: 'Too many requests. Wait for the seconds in `Retry-After`.',
  503: 'Busy, or the company is being moved. Nothing was done: repeat the request, after `Retry-After` when it is there.',
};

/** Declares the problems an operation may answer with, on top of the ones all of them may. */
export function ApiProblems(...statuses: number[]) {
  const all = [...new Set([400, 401, 403, 429, 503, ...statuses])].sort();
  return applyDecorators(
    ApiExtraModels(ProblemDetails),
    ...all.map((status) =>
      ApiResponse({
        status,
        description: PROBLEMS[status],
        content: { [PROBLEM_MEDIA_TYPE]: { schema: { $ref: getSchemaPath(ProblemDetails) } } },
      }),
    ),
  );
}
