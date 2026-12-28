import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { provideTranslateService } from '@ngx-translate/core';
import { VxTaxRateComponent } from './tax-rate.component';

@Component({
  imports: [ReactiveFormsModule, VxTaxRateComponent],
  template: `<vx-tax-rate [formControl]="rate" [rates]="rates()" label="Impuesto" [unstated]="unstated()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class HostComponent {
  readonly rate = new FormControl<number | null>(0.18);
  readonly rates = signal<number[]>([0.18, 0.16, 0]);
  readonly unstated = signal<string | null>(null);
}

describe('the tax rate of a line', () => {
  function show(set: (host: HostComponent) => void = () => undefined) {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideTranslateService({ fallbackLang: 'es' })] });
    TestBed.inject(LocaleStore).setLanguage('es');
    const fixture = TestBed.createComponent(HostComponent);
    set(fixture.componentInstance);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const options = () => [...element.querySelectorAll('option')].map((option) => option.textContent?.replace(/\s/g, ''));
    return { fixture, host: fixture.componentInstance, element, options };
  }

  it('offers the rates in force and writes the fraction of the one chosen', () => {
    const { host, element, options } = show();
    expect(options()).toEqual(['18%', '16%', '0%']);
    const select = element.querySelector('select')!;
    expect(select.selectedIndex).toBe(0);
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change'));
    expect(host.rate.value).toBe(0.16);
    expect(host.rate.dirty).toBe(true);
  });

  it('keeps on the list the rate a saved line has, though it is no longer in force', () => {
    const { host, options } = show((one) => one.rate.setValue(0.12));
    expect(options()).toEqual(['12%', '18%', '16%', '0%']);
    expect(host.rate.value).toBe(0.12);
  });

  it('lets a line state none, only where the document can', () => {
    const { host, options } = show((one) => {
      one.unstated.set('La habitual');
      one.rate.setValue(null);
    });
    expect(options()).toEqual(['Lahabitual', '18%', '16%', '0%']);
    expect(host.rate.value).toBeNull();
  });

  it('is typed as a percentage where there is no list, and is a fraction all the same', () => {
    const { host, element } = show((one) => {
      one.rates.set([]);
      one.rate.setValue(0.0725);
    });
    const input = element.querySelector('input')!;
    expect(input.value).toMatch(/^7[.,]25$/);
    input.value = '8.875';
    input.dispatchEvent(new Event('input'));
    expect(host.rate.value).toBe(0.08875);
  });

  it('is read-only with its form', () => {
    const { host, fixture, element } = show();
    host.rate.disable();
    fixture.detectChanges();
    expect(element.querySelector('select')!.disabled).toBe(true);
  });

  it('says on the field itself what the form refuses, once the person has been there', () => {
    const { host, fixture, element } = show((one) => {
      one.rates.set([]);
      one.rate.addValidators(Validators.max(1));
    });
    const input = element.querySelector('input')!;
    input.value = '118';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(host.rate.touched).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });
});
