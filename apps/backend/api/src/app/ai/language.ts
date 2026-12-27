import type { LanguageCode } from '@virtex/shared/types';

/** Each language the product writes, by the name a model is told to write in. */
const NAMES: Readonly<Record<LanguageCode, string>> = { es: 'Spanish', en: 'English', pt: 'Portuguese' };

/**
 * The name of a company's books language, for a model told what language to write in. Text the AI
 * writes once and keeps for everyone (a catalogue entry, an anomaly's explanation) is written in the
 * books language, which every company states (`BooksLanguageIsOneFact1790203750000`). It used to
 * answer Spanish for a company with none, whatever its country (L-9d).
 */
export function booksLanguageName(booksLanguage: LanguageCode): string {
  return NAMES[booksLanguage];
}
