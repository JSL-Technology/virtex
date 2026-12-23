import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RevealDirective } from './reveal.directive';

@Component({
  standalone: true,
  imports: [RevealDirective],
  template: `
    <button type="button">Nota de crédito</button>
    @if (open()) {
      <section appReveal><label>Motivo <input id="reason" /></label></section>
    }
  `,
})
class Host {
  readonly open = signal(false);
}

/** An action in the header opens a panel below the fold: without this it read as a dead button. */
describe('appReveal', () => {
  it('brings the panel into view and puts the keyboard in its first field', async () => {
    const scrolled = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      TestBed.configureTestingModule({ imports: [Host] });
      const fixture = TestBed.createComponent(Host);
      document.body.appendChild(fixture.nativeElement);
      fixture.detectChanges();
      expect(scrolled).not.toHaveBeenCalled();

      fixture.componentInstance.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(document.activeElement?.id).toBe('reason');
      fixture.nativeElement.remove();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
