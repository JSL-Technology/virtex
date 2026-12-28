import { Component, Directive } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Consent } from '@virtex/shared/types';
import { CONSENT_WINDOW } from './consent';
import { ConsentDirective } from './consent.directive';

/**
 * Auditoría V-31: el consentimiento de una acción con consecuencias sale de una ventana que preguntó, no
 * del botón que la persona pulsó primero.
 */
@Directive({ selector: '[testWindow]', providers: [{ provide: CONSENT_WINDOW, useValue: true }] })
class WindowDirective {}

@Component({
  imports: [ConsentDirective, WindowDirective],
  template: `
    <section testWindow>
      <button type="button" id="issue" vxConsent="issue_invoice" (given)="given.push($event)">Emitir</button>
      <form vxConsent="void_till_sale" (given)="given.push($event)">
        <button type="button" id="other">Otro</button>
        <button type="submit" id="void">Anular</button>
      </form>
    </section>
  `,
})
class Asks {
  given: Consent<'issue_invoice' | 'void_till_sale'>[] = [];
}

@Component({
  imports: [ConsentDirective],
  template: `<button type="button" vxConsent="issue_invoice" (given)="issue()">Emitir</button>`,
})
class DoesNotAsk {
  issue(): void {
    throw new Error('nadie preguntó');
  }
}

describe('ConsentDirective', () => {
  it('el botón de una ventana entrega el consentimiento de su acción', () => {
    const fixture = TestBed.createComponent(Asks);
    fixture.detectChanges();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('#issue')?.click();
    expect(fixture.componentInstance.given.map((c) => c.action)).toEqual(['issue_invoice']);
  });

  it('un formulario responde al enviarse, no con cualquier botón de dentro', () => {
    const fixture = TestBed.createComponent(Asks);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    document.body.appendChild(root);
    root.querySelector<HTMLButtonElement>('#other')?.click();
    expect(fixture.componentInstance.given).toEqual([]);
    root.querySelector<HTMLButtonElement>('#void')?.click();
    expect(fixture.componentInstance.given.map((c) => c.action)).toEqual(['void_till_sale']);
    root.remove();
  });

  it('fuera de una ventana no existe: el botón de la página no puede consentir por sí solo', () => {
    expect(() => TestBed.createComponent(DoesNotAsk)).toThrow(/CONSENT_WINDOW/);
  });
});
