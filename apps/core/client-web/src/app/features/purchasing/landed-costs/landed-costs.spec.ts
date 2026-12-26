import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of } from 'rxjs';
import { anyoneWhoCan, provideScreen } from '../../../../testing/screen-access';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { PurchasingService } from '../data/purchasing.service';
import { LandedCostsPage } from './landed-costs.page';

/**
 * Two forms used to stand open above the list, so on a phone what had already been applied began two
 * screens down (audit V-16). Each is opened by the action that needs it.
 */
describe('LandedCostsPage', () => {
  const type = { id: 't1', name: 'Flete', allocationMethod: 'VALUE', glAccountId: 'a1', isActive: true };
  const api = {
    landedCostTypes: jest.fn(() => of([type])),
    landedCosts: jest.fn(() => of([])),
    receipts: jest.fn(() => of({ items: [{ id: 'r1', number: 'RC-1', supplierName: 'QA', receivedAt: '2026-12-20', value: 100 }] })),
    createLandedCostType: jest.fn(() => of(type)),
    applyLandedCost: jest.fn((_body: unknown) => of({})),
  };

  function create(access = anyoneWhoCan() as unknown) {
    TestBed.configureTestingModule({
      imports: [LandedCostsPage, TranslateModule.forRoot()],
      providers: [
        access as never,
        { provide: PurchasingService, useValue: api },
        { provide: ConsequencesService, useValue: { ask: jest.fn() } },
        { provide: ChartOfAccountsApiService, useValue: { searchAccounts: () => of([]) } },
        { provide: NotificationService, useValue: { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(LandedCostsPage);
    const draw = () => {
      fixture.detectChanges();
      TestBed.tick();
    };
    draw();
    const root = fixture.nativeElement as HTMLElement;
    const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(label));
    return {
      page: fixture.componentInstance,
      draw,
      button,
      press: (label: string) => {
        button(label)?.click();
        draw();
      },
      forms: () => [...root.querySelectorAll('section.form-section h2')].map((h) => h.textContent?.trim()),
    };
  }

  const TYPES = 'purchasing.landed_costs.new_type';
  const APPLY = 'purchasing.landed_costs.apply_title';

  beforeEach(() => jest.clearAllMocks());

  it('starts on the list, and its two buttons open one form at a time and say so', () => {
    const { button, press, forms } = create();
    expect(forms()).toEqual([]);

    press(TYPES);
    expect(forms()).toEqual(['purchasing.landed_costs.types_title']);
    expect(button(TYPES)?.getAttribute('aria-expanded')).toBe('true');

    press(APPLY);
    expect(forms()).toEqual([APPLY]);
    expect(button(TYPES)?.getAttribute('aria-expanded')).toBe('false');

    press(APPLY);
    expect(forms()).toEqual([]);
  });

  it('after creating a kind of cost, goes on to apply it', () => {
    const { page, press, forms, draw } = create();
    press(TYPES);
    page.patchType({ name: ' Flete ', glAccountId: 'a1' });
    page.createType();
    draw();
    expect(api.createLandedCostType).toHaveBeenCalledWith({ name: 'Flete', allocationMethod: 'VALUE', glAccountId: 'a1' });
    expect(forms()).toEqual([APPLY]);
  });

  it('applies a cost only once it says what, how much and to which receipts, and closes the form', () => {
    const { page, press, forms, draw } = create();
    press(APPLY);
    page.patch({ landedCostId: 't1', amount: 50 });
    page.apply();
    expect(api.applyLandedCost).not.toHaveBeenCalled();

    page.toggleReceipt('r1', true);
    page.apply();
    draw();
    expect(api.applyLandedCost).toHaveBeenCalledWith({ landedCostId: 't1', receiptIds: ['r1'], amount: 50, reference: undefined });
    expect(forms()).toEqual([]);
  });

  it('offers neither form to somebody who may only look', () => {
    const { button } = create(provideScreen({ held: ['procurement:view'] }));
    expect(button(TYPES)).toBeUndefined();
    expect(button(APPLY)).toBeUndefined();
  });
});
