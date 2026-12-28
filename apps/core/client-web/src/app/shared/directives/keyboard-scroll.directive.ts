import { Directive, ElementRef, OnDestroy, afterNextRender, inject, input } from '@angular/core';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * What scrolls inside its own box can be scrolled from the keyboard (WCAG 2.1.1): the element this is
 * put on, if it is the one that scrolls, and the tables inside it.
 *
 *     <div class="ls__body" [appKeyboardScroll]="titleKey() | translate">…projected table…</div>
 *
 * The arrows move whatever has the focus. A list whose rows hold a link already lends it to them; one
 * of plain text does not, and its rows below the fold were out of reach without a mouse. Such a table
 * — and only while it does scroll — takes the focus itself, named after the list. One that fits, or
 * that can be reached through its own controls, adds no stop to the tab order.
 */
@Directive({ selector: '[appKeyboardScroll]', standalone: true })
export class KeyboardScrollDirective implements OnDestroy {
  /** What the box holds, for whoever lands on it. */
  readonly name = input.required<string>({ alias: 'appKeyboardScroll' });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly watched = new Set<Element>();
  private sizes?: ResizeObserver;
  private rows?: MutationObserver;
  private pending = 0;

  constructor() {
    afterNextRender(() => {
      if (typeof ResizeObserver !== 'function') return;
      this.sizes = new ResizeObserver(() => this.schedule());
      this.sizes.observe(this.host.nativeElement);
      this.rows = new MutationObserver(() => this.schedule());
      this.rows.observe(this.host.nativeElement, { childList: true, subtree: true });
      this.review();
    });
  }

  ngOnDestroy(): void {
    this.sizes?.disconnect();
    this.rows?.disconnect();
    cancelAnimationFrame(this.pending);
  }

  /** However many rows changed, one look per frame. */
  private schedule(): void {
    cancelAnimationFrame(this.pending);
    this.pending = requestAnimationFrame(() => this.review());
  }

  private review(): void {
    const own = this.host.nativeElement;
    [own, ...own.querySelectorAll<HTMLElement>('.table-container')].forEach((box) => {
      if (box === own && !/auto|scroll/.test(getComputedStyle(own).overflow)) return;
      if (!this.watched.has(box)) {
        this.watched.add(box);
        this.sizes?.observe(box);
      }
      const scrolls = box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1;
      if (scrolls && !box.querySelector(FOCUSABLE)) {
        box.tabIndex = 0;
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', this.name());
      } else if (box.getAttribute('role') === 'region') {
        for (const attribute of ['tabindex', 'role', 'aria-label']) box.removeAttribute(attribute);
      }
    });
  }
}
