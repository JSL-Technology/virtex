import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';
import { AiService } from '../../ai/data/ai.service';
import { ProductCategoriesService } from '../../../core/api/product-categories.service';
import { UnitsOfMeasureService } from '../../masters/data/units-of-measure.service';
import { InventoryService } from '../../../core/api/inventory.service';
import { InvoicesService } from '../../../core/services/invoices';
import { NotificationService } from '../../../core/services/notification';
import { ProductFormPage } from './product-form.page';

/**
 * The rate of a product (audit 2026-12-27, FU-09). A product at the general rate stores none, so a
 * change of law does not leave the whole catalogue at the old one; and the general rate is the one
 * the server names, never the highest of the list: Argentina's is 21 % beside a 27 %.
 */
describe('ProductFormPage — the tax rate', () => {
  let fixture: ComponentFixture<ProductFormPage>;
  let inventory: Record<string, jest.Mock>;

  async function setup(stored: Record<string, unknown> | null, rates = { taxRates: [0.27, 0.21, 0.105, 0], standardTaxRate: 0.21 as number | null }) {
    inventory = {
      getProductById: jest.fn(() => of({ id: 'p-1', name: 'Harina', price: 100, cost: 60, stock: 0, kind: 'GOOD', unitOfMeasure: 'UND', ...stored })),
      createProduct: jest.fn(() => of({})),
      updateProduct: jest.fn(() => of({})),
    };
    await TestBed.configureTestingModule({
      imports: [ProductFormPage],
      providers: [
        provideRouter([]),
        { provide: InventoryService, useValue: inventory },
        { provide: InvoicesService, useValue: { context: () => of({ ...rates, fixedTaxes: [] }) } },
        { provide: NotificationService, useValue: { showError: jest.fn(), showSuccess: jest.fn(), showWarning: jest.fn(), showHttpError: jest.fn() } },
        { provide: AiService, useValue: { status: () => NEVER } },
        { provide: ProductCategoriesService, useValue: { list: () => of([]) } },
        { provide: UnitsOfMeasureService, useValue: { list: () => of([{ id: 'u1', symbol: 'UND', category: 'Units', nameKey: 'uom.unit' }]) } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProductFormPage);
    if (stored) fixture.componentRef.setInput('id', 'p-1');
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const select = () => fixture.nativeElement.querySelector('#taxRate') as HTMLSelectElement;

  it('offers the general rate first, once, and starts a new product on it', async () => {
    await setup(null);
    expect(select().options).toHaveLength(3);
    expect(select().options[0].textContent).toContain('inventory.product_form.tax_rate_general');
    expect(select().selectedIndex).toBe(0);
    expect(fixture.componentInstance.productForm.get('taxRate')!.value).toBeNull();
  });

  it('keeps the rate of its own a product has, though it is no longer in force', async () => {
    await setup({ taxTreatment: 'TAXED', taxRate: 0.17 });
    expect(fixture.componentInstance.ownTaxRates()).toEqual([0.27, 0.105, 0.17]);
    expect(select().selectedIndex).toBe(3);
  });

  it('stores no rate for a product that stops being taxed', async () => {
    await setup({ taxTreatment: 'TAXED', taxRate: 0.105 });
    const form = fixture.componentInstance.productForm;
    form.get('taxTreatment')!.setValue('EXEMPT');
    form.markAsDirty();
    fixture.componentInstance.saveProduct();
    expect(inventory['updateProduct']).toHaveBeenCalledWith('p-1', expect.objectContaining({ taxTreatment: 'EXEMPT', taxRate: null }));
  });

  it('names no percentage where the rate depends on the sale', async () => {
    await setup(null, { taxRates: [], standardTaxRate: null });
    expect(select().options).toHaveLength(1);
    expect(select().options[0].textContent).toContain('inventory.product_form.tax_rate_companys');
  });
});
