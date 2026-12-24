import { TranslateService } from '@ngx-translate/core';
import { translateOrLiteral } from './translate-or-literal';

/**
 * A message of a tax authority as the API serves it (`authorityMessagesOf` on the server): what the
 * authority wrote, kept as it wrote it, its code where its answer carried one, the language it wrote
 * it in, and — where the market's catalogue recognises it — the key that says it in the reader's.
 */
export interface AuthorityMessageView {
  text: string;
  code: string | null;
  /** BCP 47 tag of the language the authority wrote it in; null where the market does not say. */
  language: string | null;
  messageKey: string | null;
  params: Record<string, string>;
}

/**
 * How a screen shows an authority's message to this reader.
 *
 * - In the reader's own language (or one the market does not name): the authority's words, as they
 *   are — nothing to translate, and nothing to add.
 * - In another language, recognised by the catalogue: the translation first, then the authority's
 *   words beside it, because they are the evidence of the verdict and what its support line quotes.
 * - In another language, not recognised: the authority's words, said to be untranslated. A guessed
 *   translation of a fiscal verdict is worse than the original; no machine translation is applied.
 *
 * `lang` and `originalLang` mark which language each text is in, so a screen reader reads Spanish
 * as Spanish inside an English page (WCAG 2.1, 3.1.2 «Language of Parts»).
 */
export interface WordedAuthorityMessage {
  /** What the reader reads first. */
  text: string;
  /** The language `text` is in. */
  lang: string | null;
  /** The authority's own words where `text` is a translation of them; null where `text` is them. */
  original: string | null;
  /** The language the authority wrote in. */
  originalLang: string | null;
  /** True where `text` is the authority's words in a language the reader did not choose, with no translation. */
  untranslated: boolean;
  /** The authority's code, shown beside the words, never instead of them. */
  code: string | null;
}

/** The primary subtag of a language tag, lower-cased: `es-DO` → `es`. */
function primaryLanguage(tag: string): string {
  return tag.split(/[-_]/)[0].toLowerCase();
}

/** Whether a message written in `language` needs no translation for a reader of `reader`. */
export function readsWithoutTranslation(language: string | null | undefined, reader: string): boolean {
  return !language || primaryLanguage(language) === primaryLanguage(reader);
}

/** One authority message, as this reader is shown it (see {@link WordedAuthorityMessage}). */
export function wordAuthorityMessage(translate: TranslateService, view: AuthorityMessageView, reader: string): WordedAuthorityMessage {
  const code = view.code ?? null;
  if (readsWithoutTranslation(view.language, reader)) {
    return { text: view.text, lang: view.language, original: null, originalLang: null, untranslated: false, code };
  }
  if (view.messageKey) {
    const translated: string = translate.instant(view.messageKey, view.params ?? {});
    // A catalogue that does not hold the key answers with the key: the words are then shown as they are.
    if (translated && translated !== view.messageKey) {
      return { text: translated, lang: reader, original: view.text, originalLang: view.language, untranslated: false, code };
    }
  }
  return { text: view.text, lang: view.language, original: null, originalLang: null, untranslated: true, code };
}

/**
 * The authority's messages a response carries, as views: the ones the server worded, or — from a
 * server that does not word them yet — its bare messages, each shown as it is (a catalogue key among
 * them translated, as screens did before).
 */
export function authorityViewsOf(
  translate: TranslateService,
  views: readonly AuthorityMessageView[] | null | undefined,
  messages: readonly string[] | null | undefined,
): AuthorityMessageView[] {
  if (Array.isArray(views)) return [...views];
  return (messages ?? [])
    .filter((message) => typeof message === 'string' && message.trim() !== '')
    .map((message) => ({ text: translateOrLiteral(translate, message), code: null, language: null, messageKey: null, params: {} }));
}

/** A language's name in the reader's language: `es` → «Spanish» for an English reader. */
export function languageName(language: string | null | undefined, reader: string): string {
  if (!language) return '';
  try {
    const names = new Intl.DisplayNames([reader], { type: 'language' });
    return names.of(language) ?? language;
  } catch {
    return language;
  }
}
