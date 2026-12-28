import { DOCUMENT, Injectable, inject, signal } from '@angular/core';

/** What keeps working above a dialog: the notices. */
const STAYS_ALIVE = '[data-above-modals]';

/**
 * Which dialog is on top, and nothing else on the page answering meanwhile.
 *
 * A focus trap keeps Tab inside the dialog only while the focus is already there. Leave to the
 * browser's own bar and come back, and the focus lands at the start of the page, behind the dialog
 * (auditoría V-32). `inert` is what makes «modal» true: whatever is under the top dialog takes no
 * focus, no click, and is not read out.
 *
 * A dialog may also be part of the page —the navigation of a phone (V-25)—: then the rest of the page
 * is what stops, and its own menus, which are drawn over everything, keep working.
 *
 * The notices are the exception, because a failed save is announced there while the dialog is open.
 */
@Injectable({ providedIn: 'root' })
export class ModalStackService {
  private readonly document = inject(DOCUMENT);
  /** From the first opened to the one on top. */
  private readonly open: HTMLElement[] = [];
  /** What this service silenced. What was already `inert` is somebody else's, and stays as it is. */
  private silenced: readonly Element[] = [];

  private readonly occupied = signal(false);
  /** A dialog is open: what floats over the page has to leave its buttons alone. */
  readonly anyOpen = this.occupied.asReadonly();

  /** Puts a dialog on top. Call the result once when it closes, before giving the focus back. */
  enter(dialog: HTMLElement): () => void {
    this.open.push(dialog);
    this.review();

    return () => {
      const position = this.open.indexOf(dialog);
      if (position < 0) return;
      this.open.splice(position, 1);
      this.review();
    };
  }

  private review(): void {
    this.silenced.forEach((element) => element.removeAttribute('inert'));
    const top = this.open.at(-1);
    this.occupied.set(!!top);
    this.silenced = top ? this.under(top) : [];
    this.silenced.forEach((element) => element.setAttribute('inert', ''));
  }

  /** The page around it, and the dialogs opened before. */
  private under(dialog: HTMLElement): Element[] {
    const under: Element[] = this.open.slice(0, -1).filter((other) => !other.contains(dialog) && !other.hasAttribute('inert'));
    const silence = (element: Element): void => {
      if (element === dialog || element.matches(STAYS_ALIVE) || element.hasAttribute('inert') || under.includes(element)) return;
      if (element.contains(dialog) || element.querySelector(STAYS_ALIVE)) [...element.children].forEach(silence);
      else under.push(element);
    };
    [...(this.document.querySelector('app-root')?.children ?? [])].forEach(silence);
    return under;
  }
}
