import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { KeyboardScrollDirective } from './keyboard-scroll.directive';

@Component({
  imports: [KeyboardScrollDirective],
  template: `<div appKeyboardScroll="Tasas"><div class="table-container">@if (link()) {<a href="/x">Fila</a>} @else {Fila}</div></div>`,
})
class ListComponent {
  readonly link = signal(false);
}

@Component({
  imports: [KeyboardScrollDirective],
  template: `<section style="overflow: auto" appKeyboardScroll="Razones">2.4</section><section appKeyboardScroll="Tasas">57.9</section>`,
})
class CardComponent {}

describe('KeyboardScrollDirective', () => {
  const observers: Array<() => void> = [];
  let height = 0;

  beforeEach(() => {
    observers.length = 0;
    Object.assign(globalThis, {
      ResizeObserver: class {
        constructor(changed: () => void) {
          observers.push(changed);
        }
        observe = jest.fn();
        disconnect = jest.fn();
      },
      requestAnimationFrame: (run: FrameRequestCallback) => (run(0), 1),
    });
    jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
    jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  });

  const table = (link: boolean) => {
    const fixture = TestBed.createComponent(ListComponent);
    fixture.componentInstance.link.set(link);
    fixture.detectChanges();
    TestBed.tick();
    return (fixture.nativeElement as HTMLElement).querySelector('.table-container') as HTMLElement;
  };

  it('a table of text that scrolls takes the focus, with the name of the list — and gives it back', () => {
    height = 400;
    const box = table(false);
    expect([box.tabIndex, box.getAttribute('role'), box.getAttribute('aria-label')]).toEqual([0, 'region', 'Tasas']);

    height = 80;
    observers.forEach((changed) => changed());
    expect(box.hasAttribute('tabindex') || box.hasAttribute('role') || box.hasAttribute('aria-label')).toBe(false);
  });

  it('a card that scrolls by itself is reached too, and one that only holds what scrolls is not', () => {
    height = 400;
    const fixture = TestBed.createComponent(CardComponent);
    fixture.detectChanges();
    TestBed.tick();
    const cards = [...(fixture.nativeElement as HTMLElement).children].map((card) => card.getAttribute('aria-label'));
    expect(cards).toEqual(['Razones', null]);
  });

  it('adds no stop where the rows already have something to land on, or where everything fits', () => {
    height = 400;
    expect(table(true).hasAttribute('tabindex')).toBe(false);
  });
});
