import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ProductFormPage } from './product-form.page';
import { InventoryService } from '../../../core/api/inventory.service';
import { NotificationService } from '../../../core/services/notification';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { provideRouter } from '@angular/router';
import { UnitsOfMeasureService } from '../../masters/data/units-of-measure.service';

describe('ProductFormPage', () => {
  let component: ProductFormPage;
  let fixture: ComponentFixture<ProductFormPage>;
  let mockInventoryService: any;
  let mockNotificationService: any;

  beforeEach(async () => {
    mockInventoryService = {
      getProductById: jest.fn().mockReturnValue(of({
        id: '1',
        name: 'Test Product',
        price: 10,
        stock: 100,
        status: 'Active'
      })),
      createProduct: jest.fn().mockReturnValue(of({})),
      updateProduct: jest.fn().mockReturnValue(of({})),
    };
    mockNotificationService = {
      showError: jest.fn(),
      showSuccess: jest.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [ProductFormPage],
      providers: [
        { provide: InventoryService, useValue: mockInventoryService },
        { provide: NotificationService, useValue: mockNotificationService },
        {
          provide: UnitsOfMeasureService,
          useValue: {
            list: () => of([
              { id: 'u1', symbol: 'UND', category: 'Units', nameKey: 'uom.unit' },
              { id: 'u2', symbol: 'SRV', category: 'Units', nameKey: 'uom.service' },
              { id: 'u3', symbol: 'KG', category: 'Weight', nameKey: 'uom.kilogram' },
            ]),
          },
        },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProductFormPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('offers the unit catalogue and starts a product in units', () => {
    expect(component.unitOptions().map((u) => u.symbol)).toEqual(['UND', 'SRV', 'KG']);
    expect(component.productForm.get('unitOfMeasure')?.value).toBe('UND');
  });

  it('names a unit the catalogue does not list by its symbol, and asks no catalogue for it', () => {
    const asked = jest.spyOn(TestBed.inject(TranslateService), 'instant');
    component['currentUnit'].set('saco');
    fixture.detectChanges();

    const options = [...fixture.nativeElement.querySelectorAll('#unitOfMeasure option')].map((option: HTMLOptionElement) => option.textContent?.trim());
    expect(options).toContain('saco');
    expect(asked).not.toHaveBeenCalledWith('saco');
    expect(options.every((text) => !text?.endsWith('·'))).toBe(true);
  });

  it('sells a service by the service, unless a unit was already chosen', () => {
    component.productForm.get('kind')?.setValue('SERVICE');
    expect(component.productForm.get('unitOfMeasure')?.value).toBe('SRV');

    component.productForm.get('kind')?.setValue('GOOD');
    const unit = component.productForm.get('unitOfMeasure');
    unit?.setValue('KG');
    unit?.markAsDirty();
    component.productForm.get('kind')?.setValue('SERVICE');
    expect(unit?.value).toBe('KG');
  });

  it('sends the excise codes the market asks for, and nothing for those left empty (N-03)', () => {
    component.productForm.patchValue({ name: 'Cerveza', price: 100 });
    component.setFiscalCode('iscSpecificCode', '006');
    component.setFiscalCode('alcoholDegrees', ' 5 ');
    component.setFiscalCode('iscAdValoremCode', '');
    component.saveProduct();
    expect(mockInventoryService.createProduct).toHaveBeenCalledWith(
      expect.objectContaining({ fiscalCodes: { iscSpecificCode: '006', alcoholDegrees: '5' } }),
    );
  });

  it('sends no fiscal codes for a product that has none', () => {
    component.productForm.patchValue({ name: 'Silla', price: 100 });
    component.saveProduct();
    expect(mockInventoryService.createProduct).toHaveBeenCalledWith(expect.objectContaining({ fiscalCodes: null }));
  });
  it('sends the scale PLU trimmed, and none when it is left blank (V6)', () => {
    component.productForm.patchValue({ name: 'Queso', price: 100, scalePlu: ' 0123 ' });
    component.saveProduct();
    expect(mockInventoryService.createProduct).toHaveBeenLastCalledWith(expect.objectContaining({ scalePlu: '0123' }));

    component.productForm.patchValue({ scalePlu: '' });
    component.saveProduct();
    expect(mockInventoryService.createProduct).toHaveBeenLastCalledWith(expect.objectContaining({ scalePlu: null }));
  });

  it('refuses a scale PLU that is not 1 to 6 digits before sending it', () => {
    const plu = component.productForm.get('scalePlu');
    plu?.setValue('12A');
    expect(plu?.invalid).toBe(true);
    plu?.setValue('1234567');
    expect(plu?.invalid).toBe(true);
    plu?.setValue('123456');
    expect(plu?.valid).toBe(true);
  });
});
