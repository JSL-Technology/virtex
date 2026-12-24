import { DOCUMENT, Injectable, inject } from '@angular/core';

/** A child of the application root that keeps working above a dialog: the notices. */
const STAYS_ALIVE = '[data-above-modals]';

/**
 * Which dialog is on top, and nothing else on the page answering meanwhile.
 *
 * A focus trap keeps Tab inside the dialog only while the focus is already there. Leave to the
 * browser's own bar and come back, and the focus lands at the start of the page, behind the dialog
 * (auditoría V-32). `inert` is what makes «modal» true: whatever is under the top dialog takes no
 * focus, no click, and is not read out.
 *
 * The notices are the exception, because a failed save is announced there while the dialog is open.
 */
@Injectable({ providedIn: 'root' })
export class ModalStackService {
  private readonly document = inject(DOCUMENT);
  /** From the first opened to the one on top. */
  private readonly open: HTMLElement[] = [];
  private page: readonly Element[] = [];

  /** Puts a dialog on top. Call the result once when it closes, before giving the focus back. */
  enter(dialog: HTMLElement): () => void {
    if (this.open.length === 0) {
      this.page = [...(this.document.querySelector('app-root')?.children ?? [])].filter(
        (element) => !element.matches(STAYS_ALIVE) && !element.hasAttribute('inert'),
      );
      this.page.forEach((element) => element.setAttribute('inert', ''));
    }
    this.open.at(-1)?.setAttribute('inert', '');
    this.open.push(dialog);

    return () => {
      const position = this.open.indexOf(dialog);
      if (position < 0) return;
      this.open.splice(position, 1);
      this.open.at(-1)?.removeAttribute('inert');
      if (this.open.length === 0) {
        this.page.forEach((element) => element.removeAttribute('inert'));
        this.page = [];
      }
    };
  }
}
