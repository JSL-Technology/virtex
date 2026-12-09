import { FormatService } from '@virtex/shared/ui-i18n';

/**
 * A problem's numeric parameters in the reader's number format: «entre 0 % y 99,99 %», not
 * «99.99». The catalogue interpolates what it is given, so the numbers are formatted before.
 * Shared by the error summary (`vx-draft-shell`) and the message under a field (`vx-field-error`),
 * so the two never show the same limit two ways.
 */
export function localizeProblemParams(
  params: Record<string, unknown> | undefined,
  format: FormatService,
): Record<string, unknown> | undefined {
  if (!params) return params;
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [key, typeof value === 'number' && key !== 'line' ? format.number(value, '1.0-4') : value]),
  );
}
