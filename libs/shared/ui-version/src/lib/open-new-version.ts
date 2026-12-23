import { DOCUMENT, Location } from '@angular/common';
import { inject } from '@angular/core';
import { NavigationError } from '@angular/router';

/** How Chrome, Firefox and Safari say that the file of a screen could not be loaded. */
const MISSING_FILE = /dynamically imported module|importing a module script failed/i;

/**
 * Whether the server has another version than the one this page was opened with: its `index.html` no
 * longer starts the same main bundle, whose name carries the fingerprint of its content.
 */
async function wasReplaced(document: Document): Promise<boolean> {
  const main = document.querySelector('script[type="module"][src]')?.getAttribute('src');
  if (!main || !document.defaultView) return false;
  try {
    const answer = await document.defaultView.fetch(document.baseURI, { cache: 'no-store', credentials: 'omit' });
    return answer.ok && !(await answer.text()).includes(main);
  } catch {
    return false; // No network: this version is the only one there is.
  }
}

/**
 * For a tab that was open while a version was published (`withNavigationErrorHandler`).
 *
 * Each screen is a file that is asked for when it is opened, and a release takes the old ones away: until
 * now the menu simply stopped answering, without a word. The screen the person asked for opens in the
 * new version. Only when there IS a new one: with the network down nothing is reloaded, because a till
 * without network could not come back. And the browser asks first if something was left unsaved
 * (`tab-persistence.service.ts`), as with any other way of leaving the page.
 */
export function openNewVersion({ error, url }: NavigationError): void {
  const document = inject(DOCUMENT);
  const target = inject(Location).prepareExternalUrl(url);
  if (!MISSING_FILE.test(error instanceof Error ? error.message : String(error))) return;
  void wasReplaced(document).then((replaced) => {
    if (replaced) document.location.assign(target);
  });
}
