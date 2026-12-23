import { NOTICE_OF_STATE, TaxpayerAnswer } from '@virtex/shared/types';

/** What there is to say of a buyer's number as it is given: a key and what it is worded with. */
export interface BuyerState {
  tone: 'ok' | 'warning' | 'danger';
  key: string;
  params: Record<string, unknown>;
  /** The name the number is registered to; null for a person's, which is not shown, and with no server to ask. */
  registeredName: string | null;
}

const INVALID: BuyerState = { tone: 'danger', key: 'pos.buyer_state.invalid', params: {}, registeredName: null };

/** As the registry answered; null when no registry did. */
export function answeredState(answer: TaxpayerAnswer): BuyerState | null {
  if (answer.outcome === 'INVALID') return INVALID;
  if (answer.outcome === 'UNAVAILABLE' || !answer.source) return null;
  const params = { taxId: answer.taxId, authority: answer.source.authority, date: answer.source.publishedOn };
  const registeredName = answer.taxpayer?.legalName ?? null;
  const state = answer.taxpayer?.status ?? 'NOT_LISTED';
  return state === 'ACTIVE'
    ? { tone: 'ok', key: 'pos.buyer_state.active', params, registeredName }
    : { tone: 'warning', key: NOTICE_OF_STATE[state], params, registeredName };
}

/** The part of the registry a till keeps for when it is cut off. */
export interface KeptTaxpayers {
  authority: string;
  publishedOn: string;
  isActive(taxId: string): boolean;
}

/**
 * With nobody to ask. What is kept only knows who was active, so of anyone else it says that they are
 * not known to be: the server says the rest when the sale reaches it. Nobody is turned away for it.
 *
 * @param valid whether the number would be accepted on a document; null when nothing here can tell.
 */
export function keptState(taxId: string, kept: KeptTaxpayers | null, valid: boolean | null): BuyerState | null {
  if (valid === false) return INVALID;
  if (!kept) return null;
  const params = { authority: kept.authority, date: kept.publishedOn };
  return kept.isActive(taxId)
    ? { tone: 'ok', key: 'pos.buyer_state.active', params, registeredName: null }
    : { tone: 'warning', key: 'pos.buyer_state.unverified', params, registeredName: null };
}

/** A number without what it may have been typed with, as the server keeps it. */
export function bareTaxId(typed: string): string {
  return typed.replace(/[\s.-]/g, '').toUpperCase();
}
