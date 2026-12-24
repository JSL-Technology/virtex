import { InjectionToken } from '@angular/core';
import { Consent, ConsequenceId } from '@virtex/shared/types';

/**
 * @internal Says the person was asked. For the surfaces that ask, and nobody else:
 * `verify:consequences` keeps the list of the files that may call it.
 */
export function consentGiven<A extends ConsequenceId>(action: A, reason?: string): Consent<A> {
  return { action, reason: reason?.trim() } as Consent<A>;
}

/**
 * Provided by what opens to ask: a dialog, or a panel a button of the page revealed. A button that
 * gives consent has to be inside one, so it can never be the button that was pressed first.
 */
export const CONSENT_WINDOW = new InjectionToken<true>('CONSENT_WINDOW');
