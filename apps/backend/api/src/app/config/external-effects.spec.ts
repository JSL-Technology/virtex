import { externalEffectAllowed, ExternalEffect, ExternalEffectDisabledError, assertExternalEffectAllowed } from './external-effects';
import { environmentWith, type Variables } from './testing/environment';
import { useEnvironment } from './testing/use-environment';

describe('external effects switch (FAC-EINV-02 / FE-CI-03)', () => {
  const inProcess = useEnvironment();
  const allowed = () => externalEffectAllowed(ExternalEffect.FiscalAuthority);

  it('is off by default in development and test, so CI never reaches a tax authority by accident', () => {
    for (const nodeEnv of ['test', 'development']) {
      inProcess({ NODE_ENV: nodeEnv });
      expect(allowed()).toBe(false);
    }
  });

  it('is on by default in any real deployment, including an unset or misspelled NODE_ENV', () => {
    for (const nodeEnv of ['production', 'staging', 'prod', undefined]) {
      inProcess({ NODE_ENV: nodeEnv });
      expect(allowed()).toBe(true);
    }
  });

  it('can be opted into deliberately, by kind', () => {
    for (const written of ['fiscal_authority', 'all', 'reference_data, fiscal_authority']) {
      inProcess({ EXTERNAL_EFFECTS: written });
      expect(allowed()).toBe(true);
    }
    inProcess({ EXTERNAL_EFFECTS: 'reference_data' });
    expect(allowed()).toBe(false);
  });

  it('refuses an unknown kind instead of ignoring it', () => {
    inProcess({ EXTERNAL_EFFECTS: 'fiscal_authorty' });
    expect(allowed).toThrow(/unknown kinds: fiscal_authorty/);
  });

  it('throws a typed error that callers record as "not transmitted"', () => {
    expect(() => assertExternalEffectAllowed(ExternalEffect.FiscalAuthority)).toThrow(ExternalEffectDisabledError);
  });

  it('boot validation: a real deployment cannot disable it, and typos fail at startup', () => {
    const starting = (variables: Variables) => () => environmentWith(variables).get('EXTERNAL_EFFECTS');
    expect(starting({ NODE_ENV: 'production', EXTERNAL_EFFECTS: 'none' })).toThrow(/cannot be "none"/);
    expect(starting({ NODE_ENV: 'production', EXTERNAL_EFFECTS: 'NONE' })).toThrow(/cannot be "none"/);
    expect(starting({ EXTERNAL_EFFECTS: 'fiscal_authorty' })).toThrow(/unknown kinds/);
    expect(starting({ EXTERNAL_EFFECTS: 'none' })()).toEqual(new Set());
  });
});
