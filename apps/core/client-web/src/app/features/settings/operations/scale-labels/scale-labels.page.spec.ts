import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { readScaleLabel } from '@virtex/shared/types';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { NotificationService } from '../../../../core/services/notification';
import { useCatalogue } from '../../../../../testing/api-errors';
import { SettingsShellService } from '../../shell';
import {
  ScaleLabelFormatRow,
  ScaleLabelSettingsPage,
  layoutOf,
  nextRow,
  sampleLabel,
  scaleLabelRowProblems,
} from './scale-labels.page';

const weight: ScaleLabelFormatRow = { prefix: '20', pluDigits: 5, value: 'WEIGHT', decimals: 3, weightUnit: 'KG', valueCheckDigit: false };
const price: ScaleLabelFormatRow = { prefix: '22', pluDigits: 4, value: 'PRICE', decimals: 2, weightUnit: 'KG', valueCheckDigit: true };

/** Doc 15, V6: the labels the shop's scales print, set up to match the scales. */
describe('scale label layouts', () => {
  it('flags each row with the rule the till reads labels with, and a prefix used twice', () => {
    expect(scaleLabelRowProblems([weight, price])).toEqual([null, null]);
    expect(scaleLabelRowProblems([weight, { ...weight }])).toEqual([null, 'repeated_prefix']);
    // Five value digits left with a six-digit PLU and a check digit: no room for a price check digit.
    expect(scaleLabelRowProblems([{ ...price, pluDigits: 6, decimals: 2 }])).toEqual(['value_check_digit_needs_4_or_5_digits']);
    expect(scaleLabelRowProblems([{ ...weight, weightUnit: 'L' }])).toEqual(['invalid_weight_unit']);
    // A price carries no weight unit at all.
    expect(layoutOf(price).weightUnit).toBe('');
  });

  it('shows the label each layout would print, and the till reads it back as PLU 123', () => {
    const sample = sampleLabel(weight)!;
    expect(sample).toEqual({ code: expect.stringMatching(/^2000123\d{6}$/), value: 1.235 });
    expect(readScaleLabel(sample.code, layoutOf(weight))).toEqual({ reading: { plu: '00123', value: 'WEIGHT', weight: 1.235, weightUnit: 'KG' } });

    const priced = sampleLabel(price)!;
    expect(priced.code).toHaveLength(13);
    expect(readScaleLabel(priced.code, layoutOf(price))).toEqual({ reading: { plu: '0123', value: 'PRICE', amount: priced.value } });
    // A layout that cannot be printed has no sample.
    expect(sampleLabel({ ...weight, weightUnit: 'L' })).toBeNull();
  });

  it('adds rows on the next free prefix, with the factory layout, up to one per prefix', () => {
    expect(nextRow([])).toEqual({ ...weight });
    expect(nextRow([weight])?.prefix).toBe('21');
    const all = Array.from({ length: 10 }, (_, i) => ({ ...weight, prefix: String(20 + i) }));
    expect(nextRow(all)).toBeNull();
  });
});

describe('ScaleLabelSettingsPage', () => {
  let http: HttpTestingController;
  const notifications = { showSuccess: jest.fn(), showHttpError: jest.fn(), httpErrorMessage: jest.fn(() => 'No tienes permiso') };

  function create() {
    TestBed.configureTestingModule({
      imports: [ScaleLabelSettingsPage, TranslateModule.forRoot()],
      providers: [provideHttpClient(), provideHttpClientTesting(), SettingsShellService, { provide: NotificationService, useValue: notifications }],
    });
    useCatalogue({});
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ScaleLabelSettingsPage);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    http.verify();
    jest.clearAllMocks();
  });

  it('saves the whole table in one request, without the fields the server added', async () => {
    const fixture = create();
    const page = fixture.componentInstance;
    http.expectOne((r) => r.url.endsWith('/pos/scale-label-formats') && r.method === 'GET').flush([{ ...weight, prefixes: ['20'] }]);
    fixture.detectChanges();
    expect(page.dirty()).toBe(false);
    expect(fixture.nativeElement.querySelector('[data-testid="scale-label-sample-0"]').textContent).toMatch(/^2000123/);

    page.add();
    page.edit(1, { value: 'PRICE', decimals: 2 });
    expect(TestBed.inject(SettingsShellService).dirty()).toBe(true);

    const saving = page.saveAll();
    const put = http.expectOne((r) => r.method === 'PUT');
    expect(put.request.body).toEqual({
      formats: [weight, { prefix: '21', pluDigits: 5, value: 'PRICE', decimals: 2, weightUnit: null, valueCheckDigit: false }],
    });
    put.flush([{ ...weight, prefixes: ['20'] }, { prefix: '21', prefixes: ['21'], pluDigits: 5, value: 'PRICE', decimals: 2, weightUnit: '', valueCheckDigit: false }]);
    await expect(saving).resolves.toBe(true);
    expect(page.dirty()).toBe(false);
    expect(notifications.showSuccess).toHaveBeenCalledWith('settings.scale_labels.saved');
  });

  it('does not send a table with a problem, and says which row', async () => {
    const fixture = create();
    const page = fixture.componentInstance;
    http.expectOne((r) => r.method === 'GET').flush([weight]);
    page.add();
    page.edit(1, { prefix: '20' });
    fixture.detectChanges();
    expect(page.invalid()).toBe(true);
    const problem = fixture.nativeElement.querySelector('[data-testid="scale-label-problem-1"]') as HTMLElement;
    expect(problem).not.toBeNull();
    // The message names the prefix: nothing of the template is left showing.
    expect(problem.textContent).not.toContain('{{');
    await expect(page.saveAll()).resolves.toBe(false);
    http.expectNone((r) => r.method === 'PUT');
  });

  it('shows no retry when the server refuses to show the layouts', () => {
    const fixture = create();
    http.expectOne((r) => r.method === 'GET').flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(fixture.componentInstance.forbidden()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('No tienes permiso');
    expect(fixture.nativeElement.querySelector('button.secondary-button')).toBeNull();
  });
});
