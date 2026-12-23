import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { OfflineDocumentTypes, OfflineSigningKit } from '@virtex/shared/offline-signing';
import { Observable, firstValueFrom } from 'rxjs';
import type { DeviceKey } from '../domain/device-key';
import { isUnreachable } from '../domain/offline-sale';
import type { DocumentIssuer, DocumentedSale, TillDocument } from '../domain/till-document';
import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { ErrorWordsService } from './error-words.service';
import { OfflineStore } from './offline-store.service';
import { OfflineTaxpayersService } from './offline-taxpayers.service';
import { PosApiService, TerminalSigningState } from './pos-api.service';
import { TerminalConfigService } from './terminal-config.service';
import { TillScopeService } from './till-scope.service';

/**
 * Where this device stands as one that signs without the server.
 *
 * `OFF`: the company does not allow it, or its market has nothing a till can sign. `UNSUPPORTED`:
 * this browser cannot keep a key. `NONE`: nobody has asked for this device.
 */
export type SigningStatus = 'UNKNOWN' | 'OFF' | 'UNSUPPORTED' | 'NONE' | 'PENDING' | 'AUTHORIZED' | 'REVOKED';

/** A till's clock this far from the server's is corrected: the document states when it was signed. */
const CLOCK_TOLERANCE_MS = 60_000;

/**
 * This device's authority to issue the company's electronic documents while it has no connection
 * (R-05).
 *
 * The device makes a key pair and keeps it in the browser's key store. An administrator authorises
 * it once, comparing a code. From then on, with a shift open and while there is connection, the till
 * asks for the company's signing key: it arrives sealed for this device and good for the hours the
 * company chose, is opened into a key that signs and cannot be read, and lives in memory only. It is
 * dropped when the cashier signs out, the shift closes, the authorisation is withdrawn or its hours
 * are up. Nothing that opens it is ever written anywhere.
 */
