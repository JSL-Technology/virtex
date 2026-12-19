import { TranslateService } from '@ngx-translate/core';
import { translateOrLiteral } from './translate-or-literal';

/**
 * A message cited by another: a catalogue key and its own parameters, as the API sends it.
 *
 * The server writes names, never prose (`error-key.ts`). A message that has to say why something
 * failed in several ways — the reasons a tax authority's rules refuse a document (QA-05), a return
 * the authority does not ask for and why its file could not be built anyway (QA-13) — therefore
 * cites those reasons as messages of their own, each worded by the reader's client in the reader's
 * language.
 */
export interface CitedMessage {
  messageKey: string;
  params?: Record<string, unknown>;
}

export function isCitedMessage(value: unknown): value is CitedMessage {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as { messageKey?: unknown }).messageKey === 'string' &&
    ((value as { params?: unknown }).params === undefined ||
      (typeof (value as { params?: unknown }).params === 'object' && (value as { params?: unknown }).params !== null))
  );
}

/** Whether a parameter is a list of cited messages, as opposed to any other list. */
export function isCitedMessageList(value: unknown): value is CitedMessage[] {
  return Array.isArray(value) && value.length > 0 && value.every(isCitedMessage);
}

/**
 * One cited message in the reader's words. As an item of a list it loses the full stop it may end
 * in, because the list is joined into one phrase; on its own it is a sentence, and keeps it.
 */
export function wordCitedMessage(
  translate: TranslateService,
  message: CitedMessage,
  localize: (params: Record<string, unknown>) => Record<string, unknown> = (params) => params,
  asItem = false,
): string {
  const worded: string = translate.instant(message.messageKey, localize({ ...(message.params ?? {}) }));
  return asItem ? worded.replace(/[\s.]+$/, '') : worded;
}

/**
 * A message's parameters with every cited message worded: a list of catalogue keys, one cited
 * message, or a list of them — a list read as one phrase in the reader's language, its items joined
 * by «; », so a sentence can carry it where its text puts `{{issues}}`. Anything else is left as it
 * came. `localize` formats the cited messages' own parameters (quantities, dates) as the reader
 * writes them; the caller formats the outer ones.
 */
export function wordCitedParams(
  translate: TranslateService,
  params: Record<string, unknown>,
  localize: (params: Record<string, unknown>) => Record<string, unknown> = (params) => params,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...params };
  for (const [name, value] of Object.entries(params)) {
    if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')) {
      out[name] = (value as string[]).map((item) => translateOrLiteral(translate, item)).join('; ');
    } else if (isCitedMessage(value)) {
      out[name] = wordCitedMessage(translate, value, localize);
    } else if (isCitedMessageList(value)) {
      out[name] = value.map((message) => wordCitedMessage(translate, message, localize, true)).join('; ');
    }
  }
  return out;
}
