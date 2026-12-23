import { Injectable, inject, signal } from '@angular/core';
import type { OfflineTaxpayers } from '@virtex/shared/types';
import { firstValueFrom } from 'rxjs';
import type { KeptTaxpayers } from '../domain/buyer-state';
import { bareTaxId } from '../domain/buyer-state';
import { ConnectivityService } from './connectivity.service';
import { OfflineStore } from './offline-store.service';
import { PosApiService } from './pos-api.service';
import { TillScopeService } from './till-scope.service';

interface Kept extends KeptTaxpayers {
  versionId: number;
  isListedDespiteCheckDigit(taxId: string): boolean;
}

/**
 * The authority's registry of taxpayers, as much of it as a till may carry (ADR-0034): enough to
 * recognise an active number while there is no server to ask, and nothing anyone could read numbers
 * out of. Half a megabyte, brought once per version of the registry.
 */
@Injectable({ providedIn: 'root' })
export class OfflineTaxpayersService {
  private readonly api = inject(PosApiService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly scopes = inject(TillScopeService);
  private readonly store = inject(OfflineStore);

  private readonly _kept = signal<Kept | null>(null);
  readonly kept = this._kept.asReadonly();

  /** Take up what this device keeps for the company signed in. */
  async restore(): Promise<void> {
    const scope = this.scopes.scope();
    this._kept.set(null);
    const kept = await this.opened(await this.store.read<OfflineTaxpayers>(keyOf(scope)).catch(() => null));
    if (scope === this.scopes.scope()) this._kept.set(kept);
  }

  /** Bring the version in force, unless it is the one already here. */
  async refresh(): Promise<void> {
    const scope = this.scopes.scope();
    try {
      // The fallback has room for the sales it must not lose, and not for this beside them.
      if (!(await this.store.keepsKeys())) return;
      const { current, taxpayers } = await firstValueFrom(this.api.offlineTaxpayers(this._kept()?.versionId ?? null).pipe(this.connectivity.watch()));
      if (current || scope !== this.scopes.scope()) return;
      const kept = await this.opened(taxpayers);
      if (kept) await this.store.write(keyOf(scope), taxpayers);
      else await this.store.remove(keyOf(scope));
      if (scope === this.scopes.scope()) this._kept.set(kept);
    } catch {
      // Not reached, or not allowed: the till goes on with what it has.
    }
  }

  /** Listed by the authority although its check digit is wrong: it stands on a document all the same. */
  isListedDespiteCheckDigit(taxId: string): boolean {
    return this._kept()?.isListedDespiteCheckDigit(taxId) ?? false;
  }

  /** Null for one this version of the till cannot read, which is as good as none. */
  private async opened(taxpayers: OfflineTaxpayers | null): Promise<Kept | null> {
    if (!taxpayers) return null;
    // Loaded by the tills that use it, while they still have a connection to load it with.
    const { MembershipFilter } = await import('@virtex/shared/membership-filter');
    const active = MembershipFilter.read(bytesOf(taxpayers.active));
    const despiteCheckDigit = MembershipFilter.read(bytesOf(taxpayers.despiteCheckDigit));
    if (!active || !despiteCheckDigit) return null;
    const { versionId, authority, publishedOn } = taxpayers;
    return {
      versionId,
      authority,
      publishedOn,
      isActive: (taxId) => active.has(bareTaxId(taxId)),
      isListedDespiteCheckDigit: (taxId) => despiteCheckDigit.has(bareTaxId(taxId)),
    };
  }
}

const keyOf = (scope: string) => `taxpayers.${scope}`;

function bytesOf(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
