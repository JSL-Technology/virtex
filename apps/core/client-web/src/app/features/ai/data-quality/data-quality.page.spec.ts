import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DataQualityPage } from './data-quality.page';
import { DataQualityApiService, DuplicateList } from './data-quality.service';
import { NotificationService } from '../../../core/services/notification';

const list: DuplicateList = {
  total: 1,
  counts: { CUSTOMER: 1 },
  decidable: ['CUSTOMER'],
  items: [
    {
      id: 'd1', entityType: 'CUSTOMER', recordAId: 'a', recordBId: 'b', labelA: 'Distribuidora Peña, S.R.L.', labelB: 'DISTRIBUIDORA PENA SRL',
      destinationA: { type: 'customer', id: 'a' }, destinationB: { type: 'customer', id: 'b' }, score: 0.91, reasons: ['similar_name', 'same_email'], status: 'OPEN', decidedAt: null,
    },
  ],
};

describe('DataQualityPage', () => {
  let fixture: ComponentFixture<DataQualityPage>;
  let api: Record<string, jest.Mock>;

  beforeEach(async () => {
    api = {
      list: jest.fn().mockReturnValue(of(list)),
      scan: jest.fn().mockReturnValue(of({ CUSTOMER: { found: 1, added: 1, stale: 0 } })),
      decide: jest.fn().mockReturnValue(of({})),
    };
    await TestBed.configureTestingModule({
      imports: [DataQualityPage],
      providers: [
        provideRouter([]),
        { provide: DataQualityApiService, useValue: api },
        { provide: NotificationService, useValue: { showHttpError: jest.fn(), showSuccess: jest.fn() } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DataQualityPage);
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('shows each pair with why it was proposed, and only the types the server counted', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Distribuidora Peña, S.R.L.');
    expect(text).toContain('ai.data_quality.reason.same_email');
    expect(fixture.componentInstance.types()).toEqual(['CUSTOMER']);
  });

  it('records a decision and reloads', () => {
    fixture.componentInstance.decide(list.items[0], 'NOT_DUPLICATE');
    expect(api['decide']).toHaveBeenCalledWith('d1', 'NOT_DUPLICATE');
    expect(api['list']).toHaveBeenCalledTimes(2);
  });

  it('filters by type and status', () => {
    fixture.componentInstance.setType('CUSTOMER');
    fixture.componentInstance.setStatus('NOT_DUPLICATE');
    expect(api['list']).toHaveBeenLastCalledWith({ type: 'CUSTOMER', status: 'NOT_DUPLICATE', limit: 100 });
  });

  it('offers searching and deciding only to who may decide (V-11)', () => {
    const buttons = () => [...fixture.nativeElement.querySelectorAll('button')].map((button: HTMLButtonElement) => button.textContent?.trim());
    expect(buttons()).toEqual(expect.arrayContaining(['ai.data_quality.scan', 'ai.data_quality.same', 'ai.data_quality.not_duplicate']));

    api['list'].mockReturnValue(of({ ...list, decidable: [] }));
    fixture.componentInstance['dataRead'].load();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Distribuidora Peña, S.R.L.');
    for (const offer of ['ai.data_quality.scan', 'ai.data_quality.same', 'ai.data_quality.not_duplicate']) expect(buttons()).not.toContain(offer);
  });

  it('decides on one type and only reads another', () => {
    api['list'].mockReturnValue(of({ ...list, decidable: ['PRODUCT'] }));
    fixture.componentInstance['dataRead'].load();
    expect(fixture.componentInstance.canScan()).toBe(true);
    expect(fixture.componentInstance.canDecide(list.items[0])).toBe(false);
  });
});
