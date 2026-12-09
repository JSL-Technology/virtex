import { roundAmount, toCents } from '../common/money';
import type { ScheduledCharge } from './depreciation-schedule';

/** What a revalued asset's months move besides their depreciation (FINB-16). */
export interface RevaluationShares {
  /** Per month, in the order charged: what moves from the surplus to retained earnings (IAS 16.41). */
  transfers: number[];
  /** Per month: what its charge gives back of the decreases the result took. */
  released: number[];
  surplusAfter: number;
  deficitAfter: number;
}

/** The asset as its months are worked out from. */
export interface RevaluedPosition {
  cost: number;
  residualValue: number;
  accumulatedDepreciation: number;
  accumulatedImpairment?: number | null;
  revaluationSurplus?: number | null;
  revaluationDeficit?: number | null;
}

/**
 * Each month's share of a revalued asset's surplus and deficit: what its charge consumed of what
 * was left to depreciate before it — `charge / (carrying − residual)` —, the whole of what is left in
 * the month that ends the life.
 *
 * On a straight line that is the difference IAS 16.41 names, between the depreciation on the
 * revalued amount and the depreciation on cost — the surplus over the life that remains, a month at
 * a time —; on any method, the surplus is realized as the value it stands for is consumed, and is
 * all realized when the asset is written down to its residual value. The deficit — what the result
 * took and a later increase would reverse there first — is given back at the same pace: each month
 * on the lower value charged that much less than it would have.
 *
 * `transferSurplus` is the class's policy: as the asset is used, or not until it leaves — its
 * deficit is given back either way, being no balance of the ledger but a measure.
 */
export function revaluationShares(asset: RevaluedPosition, charges: readonly Pick<ScheduledCharge, 'amount' | 'accumulatedAfter'>[], transferSurplus: boolean): RevaluationShares {
  let surplus = roundAmount(Number(asset.revaluationSurplus ?? 0));
  let deficit = roundAmount(Number(asset.revaluationDeficit ?? 0));
  let accumulated = roundAmount(Number(asset.accumulatedDepreciation));
  const cost = roundAmount(Number(asset.cost));
  const impairment = roundAmount(Number(asset.accumulatedImpairment ?? 0));
  const residual = roundAmount(Number(asset.residualValue));
  const transfers: number[] = [];
  const released: number[] = [];
  for (const charge of charges) {
    const left = roundAmount(cost - accumulated - impairment - residual);
    // The month that takes what is left takes the rest of both, to the cent.
    const share = toCents(left) <= 0 || toCents(charge.amount) >= toCents(left) ? 1 : charge.amount / left;
    const transfer = transferSurplus && toCents(surplus) > 0 ? (share === 1 ? surplus : roundAmount(surplus * share)) : 0;
    const release = toCents(deficit) > 0 ? (share === 1 ? deficit : roundAmount(deficit * share)) : 0;
    surplus = roundAmount(surplus - transfer);
    deficit = roundAmount(deficit - release);
    accumulated = roundAmount(Number(charge.accumulatedAfter));
    transfers.push(transfer || 0);
    released.push(release || 0);
  }
  return { transfers, released, surplusAfter: surplus || 0, deficitAfter: deficit || 0 };
}
