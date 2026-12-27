/**
 * Whether this process may reach the outside world for a given kind of effect.
 *
 * ## Why one switch
 *
 * A request to a tax authority cannot be taken back. `npm run verify:invoicing` — which CI runs on
 * every push — requested a DGII authentication seed and posted a signed one to `ecf.dgii.gov.do`,
 * and the e-CF retry and verdict-polling crons run every few minutes in any process that boots,
 * development included (audit 2026-11-07, FAC-EINV-02 / FE-CI-03). Nothing in the transport layer
 * asked whether this process was meant to do that.
 *
 * Every outbound call with a real-world consequence now asks here first, by kind:
 *
 *   fiscal_authority   DGII e-CF, the other regimes' authorities, Mexico's PAC
 *   reference_data     a central bank's or regulator's published reference data: the official
 *                      exchange rates each market's feed reads (FINB-03). Read-only, but it is
 *                      still this process reaching a third party, and a development process or a
 *                      CI run that reads them would book whatever the publisher said today.
 *
 * ## The rule
 *
 * `EXTERNAL_EFFECTS` decides: `all`, `none`, or a comma-separated list of kinds.
 * Unset, it is `all` in a real deployment and `none` in development and test — so a laptop or
 * a CI runner must opt IN to talking to a tax authority, and production never has to remember to.
 * A production process cannot be configured with `none`: its declaration refuses it at boot,
 * because a production that silently stops transmitting fiscal documents is worse than one that
 * fails to start.
 */
import { ExternalEffect } from './external-effect-kinds';
import { processEnvironment } from './environment';

export { ExternalEffect };

export function externalEffectAllowed(effect: ExternalEffect): boolean {
  return processEnvironment().get('EXTERNAL_EFFECTS').has(effect);
}

/**
 * Thrown — never swallowed into a fake success — when a call is refused by the switch.
 *
 * Callers that persist a transmission state record it as "not transmitted", exactly as they do for
 * a missing endpoint, so nothing downstream mistakes a refused call for an authority's answer.
 */
export class ExternalEffectDisabledError extends Error {
  readonly code = 'EXTERNAL_EFFECT_DISABLED';

  constructor(readonly effect: ExternalEffect) {
    super(
      `Outbound ${effect} calls are disabled in this process (EXTERNAL_EFFECTS). ` +
        'Nothing was sent; set EXTERNAL_EFFECTS to allow it deliberately.',
    );
    this.name = 'ExternalEffectDisabledError';
  }
}

/** Throw unless `effect` is allowed. */
export function assertExternalEffectAllowed(effect: ExternalEffect): void {
  if (!externalEffectAllowed(effect)) throw new ExternalEffectDisabledError(effect);
}
