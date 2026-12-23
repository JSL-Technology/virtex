import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { MemoryStore } from '../../testing/memory-store';
import { offlineTaxpayers } from '../../testing/offline-taxpayers';
import { AuthService } from './auth.service';
import { OfflineStore } from './offline-store.service';
import { OfflineTaxpayersService } from './offline-taxpayers.service';
import { PosApiService } from './pos-api.service';

/** ADR-0034: what a till keeps of the registry of taxpayers for when there is nobody to ask. */
describe('OfflineTaxpayersService', () => {
  let store: MemoryStore;
  let service: OfflineTaxpayersService;
  const api = { offlineTaxpayers: jest.fn() };
  const user = signal<{ id: string; organizationId: string } | null>(null);

  const till = () => {
    TestBed.resetTestingModule().configureTestingModule({
      providers: [
        { provide: PosApiService, useValue: api },
        { provide: OfflineStore, useValue: store },
        { provide: AuthService, useValue: { user } },
      ],
    });
    return TestBed.inject(OfflineTaxpayersService);
  };

  beforeEach(async () => {
    localStorage.clear();
    user.set({ id: 'u1', organizationId: 'org-1' });
    store = new MemoryStore();
    const taxpayers = await offlineTaxpayers(['199000013'], ['199000014']);
    api.offlineTaxpayers.mockReset().mockImplementation((have) => of(have === 7 ? { current: true, taxpayers: null } : { current: false, taxpayers }));
    service = till();
  });

  it('brings the version in force once, and still has it after a reload with nobody to ask', async () => {
    await service.refresh();
    await service.refresh();
    expect(api.offlineTaxpayers.mock.calls).toEqual([[null], [7]]);

    api.offlineTaxpayers.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 0 })));
    service = till();
    expect(service.kept()).toBeNull();
    await service.restore();
    await service.refresh();
    expect(service.kept()).toMatchObject({ authority: 'DGII', publishedOn: '2026-12-22' });
    expect([service.kept()?.isActive('1-99-00001-3'), service.kept()?.isActive('199000021')]).toEqual([true, false]);
    expect([service.isListedDespiteCheckDigit('199000014'), service.isListedDespiteCheckDigit('199000013')]).toEqual([true, false]);
  });

  it('belongs to one company, and goes when the server has no registry to answer with', async () => {
    await service.refresh();
    user.set({ id: 'u2', organizationId: 'org-2' });
    await service.restore();
    expect(service.kept()).toBeNull();

    user.set({ id: 'u1', organizationId: 'org-1' });
    await service.restore();
    api.offlineTaxpayers.mockReturnValue(of({ current: false, taxpayers: null }));
    await service.refresh();
    expect(service.kept()).toBeNull();
    expect(store.kept.size).toBe(0);
  });

  it('takes nothing it could not read, nor where there is only room for the sales', async () => {
    api.offlineTaxpayers.mockReturnValue(of({ current: false, taxpayers: { versionId: 8, authority: 'DGII', publishedOn: '2026-12-22', active: 'AAAA', despiteCheckDigit: 'AAAA' } }));
    await service.refresh();
    expect(service.kept()).toBeNull();
    api.offlineTaxpayers.mockClear();
    store.keys = false;
    await service.refresh();
    expect(api.offlineTaxpayers).not.toHaveBeenCalled();
  });
});
