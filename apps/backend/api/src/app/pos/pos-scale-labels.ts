import { EntityManager } from 'typeorm';
import { scaleLabelLayoutProblem, type ScaleLabelLayout } from '@virtex/shared/types';
import { BadRequestError } from '../i18n/localized.exception';
import { PosScaleLabelFormat } from './entities/pos-scale-label-format.entity';
import type { ScaleLabelFormatDto } from './dto/scale-label-format.dto';

/** One prefix's layout as the till reads it: the shared contract's shape, with one prefix. */
export type ScaleLabelFormat = ScaleLabelLayout & { prefix: string };

function toLayout(row: Pick<PosScaleLabelFormat, 'prefix' | 'pluDigits' | 'value' | 'decimals' | 'weightUnit' | 'valueCheckDigit'>): ScaleLabelFormat {
  return {
    prefix: row.prefix,
    prefixes: [row.prefix],
    pluDigits: row.pluDigits,
    value: row.value,
    decimals: row.decimals,
    weightUnit: row.weightUnit ?? '',
    valueCheckDigit: row.valueCheckDigit,
  };
}

/** The company's scale label layouts, by prefix (doc 15, V6). Empty: no scale labels are read. */
export async function scaleLabelFormatsOf(manager: EntityManager, organizationId: string): Promise<ScaleLabelFormat[]> {
  const rows = await manager.find(PosScaleLabelFormat, { where: { organizationId }, order: { prefix: 'ASC' } });
  return rows.map(toLayout);
}

/**
 * Replaces the company's layouts with `formats`, in one transaction. Each is checked with the
 * shared contract's rule — the one the till reads labels with — before anything is written; a
 * prefix given twice is refused rather than one silently winning.
 */
export async function replaceScaleLabelFormats(
  manager: EntityManager,
  organizationId: string,
  formats: ScaleLabelFormatDto[],
  actorId: string | null,
): Promise<ScaleLabelFormat[]> {
  const seen = new Set<string>();
  const rows = formats.map((format) => {
    if (seen.has(format.prefix)) throw new BadRequestError('pos.scale_label.repeated_prefix', { prefix: format.prefix });
    seen.add(format.prefix);
    const row = {
      organizationId,
      prefix: format.prefix,
      pluDigits: format.pluDigits,
      value: format.value,
      decimals: format.decimals,
      weightUnit: format.value === 'WEIGHT' ? (format.weightUnit ?? '').toUpperCase() || null : null,
      valueCheckDigit: !!format.valueCheckDigit,
      updatedBy: actorId,
    };
    const problem = scaleLabelLayoutProblem(toLayout(row));
    if (problem) throw new BadRequestError(`pos.scale_label.${problem}`, { prefix: format.prefix });
    return row;
  });
  return manager.transaction(async (tx) => {
    await tx.delete(PosScaleLabelFormat, { organizationId });
    if (rows.length) await tx.insert(PosScaleLabelFormat, rows);
    return scaleLabelFormatsOf(tx, organizationId);
  });
}
