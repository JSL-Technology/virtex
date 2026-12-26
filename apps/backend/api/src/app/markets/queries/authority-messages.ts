import { readAuthorityMessage } from '../kit/authority-messages';
import { knownMarket } from '../registry';

/**
 * A message of a tax authority, as a screen shows it (see `AuthorityMessagePattern`): what the
 * authority wrote, kept as it wrote it, and — where the market's catalogue recognises it — the key
 * that says it in the reader's language.
 */
export interface AuthorityMessageView {
  /** As the authority wrote it: the evidence of what it said, never replaced. */
  text: string;
  /** The authority's own code for the message, where its answer carried one. */
  code: string | null;
  /** BCP 47 tag of the language the authority wrote it in; null where the market does not say. */
  language: string | null;
  /** The catalogue key that says it in the reader's language; null where the catalogue does not know it. */
  messageKey: string | null;
  /** What the key interpolates, read from the message (an RNC, an e-NCF). */
  params: Record<string, string>;
}

/** A message cited inside a sentence of this application's: a key and what it interpolates. */
export interface CitedAuthorityMessage {
  messageKey: string;
  params: Record<string, string>;
}

/**
 * The key that quotes an authority's message the catalogue does not recognise: its words, as it
 * wrote them, said to be untranslated where the reader reads another language.
 */
export const AUTHORITY_SAID_VERBATIM = 'einvoicing.authority_said_verbatim';

/**
 * The messages of a market's authority as a screen shows them: each as it was written, with its
 * code where the answer carried one, and the catalogue key of the market that recognises it.
 *
 * Read when the messages are shown, not when they were received: a message the catalogue learns to
 * recognise is shown in the reader's words on every document that carried it, old ones included.
 */
export function authorityMessagesOf(
  countryCode: string | null | undefined,
  messages: readonly unknown[] | null | undefined,
  codes?: Readonly<Record<string, unknown>> | null,
): AuthorityMessageView[] {
  const known = knownMarket(countryCode)?.einvoicing.authorityMessages ?? null;
  const language = known?.language ?? null;
  return (Array.isArray(messages) ? messages : [])
    .filter((text): text is string => typeof text === 'string' && text.trim() !== '')
    .map((text) => {
      const code = codeOf(codes, text);
      for (const entry of known?.catalogue ?? []) {
        const params = readAuthorityMessage(entry.pattern, text);
        if (params) return { text, code, language, messageKey: entry.messageKey, params };
      }
      return { text, code, language, messageKey: null, params: {} };
    });
}

/**
 * The messages of a market's authority, cited in a sentence of this application's — «the DGII
 * refused the credentials: {{detail}}» — so the reader reads each in their own language: a message
 * the catalogue recognises by its key, any other quoted as the authority wrote it. Worded by the
 * server's `I18nService` and the clients' `wordCitedParams` alike.
 */
export function citedAuthorityMessages(
  countryCode: string | null | undefined,
  messages: readonly unknown[] | null | undefined,
): CitedAuthorityMessage[] {
  return authorityMessagesOf(countryCode, messages).map((view) =>
    view.messageKey
      ? { messageKey: view.messageKey, params: view.params }
      : { messageKey: AUTHORITY_SAID_VERBATIM, params: { text: view.text } },
  );
}

/** The code an answer carried beside a message, as text; null where it carried none. */
function codeOf(codes: Readonly<Record<string, unknown>> | null | undefined, text: string): string | null {
  if (!codes || typeof codes !== 'object' || !Object.prototype.hasOwnProperty.call(codes, text)) return null;
  const code = codes[text];
  return typeof code === 'string' || typeof code === 'number' ? String(code) : null;
}
