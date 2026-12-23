import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import type { TaxpayerAnswer, TaxpayerStatus } from '@virtex/shared/types';
import { FormatService } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';
import catalogue from '../../../../assets/i18n/es.json';
import { ConnectivityService } from '../../../core/connectivity.service';
import { PosApiService } from '../../../core/pos-api.service';
import { keptState } from '../../../domain/buyer-state';
import { OfflineTillStore } from '../../../state/offline-till.store';
import { BuyerStateComponent } from './buyer-state.component';

/** ADR-0034: a buyer's number is answered while they are at the counter, with a server or without. */
describe('BuyerStateComponent', () => {
  const answer = (outcome: TaxpayerAnswer['outcome'], status?: TaxpayerStatus): TaxpayerAnswer => ({
    outcome, countryCode: 'DO', taxId: '199000013', concern: 'none',
    taxpayer: status ? { taxId: '199000013', kind: 'COMPANY', legalName: 'QA-FERRETERÍA, SRL', status, regime: 'NORMAL', regimeKey: '', activity: null, startedOn: null } : null,
    source: outcome === 'UNAVAILABLE' ? null : { authority: 'DGII', publication: '', versionId: 7, publishedOn: '2026-12-22' },
  }) as TaxpayerAnswer;
  const api = { taxpayer: jest.fn() };
  const kept = { authority: 'DGII', publishedOn: '2026-12-22', isActive: (taxId: string) => taxId === '199000013' };
  const offline = { buyerState: (taxId: string) => keptState(taxId, kept, taxId !== '199000099') };
  let connectivity: ConnectivityService;
  let named: string[];

  beforeEach(() => {
    jest.useFakeTimers();
    named = [];
    api.taxpayer.mockReset();
    TestBed.configureTestingModule({
      imports: [BuyerStateComponent],
      providers: [
        provideTranslateService(),
        { provide: PosApiService, useValue: api },
        { provide: OfflineTillStore, useValue: offline },
        { provide: FormatService, useValue: { localizeParams: (params?: Record<string, unknown>) => params ?? {} } },
      ],
    });
    connectivity = TestBed.inject(ConnectivityService);
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
  });
  afterEach(() => jest.useRealTimers());

  const mount = () => {
    const fixture = TestBed.createComponent(BuyerStateComponent);
    fixture.componentRef.setInput('country', 'DO');
    fixture.componentInstance.named.subscribe((name) => named.push(name));
    const type = (taxId: string) => {
      fixture.componentRef.setInput('taxId', taxId);
      settle();
      return (fixture.nativeElement as HTMLElement).textContent?.trim().replace(/\s+/g, ' ');
    };
    const settle = () => {
      fixture.detectChanges();
      jest.advanceTimersByTime(400);
      fixture.detectChanges();
    };
    const text = () => {
      settle();
      return (fixture.nativeElement as HTMLElement).textContent?.trim().replace(/\s+/g, ' ');
    };
    return { type, text };
  };

  it('says whose it is, and hands the registered name over so nobody types it', () => {
    api.taxpayer.mockReturnValue(of(answer('REGISTERED', 'ACTIVE')));
    const { type } = mount();
    expect(type('1990')).toBe('');
    expect(api.taxpayer).not.toHaveBeenCalled();
    expect(type('1-99-00001-3')).toBe('QA-FERRETERÍA, SRL Activo en el registro de DGII del 2026-12-22.');
    expect(api.taxpayer).toHaveBeenCalledWith('DO', '199000013');
    expect(named).toEqual(['QA-FERRETERÍA, SRL']);
  });

  it('says what the sale’s own notice will say of one that is not active, not listed or not valid', () => {
    const { type } = mount();
    api.taxpayer.mockReturnValue(of(answer('REGISTERED', 'SUSPENDED')));
    expect(type('199000005')).toContain('DGII tiene suspendido el número');
    api.taxpayer.mockReturnValue(of(answer('NOT_LISTED')));
    expect(type('199000021')).toContain('no aparece en el registro');
    api.taxpayer.mockReturnValue(of(answer('INVALID')));
    expect(type('199000099')).toBe('El número no es válido: revisa sus dígitos.');
    api.taxpayer.mockReturnValue(of(answer('UNAVAILABLE')));
    expect(type('199000022')).toBe('');
  });

  it('answers from what the till keeps when it is cut off, and asks again once it is back', () => {
    connectivity.online.set(false);
    const { type, text } = mount();
    expect(type('199000013')).toBe('Activo en el registro de DGII del 2026-12-22.');
    expect(type('199000021')).toContain('se comprobará al volver la conexión');
    expect(type('199000099')).toContain('no es válido');
    expect(api.taxpayer).not.toHaveBeenCalled();
    api.taxpayer.mockReturnValue(of(answer('NOT_LISTED')));
    connectivity.online.set(true);
    expect(text()).toContain('no aparece en el registro');
  });

  it('answers from what the till keeps when nobody replies, and stays quiet when it is refused', () => {
    const { type, text } = mount();
    api.taxpayer.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(type('199000021')).toBe('');
    api.taxpayer.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    type('199000013');
    expect(text()).toContain('Activo en el registro');
  });
});
