import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { MemoryStore } from '../../testing/memory-store';
import { CompanyKey, companyKey, sealedKit, useWebCrypto } from '../../testing/signing-kit';
import { AuthService } from './auth.service';
import { ErrorWordsService } from './error-words.service';
import { OfflineSignerService } from './offline-signer.service';
import { OfflineStore } from './offline-store.service';
import { PosApiService } from './pos-api.service';

const HOUR = 3_600_000;

/** R-05: a device signs without the server only while its company lets it, and keeps nothing to steal. */
describe('OfflineSignerService', () => {
  let company: CompanyKey;
  let store: MemoryStore;
  let signer: OfflineSignerService;
  let api: { [k in 'signingState' | 'requestSigningDevice' | 'signingKit']: jest.Mock };
  const user = signal<{ id: string; organizationId: string } | null>({ id: 'u1', organizationId: 'org-1' });

  beforeAll(() => {
    useWebCrypto();
    company = companyKey();
  });

  const device = (status: string, over: object = {}) => ({ id: 'd1', status, verificationCode: 'ABCD-1234', requestedAt: '', authorizedAt: null, revokedAt: null, revokeReason: null, ...over });
  const publicKey = () => (store.kept.get('signing.device.org-1.main') as { publicKey: string }).publicKey;

  beforeEach(() => {
    localStorage.clear();
    user.set({ id: 'u1', organizationId: 'org-1' });
    store = new MemoryStore();
    api = {
      signingState: jest.fn(() => of({ available: true, leaseHours: 72, device: null })),
      requestSigningDevice: jest.fn(() => of({ available: true, leaseHours: 72, device: device('PENDING') })),
      signingKit: jest.fn(() => of(sealedKit(company, publicKey()))),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: PosApiService, useValue: api },
        { provide: OfflineStore, useValue: store },
        { provide: AuthService, useValue: { user } },
        {
          provide: ErrorWordsService,
          useValue: { key: (e: HttpErrorResponse, fallback: string) => e.error?.messageKey ?? fallback, params: () => ({}) },
        },
      ],
    });
    signer = TestBed.inject(OfflineSignerService);
    TestBed.tick();
  });

  afterEach(() => signer.drop());

  const authorised = async (shiftOpen = true) => {
    await signer.refresh(false);
    await signer.request();
    api.signingState.mockImplementation(() => of({ available: true, leaseHours: 72, device: device('AUTHORIZED') }));
    await signer.refresh(shiftOpen);
  };

  it('asks with a key it can use and nobody can read, and signs once it is authorised', async () => {
    await signer.refresh(true);
    expect(signer.status()).toBe('NONE');
    await signer.request();
    expect(signer.status()).toBe('PENDING');
    const kept = store.kept.get('signing.device.org-1.main') as { privateKey: CryptoKey; publicKey: string; fingerprint: string };
    expect(api.requestSigningDevice).toHaveBeenCalledWith('main', kept.publicKey);
    expect(kept.privateKey.extractable).toBe(false);
    await expect(globalThis.crypto.subtle.exportKey('pkcs8', kept.privateKey)).rejects.toThrow();
    expect(api.signingKit).not.toHaveBeenCalled();

    await authorised();
    expect(api.signingState).toHaveBeenLastCalledWith('main', kept.fingerprint);
    expect(signer.status()).toBe('AUTHORIZED');
    expect(signer.signs(new Date())).toEqual({ consumer: 'E32', taxpayer: 'E31' });
    expect(signer.signs(new Date(Date.now() + 73 * HOUR))).toBeNull();
    // Nothing that opens the company's key is kept on the device, sealed or not.
    expect([...store.kept.keys()]).toEqual(['signing.device.org-1.main']);
  });

  it('is handed the key only with a shift open, and again only when half its hours are gone', async () => {
    await authorised(false);
    expect(api.signingKit).not.toHaveBeenCalled();
    await signer.refresh(true);
    await signer.refresh(true);
    expect(api.signingKit).toHaveBeenCalledTimes(1);

    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 37 * HOUR);
    await signer.refresh(true);
    expect(api.signingKit).toHaveBeenCalledTimes(2);
    clock.mockRestore();
  });

  it('drops the key when the authorisation is withdrawn, and asks again with a new one', async () => {
    await authorised();
    const before = publicKey();
    api.signingState.mockImplementation(() => of({ available: true, leaseHours: 72, device: device('REVOKED', { revokeReason: 'Equipo perdido' }) }));
    await signer.refresh(true);
    expect(signer.status()).toBe('REVOKED');
    expect(signer.signs(new Date())).toBeNull();
    await signer.request();
    expect(publicKey()).not.toBe(before);
    expect(api.requestSigningDevice).toHaveBeenLastCalledWith('main', publicKey());
  });

  it('drops the key when another person or company signs in', async () => {
    await authorised();
    user.set({ id: 'u2', organizationId: 'org-1' });
    TestBed.tick();
    expect(signer.signs(new Date())).toBeNull();
    expect(signer.status()).toBe('UNKNOWN');
  });

  it('keeps what it holds when the server cannot be reached, and says why when it refuses', async () => {
    await authorised();
    api.signingState.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 0 })));
    await signer.refresh(true);
    expect(signer.signs(new Date())).not.toBeNull();
    expect(signer.problem()).toBeNull();

    signer.drop();
    api.signingState.mockImplementation(() => of({ available: true, leaseHours: 72, device: device('AUTHORIZED') }));
    api.signingKit.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 409, error: { messageKey: 'pos.offline_signing.certificate_expired' } })));
    await signer.refresh(true);
    expect(signer.signs(new Date())).toBeNull();
    expect(signer.problem()).toEqual({ key: 'pos.offline_signing.certificate_expired', params: {} });
  });

  it('counts on no kit it cannot open', async () => {
    await signer.refresh(false);
    await signer.request();
    const other = sealedKit(company, publicKey());
    api.signingState.mockImplementation(() => of({ available: true, leaseHours: 72, device: device('AUTHORIZED') }));
    api.signingKit.mockImplementation(() => of({ ...other, terminalId: 'otra' }));
    await signer.refresh(true);
    expect(signer.signs(new Date())).toBeNull();
    expect(signer.problem()?.key).toBe('pos.offline_signing.kit_unusable');
  });

  it('dates what it signs by the server’s clock when its own is wrong', async () => {
    await signer.refresh(false);
    await signer.request();
    const ahead = Date.now() + 5 * HOUR;
    api.signingState.mockImplementation(() => of({ available: true, leaseHours: 72, device: device('AUTHORIZED') }));
    api.signingKit.mockImplementation(() =>
      of(sealedKit(company, publicKey(), { issuedAt: new Date(ahead).toISOString(), expiresAt: new Date(ahead + 72 * HOUR).toISOString() })),
    );
    await signer.refresh(true);
    expect(Math.abs(signer.now().getTime() - ahead)).toBeLessThan(60_000);
    expect(signer.signs(signer.now())).not.toBeNull();
  });

  it('takes no part where the browser cannot keep a key, or the company does not allow it', async () => {
    store.keys = false;
    await signer.refresh(true);
    expect(signer.status()).toBe('UNSUPPORTED');
    await signer.request();
    expect(api.requestSigningDevice).not.toHaveBeenCalled();
    api.signingState.mockImplementation(() => of({ available: false, leaseHours: 72, device: null }));
    await signer.refresh(true);
    expect(signer.status()).toBe('OFF');
  });
});
