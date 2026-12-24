import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { VxMomentFieldComponent } from './moment-field.component';

/** A date and a time, on the company's clock whatever zone the browser is in (R-03). */
describe('VxMomentFieldComponent', () => {
  let fixture: ComponentFixture<VxMomentFieldComponent>;
  const emitted: Array<string | null> = [];
  const root = () => fixture.nativeElement as HTMLElement;
  const date = () => root().querySelector('.vx-date-field__input') as HTMLInputElement;
  const time = () => root().querySelector('input[type="time"]') as HTMLInputElement;
  const type = (field: HTMLInputElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  beforeEach(() => {
    emitted.length = 0;
    TestBed.configureTestingModule({ imports: [VxMomentFieldComponent] });
    TestBed.inject(LocaleStore).setTenantContext({ timezone: 'America/Santo_Domingo' } as never);
    fixture = TestBed.createComponent(VxMomentFieldComponent);
    fixture.componentInstance.valueChange.subscribe((value) => {
      emitted.push(value?.toISOString() ?? null);
      // As a caller does: what it was told is what it hands back.
      fixture.componentRef.setInput('value', value);
    });
    fixture.componentRef.setInput('value', new Date('2026-12-20T03:30:00Z'));
    fixture.detectChanges();
  });

  it('shows the moment as the company reads it: the evening before', () => {
    expect(time().value).toBe('23:30');
    expect(date().value).toContain('19');
  });

  it('gives the instant that was typed on that clock', () => {
    type(time(), '09:15');
    expect(emitted).toEqual(['2026-12-19T13:15:00.000Z']);
    type(date(), '2026-12-21');
    expect(emitted[1]).toBe('2026-12-21T13:15:00.000Z');
  });

  it('is nothing while a part is missing, and keeps the other one', () => {
    type(time(), '');
    expect(emitted).toEqual([null]);
    expect(date().value).toContain('19');
    type(time(), '08:00');
    expect(emitted[1]).toBe('2026-12-19T12:00:00.000Z');
  });
});
