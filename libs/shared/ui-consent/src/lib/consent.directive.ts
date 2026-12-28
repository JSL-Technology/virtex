import { Directive, ElementRef, inject, input, output } from '@angular/core';
import { Consent, WindowedId } from '@virtex/shared/types';
import { CONSENT_WINDOW, consentGiven } from './consent';

/**
 * The button of a window that asks: pressing it is the answer, and gives the proof of it.
 *
 *     <button type="button" vxConsent="issue_invoice" (given)="issue($event)">Emitir</button>
 *     <form vxConsent="void_till_sale" (given)="void($event)"> … <button type="submit">Anular</button></form>
 *
 * Outside a dialog or a revealed panel it does not work: injecting {@link CONSENT_WINDOW} fails, in
 * the first test that draws it.
 */
@Directive({
  selector: 'button[vxConsent], form[vxConsent]',
  host: { '(click)': "answer('BUTTON')", '(submit)': "$event.preventDefault(); answer('FORM')" },
})
export class ConsentDirective<A extends WindowedId> {
  readonly vxConsent = input.required<A>();
  readonly given = output<Consent<A>>();

  constructor() {
    inject(CONSENT_WINDOW);
  }

  /** A form answers when it is sent, not whenever something inside it is pressed. */
  protected answer(from: 'BUTTON' | 'FORM'): void {
    if (from === this.host) this.given.emit(consentGiven(this.vxConsent()));
  }

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement.tagName;
}
