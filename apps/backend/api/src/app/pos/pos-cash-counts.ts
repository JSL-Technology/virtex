import { EntityManager } from 'typeorm';
import { tallyCashCount } from '@virtex/shared/money';
import { CashCountLine, cashDenominationsOf } from '@virtex/shared/types';
import { BadRequestError } from '../i18n/localized.exception';
import { roundAmount } from '../common/money';
import { PosCashCountStage, PosShiftCashCount } from './entities/pos-shift-cash-count.entity';

/** What the counted total may differ from the one stated with it: none, past rounding to the cent. */
const CENT = 0.005;

/** The drawer counts kept with a shift, by stage, each largest note first. */
export interface PosShiftCashCounts {
  opening: CashCountLine[];
  closing: CashCountLine[];
}

/**
 * A drawer count, checked (doc 15, V5): every line a note or coin of the company's currency, each
 * once, whole quantities, and the lines adding up exactly to the amount stated with them. Required
 * when the company says so and its currency has a list; otherwise optional. Returns the lines to
 * keep (none when there is no breakdown).
 */
export function checkCashCount(
  currencyCode: string,
  stated: number,
  lines: readonly CashCountLine[] | undefined,
  required: boolean,
): CashCountLine[] {
  const offered = cashDenominationsOf(currencyCode).length > 0;
  if (!lines || lines.length === 0) {
    if (required && offered) throw new BadRequestError('pos.cash_count.required');
    return [];
  }
  const tally = tallyCashCount(currencyCode, lines);
  if ('problem' in tally) {
    throw new BadRequestError(`pos.cash_count.${tally.problem.reason}`, { value: tally.problem.value });
  }
  if (Math.abs(tally.total - roundAmount(stated)) > CENT) {
    throw new BadRequestError('pos.cash_count.total_mismatch', { counted: tally.total, stated: roundAmount(stated) });
  }
  return tally.lines;
}

/** Keep a stage's count with its shift, in the caller's transaction. */
export async function keepCashCount(
  manager: EntityManager,
  organizationId: string,
  shiftId: string,
  stage: PosCashCountStage,
  lines: readonly CashCountLine[],
  countedBy: string,
): Promise<void> {
  if (!lines.length) return;
  await manager.insert(
    PosShiftCashCount,
    lines.map((line) => ({
      organizationId,
      shiftId,
      stage,
      form: line.form,
      denomination: line.value,
      quantity: line.quantity,
      countedBy,
    })),
  );
}

/** A shift's counts, for its report. */
export async function cashCountsOf(manager: EntityManager, organizationId: string, shiftId: string): Promise<PosShiftCashCounts> {
  const rows = await manager.find(PosShiftCashCount, {
    where: { organizationId, shiftId },
    order: { stage: 'ASC', form: 'DESC', denomination: 'DESC' },
  });
  const pick = (stage: PosCashCountStage) =>
    rows.filter((row) => row.stage === stage).map((row) => ({ value: Number(row.denomination), form: row.form, quantity: row.quantity }));
  return { opening: pick(PosCashCountStage.OPENING), closing: pick(PosCashCountStage.CLOSING) };
}