@Injectable({ providedIn: 'root' })
export class OfflineSignerService {
  private readonly api = inject(PosApiService);
  private readonly auth = inject(AuthService);
  private readonly config = inject(TerminalConfigService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly store = inject(OfflineStore);
  private readonly scopes = inject(TillScopeService);
  private readonly taxpayers = inject(OfflineTaxpayersService);
  private readonly words = inject(ErrorWordsService);

  /** What the server last said of this terminal; null until it has. */
  readonly state = signal<TerminalSigningState | null>(null);
  /** Whether this browser can take part at all. */
  private readonly supported = signal<boolean | null>(null);
  private readonly issuer = signal<DocumentIssuer | null>(null);
  /** Why the authorised device was not handed the key, worded; null when it was. */
  readonly problem = signal<{ key: string; params: Record<string, unknown> } | null>(null);

  readonly status = computed<SigningStatus>(() => {
    const state = this.state();
    if (!state) return 'UNKNOWN';
    if (!state.available) return 'OFF';
    if (this.supported() === false) return 'UNSUPPORTED';
    return state.device?.status ?? 'NONE';
  });
  /** The authorisation in hand: until when this device can sign, and what. */
  readonly authorization = computed(() => this.issuer()?.authorization ?? null);
  /** The device as the server knows it, whatever its standing: its numbers are asked for by it. */
  readonly deviceId = computed(() => this.state()?.device?.id ?? null);

  /** The server's clock less this device's, when they are far enough apart to matter. */
  private clockOffset = 0;
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private refreshing: Promise<void> | null = null;
  /** The key is delivered to a till with a shift open. */
  private shiftOpen = false;

  constructor() {
    // The key was delivered to one person at one till of one company: anyone or anything else, and
    // it is gone.
    let holder: string | null = null;
    effect(() => {
      const current = `${this.auth.user()?.id ?? ''}@${this.scopes.scope()}`;
      untracked(() => {
        if (holder !== null && holder !== current) {
          this.drop();
          this.state.set(null);
        }
        holder = current;
      });
    });
  }

  /** Now, by the server's clock as far as it is known. */
  now(): Date {
    return new Date(Date.now() + this.clockOffset);
  }

  /** The types this device can sign at a moment; null when it holds no authorisation for it. */
  signs(at: Date): OfflineDocumentTypes | null {
    const authorization = this.authorization();
    if (!authorization) return null;
    const moment = at.getTime();
    return moment >= Date.parse(authorization.issuedAt) - CLOCK_TOLERANCE_MS && moment <= Date.parse(authorization.expiresAt)
      ? authorization.documentTypes
      : null;
  }

  /** Whether a buyer's number would stand on a document signed here; null when this device signs none. */
  accepts(taxId: string): boolean | null {
    return this.issuer()?.accepts(taxId) ?? null;
  }

  /** Sign the document of a sale. Rejects with `DocumentRefused` for one the authority would not take. */
  async issue(sale: DocumentedSale): Promise<{ document: TillDocument; leaseId: string }> {
    const issuer = this.issuer();
    if (!issuer) throw new Error('This device holds no authorisation to sign');
    return { document: await issuer.issue(sale), leaseId: issuer.authorization.leaseId };
  }

  /**
   * Ask the server where this device stands and, with a shift open, for the key when it has none or
   * its hours are half gone: a till that keeps its connection always has at least half of them ahead.
   * One request at a time, however many ask.
   */
  refresh(shiftOpen: boolean): Promise<void> {
    this.shiftOpen = shiftOpen;
    this.refreshing ??= this.ask().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /**
   * Ask the company to authorise this device: a supervisor's act. A device that was refused or
   * revoked asks with a new key, because the old one is not authorised again.
   */
  async request(): Promise<void> {
    if (!(await this.canKeepKeys())) return;
    const terminalId = this.config.terminalId();
    const scope = this.scopes.scope();
    const known = await this.deviceKey(scope);
    const key = known && this.state()?.device?.status !== 'REVOKED' ? known : await this.createDeviceKey(scope);
    this.state.set(await this.answered(this.api.requestSigningDevice(terminalId, key.publicKey)));
    this.problem.set(null);
  }

  /** Forget the key: the device signs nothing until it is handed another. */
  drop(): void {
    this.issuer.set(null);
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
  }

  /** The key in hand did not sign: it is of no use, and the till must stop counting on it. */
  failed(): void {
    this.drop();
    this.problem.set({ key: 'pos.offline_signing.kit_unusable', params: {} });
  }

  private async ask(): Promise<void> {
    if (!this.connectivity.online()) return;
    const terminalId = this.config.terminalId();
    const scope = this.scopes.scope();
    const current = () => scope === this.scopes.scope();
    try {
      const key = (await this.canKeepKeys()) ? await this.deviceKey(scope) : null;
      const state = await this.answered(this.api.signingState(terminalId, key?.fingerprint ?? null));
      if (!current()) return;
      this.state.set(state);
      const { device } = state;
      if (!state.available || !key || device?.status !== 'AUTHORIZED') {
        this.drop();
        this.problem.set(null);
        return;
      }
      if (!this.shiftOpen || !this.renewalDue()) return;
      const sentAt = Date.now();
      const kit = await this.answered(this.api.signingKit(terminalId, device.id));
      if (current()) await this.adopt(kit, key, (sentAt + Date.now()) / 2);
    } catch (error) {
      // Not reached: what the device holds is still good. Refused: said where the till's settings are.
      if (isUnreachable(error) || !current()) return;
      this.problem.set({ key: this.words.key(error, 'pos.offline_signing.kit_failed'), params: this.words.params(error) });
    }
  }

  private async adopt(kit: OfflineSigningKit, key: DeviceKey, receivedAt: number): Promise<void> {
    // Loaded now, while there is a connection to load it with.
    const { openDocumentIssuer } = await import('../domain/till-document');
    const issuer = await openDocumentIssuer(globalThis.crypto, kit, key.privateKey, (taxId) => this.taxpayers.isListedDespiteCheckDigit(taxId)).catch(() => null);
    if (!issuer) {
      this.failed();
      return;
    }
    const offset = Date.parse(kit.issuedAt) - receivedAt;
    this.clockOffset = Math.abs(offset) > CLOCK_TOLERANCE_MS ? offset : 0;
    this.drop();
    this.issuer.set(issuer);
    this.problem.set(null);
    this.expiry = setTimeout(() => this.drop(), Math.max(0, Date.parse(kit.expiresAt) - this.now().getTime()));
  }

  private renewalDue(): boolean {
    const authorization = this.authorization();
    if (!authorization) return true;
    const from = Date.parse(authorization.issuedAt);
    const until = Date.parse(authorization.expiresAt);
    return this.now().getTime() >= from + (until - from) / 2;
  }

  private async canKeepKeys(): Promise<boolean> {
    const supported = this.supported() ?? (Boolean(globalThis.crypto?.subtle) && (await this.store.keepsKeys()));
    this.supported.set(supported);
    return supported;
  }

  private deviceKey(scope: string): Promise<DeviceKey | null> {
    return this.store.read<DeviceKey>(`signing.device.${scope}`);
  }

  /** Kept before the server hears of it: a device authorised for a key it lost could never sign. */
  private async createDeviceKey(scope: string): Promise<DeviceKey> {
    const { newDeviceKey } = await import('../domain/device-key');
    const key = await newDeviceKey(globalThis.crypto);
    await this.store.write(`signing.device.${scope}`, key);
    return key;
  }

  private answered<T>(source: Observable<T>): Promise<T> {
    return firstValueFrom(source.pipe(this.connectivity.watch()));
  }
}
