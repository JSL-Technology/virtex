import { Component } from '@angular/core';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TestBed } from '@angular/core/testing';
import { VX_FORM_A11Y } from './invalid-field.directive';

/** QA-009: line inputs had no accessible name; the error summary and screen readers fell back to «discountRate». */
@Component({
  standalone: true,
  imports: [ReactiveFormsModule, ...VX_FORM_A11Y],
  template: `
    <form [formGroup]="form">
      <table>
        <thead>
          <tr><th>Artículo</th><th colspan="2">Cantidad y precio</th><th>Desc. %</th><th>Nota</th></tr>
        </thead>
        <tbody formArrayName="lines">
          @for (line of lines.controls; track line; let i = $index) {
            <tr [formGroupName]="i">
              <td>texto</td>
              <td><input formControlName="quantity" /></td>
              <td><input formControlName="price" /></td>
              <td><input formControlName="discount" /></td>
              <td><input formControlName="note" aria-label="Nota interna" /></td>
            </tr>
          }
        </tbody>
      </table>
      <label>Fuera de la tabla <input formControlName="outside" /></label>
    </form>
  `,
})
class HostComponent {
  private readonly fb = new FormBuilder();
  readonly form = this.fb.group({
    outside: [''],
    lines: this.fb.array([this.fb.group({ quantity: [1], price: [0], discount: [0], note: [''] })]),
  });
  get lines(): FormArray<FormGroup> {
    return this.form.get('lines') as FormArray<FormGroup>;
  }
}

describe('Controls in table cells are named by their column (QA-009)', () => {
  const nameOf = (root: HTMLElement, control: string) => {
    const input = root.querySelector(`[formControlName="${control}"]`)!;
    const ids = input.getAttribute('aria-labelledby');
    return ids ? ids.split(' ').map((id) => root.querySelector(`#${id}`)?.textContent?.trim()).join(' ') : input.getAttribute('aria-label');
  };

  it('points each unnamed cell control at its column header, colspans included', async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(nameOf(root, 'quantity')).toBe('Cantidad y precio');
    expect(nameOf(root, 'price')).toBe('Cantidad y precio');
    expect(nameOf(root, 'discount')).toBe('Desc. %');
  });

  it('leaves a control that already has a name alone', async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[formControlName="note"]')!.hasAttribute('aria-labelledby')).toBe(false);
    expect(root.querySelector('[formControlName="outside"]')!.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('names rows added later too', async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const host = fixture.componentInstance;
    host.lines.push(new FormBuilder().group({ quantity: [2], price: [0], discount: [0], note: [''] }));
    fixture.detectChanges();
    const discounts = (fixture.nativeElement as HTMLElement).querySelectorAll('[formControlName="discount"]');
    expect(discounts).toHaveLength(2);
    expect(discounts[1].getAttribute('aria-labelledby')).toBe(discounts[0].getAttribute('aria-labelledby'));
  });
});
