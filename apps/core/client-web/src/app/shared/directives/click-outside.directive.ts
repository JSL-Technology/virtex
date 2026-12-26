import { Directive, ElementRef, HostListener, inject, output } from '@angular/core';

/** Says when a click lands elsewhere, so that a menu can close. */
@Directive({ selector: '[appClickOutside]', standalone: true })
export class ClickOutsideDirective {
  readonly clickOutside = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /**
   * By where the click went through, and not by what the target is now: an icon is no `HTMLElement` —a
   * click on one closed nothing— and a button that redraws itself is no longer inside when this runs.
   */
  @HostListener('document:click', ['$event'])
  onClick(event: Event): void {
    if (!event.composedPath().includes(this.host)) this.clickOutside.emit();
  }
}
