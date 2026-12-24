import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Consent, terminalDisplayName } from '@virtex/shared/types';
import { Observable } from 'rxjs';
import { authorizing } from '../../../core/services/step-up-actions';
import { environment } from '../../../../environments/environment';

export type OfflinePolicyField = 'leaseHours' | 'consumerReserve' | 'taxpayerReserve' | 'paperReserve';

/** What the company decides about its tills selling without the server (R-05). */
export type OfflinePolicy = { signingEnabled: boolean } & Record<OfflinePolicyField, number>;

export interface OfflinePolicyView extends OfflinePolicy {
  /** The market's authority takes documents a till signed without connectivity. */
  supported: boolean;
  /** What each reserve is a reserve of, by the market's type codes; null where it has none. */
  documentTypes: { consumer: string | null; taxpayer: string | null; paper: string | null };
  limits: Record<OfflinePolicyField, { min: number; max: number }>;
  updatedAt: string | null;
}

export type SigningDeviceStatus = 'PENDING' | 'AUTHORIZED' | 'REVOKED';

/** A device that asked to sign the company's documents by itself, and where that stands. */
export interface SigningDevice {
  id: string;
  terminalId: string;
  label: string | null;
  branch: { id: string; code: string; name: string } | null;
  status: SigningDeviceStatus;
  fingerprint: string;
  /** What both screens show, to compare before authorising. */
  verificationCode: string;
  requestedAt: string;
  requestedBy: string | null;
  authorizedAt: string | null;
  authorizedBy: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  /** Until when it can sign without asking again; null when it was never handed the key. */
  leaseExpiresAt: string | null;
  /** Electronic numbers it holds that no sale has used. */
  numbersHeld: number;
  /** Its numbers may be given up for lost: it can no longer sign. */
  canRetireNumbers: boolean;
}

/** What to call a device's till: the name it was given, or the till's as every other screen says it. */
export function tillNameOf(device: SigningDevice, translate: (key: string) => string): string {
  return device.label || terminalDisplayName(device.terminalId, translate);
}

@Injectable({ providedIn: 'root' })
export class OfflineTillsService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiUrl}/pos/offline-signing`;

  policy(): Observable<OfflinePolicyView> {
    return this.http.get<OfflinePolicyView>(`${this.api}/policy`);
  }

  savePolicy(policy: OfflinePolicy): Observable<OfflinePolicyView> {
    return this.http.put<OfflinePolicyView>(`${this.api}/policy`, policy, authorizing('set_offline_tills_policy'));
  }

  devices(): Observable<SigningDevice[]> {
    return this.http.get<SigningDevice[]>(`${this.api}/devices`);
  }

  /** By the fingerprint whose code was compared: if the device changed meanwhile, the server refuses. */
  authorize(device: SigningDevice, till: string): Observable<SigningDevice> {
    return this.http.post<SigningDevice>(
      `${this.api}/devices/${device.id}/authorize`,
      { fingerprint: device.fingerprint },
      authorizing('authorize_offline_till', { till, device_code: device.verificationCode }),
    );
  }

  revoke(id: string, reason: string, _asked: Consent<'stop_offline_till'>): Observable<SigningDevice> {
    return this.http.post<SigningDevice>(`${this.api}/devices/${id}/revoke`, { reason });
  }

  retireNumbers(id: string, _asked: Consent<'retire_till_numbers'>): Observable<SigningDevice> {
    return this.http.post<SigningDevice>(`${this.api}/devices/${id}/retire-numbers`, {});
  }
}
