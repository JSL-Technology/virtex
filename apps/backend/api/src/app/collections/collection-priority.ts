import type { CollectionAction, CollectionReason, LikelihoodSource, MessageTone } from '@virtex/shared/types';

/** The tone a reminder for each action is written in. */
export const TONE_FOR_ACTION: Partial<Record<CollectionAction, MessageTone>> = {
  courtesy_reminder: 'cordial',
  reminder: 'formal',
  firm_reminder: 'firm',
  call: 'firm',
};

export interface CollectionFacts {
  balanceBase: number;
  daysOverdue: number;
  /** From the projection; null when there is none for this invoice. */
  pBy7: number | null;
  pBy30: number | null;
  doubtful: boolean;
  brokenPromises: number;
  /** A promise whose date has not passed yet. */
  openPromiseDate: string | null;
  /** Days since the last reminder, call or promise; null when there has been none. */
  daysSinceContact: number | null;
}

export interface CollectionRanking {
  priority: number;
  action: CollectionAction;
  /** p₃₀ actually used, and whether it came from the projection or the fallback. */
  pBy30: number;
  likelihoodSource: LikelihoodSource;
  reasons: CollectionReason[];
}

/** A contact this recent means wait: the worklist ranks it down, the reminder schedule holds off. */
export const RECENT_CONTACT_DAYS = 3;

/** p₃₀ from age alone, for when the projection has not run: the further past due, the lower. */
export function ageLikelihood(daysOverdue: number): number {
  if (daysOverdue > 90) return 0.2;
  if (daysOverdue > 60) return 0.35;
  if (daysOverdue > 30) return 0.5;
  if (daysOverdue > 0) return 0.65;
  return 0.8;
}

export function ageWeight(daysOverdue: number): number {
  return 1 + Math.min(Math.max(daysOverdue, 0), 180) / 90;
}

export function rankCollection(facts: CollectionFacts, largeBalance = Number.POSITIVE_INFINITY): CollectionRanking {
  const fromProjection = facts.pBy30 !== null && Number.isFinite(facts.pBy30);
  const p30 = clamp(fromProjection ? (facts.pBy30 as number) : ageLikelihood(facts.daysOverdue), 0, 1);
  const recentlyContacted = facts.daysSinceContact !== null && facts.daysSinceContact < RECENT_CONTACT_DAYS;

  let history = 1;
  if (facts.brokenPromises > 0) history *= 1.5 ** Math.min(facts.brokenPromises, 4);
  if (facts.openPromiseDate) history *= 0.3;
  if (recentlyContacted) history *= 0.5;

  const priority = Math.max(facts.balanceBase, 0) * (1 - p30) * ageWeight(facts.daysOverdue) * history;

  const reasons: CollectionReason[] = [];
  if (facts.balanceBase >= largeBalance) reasons.push('large_balance');
  if (p30 < 0.4) reasons.push('unlikely_soon');
  if (facts.doubtful) reasons.push('doubtful');
  if (facts.daysOverdue > 60) reasons.push('long_overdue');
  if (facts.brokenPromises > 0) reasons.push('broken_promise');
  if (facts.openPromiseDate) reasons.push('promise_in_date');
  if (recentlyContacted) reasons.push('recently_contacted');
  if (facts.daysOverdue <= 0 && facts.daysOverdue > -7) reasons.push('due_soon');

  return {
    priority: Math.round(priority * 100) / 100,
    action: suggestAction(facts, recentlyContacted),
    pBy30: Math.round(p30 * 10_000) / 10_000,
    likelihoodSource: fromProjection ? 'projection' : 'age',
    reasons,
  };
}

function suggestAction(facts: CollectionFacts, recentlyContacted: boolean): CollectionAction {
  if (facts.openPromiseDate) return 'await_promise';
  if (recentlyContacted) return 'wait';
  if (facts.brokenPromises > 0 || facts.daysOverdue > 60) return 'call';
  if (facts.daysOverdue > 30) return 'firm_reminder';
  if (facts.daysOverdue > 0) return 'reminder';
  const p7 = facts.pBy7 ?? (facts.daysOverdue > -7 ? 0.5 : 1);
  if (facts.daysOverdue > -7 && p7 < 0.5) return 'courtesy_reminder';
  return 'none';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
