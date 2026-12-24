import { TranslateService } from '@ngx-translate/core';
import { isCitedMessage, isCitedMessageList, wordCitedParams } from './cited-messages';

/**
 * QA-05: the reasons a tax authority's rules refuse a document reach the client as cited messages
 * — keys and parameters — and are worded here, in the reader's language, wherever an error is shown.
 */
describe('cited messages', () => {
  const catalogue: Record<string, string> = {
    'rule.itbis': 'line {{line}} carries ITBIS',
    'rule.retention': 'type {{type}} takes no withholding.',
    'field.buyer': 'the buyer',
  };
  const translate = {
    instant: (key: string, params: Record<string, unknown> = {}) =>
      (catalogue[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name] ?? `{{${name}}}`)),
  } as unknown as TranslateService;

  it('tells a cited message from any other object or list', () => {
    expect(isCitedMessage({ messageKey: 'rule.itbis', params: { line: 1 } })).toBe(true);
    expect(isCitedMessage({ messageKey: 'rule.itbis' })).toBe(true);
    expect(isCitedMessage({ messageKey: 'rule.itbis', params: 'x' })).toBe(false);
    expect(isCitedMessage({ field: 'ITBIS1' })).toBe(false);
    expect(isCitedMessage(['rule.itbis'])).toBe(false);
    expect(isCitedMessageList([{ messageKey: 'rule.itbis' }, { messageKey: 'rule.retention' }])).toBe(true);
    expect(isCitedMessageList([])).toBe(false);
    expect(isCitedMessageList([{ messageKey: 'rule.itbis' }, 'rule.retention'])).toBe(false);
  });

  it('words a list of cited messages as one phrase, each item without its own full stop', () => {
    const params = wordCitedParams(translate, {
      type: 'E44',
      issues: [
        { messageKey: 'rule.itbis', params: { line: 1 } },
        { messageKey: 'rule.retention', params: { type: '44' } },
      ],
    });
    expect(params).toEqual({ type: 'E44', issues: 'line 1 carries ITBIS; type 44 takes no withholding' });
  });

  it('keeps a single cited message whole: it is a sentence of its own', () => {
    expect(wordCitedParams(translate, { reason: { messageKey: 'rule.retention', params: { type: '44' } } })).toEqual({
      reason: 'type 44 takes no withholding.',
    });
  });

  it('formats the cited messages’ own parameters as the reader writes them', () => {
    const localize = (inner: Record<string, unknown>) => ({ ...inner, line: `#${String(inner['line'])}` });
    expect(wordCitedParams(translate, { issues: [{ messageKey: 'rule.itbis', params: { line: 2 } }] }, localize)).toEqual({
      issues: 'line #2 carries ITBIS',
    });
  });

  it('words a list of keys, shows a key the catalogue lacks as it came, and leaves the rest alone', () => {
    expect(wordCitedParams(translate, { fields: ['field.buyer', 'RNCComprador'], count: 3, fiscalNumber: 'E310000000001' })).toEqual({
      fields: 'the buyer; RNCComprador',
      count: 3,
      fiscalNumber: 'E310000000001',
    });
  });
});
