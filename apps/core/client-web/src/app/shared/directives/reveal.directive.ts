import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';
import { CONSENT_WINDOW } from '@virtex/shared/ui-consent';

/**
 * A panel that an action opened somewhere else on the page: brought into view, with the keyboard in
 * its first field.
 *
 *     @if (crediting()) { <section appReveal> … </section> }
 *
 * The actions of a document are in its header and the panels they open are part of its body. Without
 * this, pressing «Nota de crédito» at the top of a long invoice changed something below the fold, and
 * read as a button that does nothing.
 */
@Directive({ selector: '[appReveal]', standalone: true, providers: [{ provide: CONSENT_WINDOW, useValue: true }] })
export class RevealDirective {
  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let alive = true;
    inject(DestroyRef).onDestroy(() => (alive = false));
    afterNextRender(() => {
      if (!alive) return;
      const calm = matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
      host.scrollIntoView?.({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
      host.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    });
  }
}
