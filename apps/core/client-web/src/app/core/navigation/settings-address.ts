/**
 * The address of a settings section: `#settings/<section>[/<action>][?<data>]`.
 *
 * Settings opens over whatever is on screen, so its address is a fragment and the screen below keeps
 * its own. One place writes it and one reads it: they were three, each with its own idea of what
 * could follow the section, and what came with a link —the code that confirms a new e-mail address—
 * was dropped on the way to the page that needed it (auditoría V-34).
 */
export interface SettingsAddress {
  /** Null: Settings itself, with no section named. */
  section: string | null;
  /** What the section does on arrival: `new`, or the group to bring into view. */
  action: string | null;
  /** What the link brought for the section. In the fragment, so it never reaches a server's log. */
  data: Readonly<Record<string, string>>;
}

const PREFIX = 'settings';

/** `billing` → `settings/billing`, for `[fragment]` and `navigate([], { fragment })`; without one, Settings itself. */
export function settingsFragment(section?: string | null, options: { action?: string | null; data?: Readonly<Record<string, string>> } = {}): string {
  const data = new URLSearchParams(options.data).toString();
  return `${PREFIX}${section ? `/${section}` : ''}${options.action ? `/${options.action}` : ''}${data ? `?${data}` : ''}`;
}

/** What a fragment asks of settings, with or without its `#`; null when it is about something else. */
export function readSettingsFragment(fragment: string | null | undefined): SettingsAddress | null {
  const [path, data = ''] = splitOnce((fragment ?? '').replace(/^#/, ''), '?');
  const [prefix, section, ...rest] = path.split('/');
  if (prefix !== PREFIX) return null;
  return { section: section || null, action: rest.filter(Boolean).join('/') || null, data: Object.fromEntries(new URLSearchParams(data)) };
}

/** The section open in this address, if settings is. */
export function openSettingsSection(url: string): string | null {
  return readSettingsFragment(splitOnce(url, '#')[1])?.section ?? null;
}

function splitOnce(text: string, separator: string): [string, string?] {
  const at = text.indexOf(separator);
  return at < 0 ? [text] : [text.slice(0, at), text.slice(at + separator.length)];
}
