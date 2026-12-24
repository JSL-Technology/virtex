import { TranslateService } from '@ngx-translate/core';
import { AuthorityMessageView, authorityViewsOf, languageName, readsWithoutTranslation, wordAuthorityMessage } from './authority-messages';

/**
 * The DGII answers in Spanish. A reader of another language reads its message in theirs where the
 * catalogue knows it, always with the DGII's own words beside it, and never a guessed translation.
 */
describe('authority messages', () => {
  const catalogue: Record<string, string> = {
    'einvoicing.do.authority_message.certificate_not_delegated_for': "The certificate's RNC is not delegated for RNC {{rnc}}.",
    'einvoicing.transport.authority_unreachable': 'The authority could not be reached.',
  };
  const translate = {
    instant: (key: string, params: Record<string, unknown> = {}) =>
      (catalogue[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name] ?? `{{${name}}}`)),
  } as unknown as TranslateService;

  const known: AuthorityMessageView = {
    text: 'El RNC del certificado no está delegado para el RNC: 131880738',
    code: '3',
    language: 'es',
    messageKey: 'einvoicing.do.authority_message.certificate_not_delegated_for',
    params: { rnc: '131880738' },
  };
  const unknown: AuthorityMessageView = { text: 'Algo que la DGII no publicó', code: null, language: 'es', messageKey: null, params: {} };

  it('gives a reader of another language the translation first and the authority’s words beside it', () => {
    expect(wordAuthorityMessage(translate, known, 'en')).toEqual({
      text: "The certificate's RNC is not delegated for RNC 131880738.",
      lang: 'en',
      original: known.text,
      originalLang: 'es',
      untranslated: false,
      code: '3',
    });
  });

  it('gives a reader of the authority’s language its words, as they are and once', () => {
    for (const reader of ['es', 'es-DO']) {
      expect(wordAuthorityMessage(translate, known, reader)).toEqual({
        text: known.text, lang: 'es', original: null, originalLang: null, untranslated: false, code: '3',
      });
    }
  });

  it('shows a message the catalogue does not know as it was written, and says it is not translated', () => {
    expect(wordAuthorityMessage(translate, unknown, 'en')).toMatchObject({ text: unknown.text, lang: 'es', original: null, untranslated: true });
    // In Spanish there is nothing to say: the words are already the reader's.
    expect(wordAuthorityMessage(translate, unknown, 'es').untranslated).toBe(false);
  });

  it('never prints a key: one its catalogue lacks falls back to the authority’s words', () => {
    const newer = { ...known, messageKey: 'einvoicing.do.authority_message.added_later' };
    expect(wordAuthorityMessage(translate, newer, 'en')).toMatchObject({ text: known.text, untranslated: true });
  });

  it('claims nothing of a market that does not say what its authority writes in', () => {
    expect(readsWithoutTranslation(null, 'en')).toBe(true);
    expect(wordAuthorityMessage(translate, { ...unknown, language: null }, 'en')).toMatchObject({ lang: null, untranslated: false });
  });

  it('takes the views the server worded, or the bare messages of one that does not word them', () => {
    expect(authorityViewsOf(translate, [known], ['x'])).toEqual([known]);
    expect(authorityViewsOf(translate, [], ['x'])).toEqual([]);
    expect(authorityViewsOf(translate, undefined, ['Comprobante timbrado', '', 'einvoicing.transport.authority_unreachable']).map((view) => view.text)).toEqual([
      'Comprobante timbrado',
      'The authority could not be reached.',
    ]);
    expect(authorityViewsOf(translate, null, null)).toEqual([]);
  });

  it('names the authority’s language in the reader’s', () => {
    expect(languageName('es', 'en')).toBe('Spanish');
    expect(languageName('es', 'pt')).toBe('espanhol');
    expect(languageName(null, 'en')).toBe('');
    expect(languageName('not a tag', 'en')).toBe('not a tag');
  });
});
