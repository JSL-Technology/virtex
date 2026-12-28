import { Injectable, inject } from '@angular/core';
import { Params, Router } from '@angular/router';
import { readSettingsFragment, settingsFragment } from './settings-address';

/**
 * What a link brought with it: the code of an e-mail, the payment the provider sent the person back
 * from. For a settings section ({@link take}) or for the screen it opens ({@link takeToken}).
 *
 * It is read once and leaves the address with it, so a reload or a copied address does not repeat it.
 * Through the router, not `history.replaceState`: written behind its back, the router kept the old
 * address and the next navigation brought the code back.
 */
@Injectable({ providedIn: 'root' })
export class Arrival {
  private readonly router = inject(Router);

  /**
   * The token of an e-mail that opens a screen: accept an invitation, choose another password, unlock the
   * account. In the fragment (`#token=…`), which a browser never sends: no server log, proxy or `Referer`
   * holds it (RFC 3986 §3.5; CWE-598). There is no `?token=` for it to be read from.
   */
  takeToken(): string | null {
    const url = this.router.parseUrl(this.router.url);
    // The router has already decoded it: read as a query once more, a `+` of the token would be a space.
    const token = url.fragment?.startsWith('token=') ? url.fragment.slice('token='.length) : '';
    if (!token) return null;
    url.fragment = null;
    void this.router.navigateByUrl(url, { replaceUrl: true });
    return token;
  }

  /** Takes these values from the address. The ones that did not come are absent. */
  take<K extends string>(...names: readonly K[]): Partial<Record<K, string>> {
    const url = this.router.parseUrl(this.router.url);
    const settings = readSettingsFragment(url.fragment);
    const taken: Partial<Record<K, string>> = {};
    if (!settings) return taken;
    const data = { ...settings.data };
    for (const name of names) {
      if (data[name]) taken[name] = data[name];
      delete data[name];
    }
    if (Object.keys(taken).length) {
      url.fragment = settingsFragment(settings.section, { action: settings.action, data });
      void this.router.navigateByUrl(url, { replaceUrl: true });
    }
    return taken;
  }
}

/**
 * An address's query, split in two: what it asks of the screen it opens, and what it tells the
 * application whatever that screen is —how checking the person's identity with their provider ended—.
 *
 * Only the first belongs to the window. Kept as one of its filters, the second came back to the
 * address with the window, and closed the settings section that was opening (auditoría V-34).
 */
export function splitQuery(query: Params): { screen: Params; application: Params } {
  if (query['step_up'] === undefined) return { screen: query, application: {} };
  const { step_up, scope, ...screen } = query;
  return { screen, application: scope === undefined ? { step_up } : { step_up, scope } };
}
