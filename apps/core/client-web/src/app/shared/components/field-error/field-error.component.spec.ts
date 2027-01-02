import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { provideTranslateService } from '@ngx-translate/core';
import { rateRange } from '../../validators/rate-range.validator';
import { VxFieldErrorComponent } from './field-error.component';

@Component({
  standalone: true,
  imports: [VxFieldErrorComponent],
  template: `
    <vx-field-error [control]="control" fieldId="rate" labelKey="shell.field.discount_rate" />
    <vx-field-error [control]="control" fieldId="cell" labelKey="shell.field.discount_rate" compact />
  `,
})
class HostComponent {
  readonly control = new FormControl<number | null>(0, rateRange(0, 99.99));
}

describe('VxFieldErrorComponent', () => {
  function render() {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideTranslateService()] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const text = (id: string) => (fixture.nativeElement as HTMLElement).querySelector(`[id="${id}-error"]`)?.textContent ?? null;
    return { fixture, control: fixture.componentInstance.control, text };
  }

  it('says nothing until the field is touched, then names the problem', () => {
    const { fixture, control, text } = render();
    control.setValue(1);
    fixture.detectChanges();
    expect(text('rate')).toBeNull();

    control.markAsTouched();
    fixture.detectChanges();
    expect(text('rate')).toContain('shell.problem_rate_range');
  });

  it('uses the short form in a table cell, where the column header already names the field', () => {
    const { fixture, control, text } = render();
    control.setValue(1);
    control.markAsTouched();
    fixture.detectChanges();
    expect(text('cell')).toContain('shell.problem_rate_range_cell');
    expect(text('rate')).not.toContain('_cell');
  });

  it('goes away once the value is fixed', () => {
    const { fixture, control, text } = render();
    control.setValue(1);
    control.markAsTouched();
    fixture.detectChanges();
    control.setValue(0.1);
    fixture.detectChanges();
    expect(text('rate')).toBeNull();
    expect(text('cell')).toBeNull();
  });
});
