/**
 * The till a device is until someone names it. An identifier, not a name: it keys the shifts and
 * sales already recorded under it, so it stays `main`; what people READ is
 * `pos.terminal_default_label` («Caja principal»), never «Caja main» (POS-03).
 */
export const DEFAULT_TERMINAL_ID = 'main';

/**
 * What to call a till on screen and on a ticket: the default one by a word in the reader's
 * language, not its id — «Caja main» was the id showing through (QA R3-B09).
 */
export function terminalDisplayName(id: string, translate: (key: string) => string): string {
  return id === DEFAULT_TERMINAL_ID ? translate('pos.terminal_default_name') : id;
}
