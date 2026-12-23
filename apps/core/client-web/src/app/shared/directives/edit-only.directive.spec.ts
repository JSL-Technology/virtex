import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideScreen } from '../../../testing/screen-access';
import { EditLockDirective, EditOnlyDirective } from './edit-only.directive';

@Component({
  standalone: true,
  imports: [EditOnlyDirective, EditLockDirective],
  template: `
    <button appEditOnly type="button">Añadir línea</button>
    <fieldset appEditLock><input /></fieldset>
  `,
})
class Host {}

/** The screen declares its editing permission once, in its manifest; the pieces inside only ask. */
describe('appEditOnly and appEditLock', () => {
  const setup = (screen: Parameters<typeof provideScreen>[0]) => {
    TestBed.configureTestingModule({ imports: [Host], providers: provideScreen(screen) });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { button: el.querySelector('button')!, fieldset: el.querySelector('fieldset')! };
  };

  it('whoever may only look has no button and a locked group', () => {
    const { button, fieldset } = setup({ held: ['procurement:view'], editPermission: 'procurement:manage' });
    expect(button.hidden).toBe(true);
    expect(fieldset.disabled).toBe(true);
  });

  it('whoever may change the screen has both', () => {
    const { button, fieldset } = setup({ held: ['procurement:manage'], editPermission: 'procurement:manage' });
    expect(button.hidden).toBe(false);
    expect(fieldset.disabled).toBe(false);
  });

  it('a screen that declares nothing holds nothing back: whoever opens it may change it', () => {
    const { button, fieldset } = setup({ held: [] });
    expect(button.hidden).toBe(false);
    expect(fieldset.disabled).toBe(false);
  });
});
