import type { Remedy } from './remedy.contract';

/**
 * What a business transition would do, before it does it: the journal entry, the stock it moves,
 * the fiscal number it takes, and whatever stands in its way.
 *
 * The server computes it (`shared/transitions/transition-preview.ts` says how) and every screen
 * that issues something shows it. The client kept its own copy of these shapes; the day a remedy
 * began to name a destination instead of an address, the copy still compiled.
 */

export type PreconditionStatus = 'passed' | 'failed';

export interface Precondition {
  /** Stable machine code, so a screen can phrase it in its own words. */
  code: string;
  status: PreconditionStatus;
  /**
   * Catalogue key for the wording, with its parameters.
   *
   * It used to be `message`, already translated. That made one response carry two contracts at
   * once — `preconditions[].message` was prose while `effects[].titleKey` beside it was a key — and
   * the client had to know which was which by convention. Both are names now.
   */
  messageKey: string;
  params: Record<string, unknown>;
  /**
   * Where the user goes to fix it. A failed precondition that does not say what to do about it is
   * only a more detailed way of saying no.
   */
  remedy?: Remedy;
}

export interface LedgerEffectLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description?: string;
}

export interface LedgerEffect {
  kind: 'ledger';
  titleKey: string;
  currencyCode: string;
  lines: LedgerEffectLine[];
  totalDebit: number;
  totalCredit: number;
}

export interface StockEffect {
  kind: 'stock';
  titleKey: string;
  movements: Array<{ productName: string; quantity: number; warehouseName?: string }>;
}

export interface SequenceEffect {
  kind: 'sequence';
  titleKey: string;
  /** The number this transition would consume. Shown because it is not reversible in practice. */
  value: string;
  documentType?: string;
}

export interface NoticeEffect {
  kind: 'notice';
  titleKey: string;
  params?: Record<string, unknown>;
}

export type TransitionEffect = LedgerEffect | StockEffect | SequenceEffect | NoticeEffect;

export interface TransitionPreview {
  /** True when the transition ran to completion inside the rolled-back transaction. */
  canExecute: boolean;
  preconditions: Precondition[];
  effects: TransitionEffect[];
}
