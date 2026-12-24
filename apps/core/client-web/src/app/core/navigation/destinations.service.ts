import { Injectable, inject } from '@angular/core';
import { Router, UrlTree } from '@angular/router';
import { asDestination, destinationAddress } from '@virtex/shared/types';
import type { Destination } from '@virtex/shared/types';
import { canAccess } from '../modules/route-access';
import { resolveRoute } from '../modules/module-registry';
import { AuthService } from '../services/auth';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';
import { CAN_OPEN_SETTINGS } from './settings-access';
import { openSettingsSection, readSettingsFragment } from './settings-address';

/**
 * What may be a destination: the subject of a process is one when it is a document of the product, and
 * plain words when a person typed it.
 */
export type Named = Destination | { readonly type?: string | null; readonly id?: string | null };

/**
 * Opens what the server names (auditoría V-34).
 *
 * The server says «invoice 7a5f…»; the shared catalogue (`destinations.contract.ts`) knows the
 * screen, and this adds what only the browser knows: the company in use, the screen below a settings
 * section, and whether the person can open it.
 */
@Injectable({ providedIn: 'root' })
export class Destinations {
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly tenancy = inject(ActiveOrganizationService);
  private readonly canOpenSettings = inject(CAN_OPEN_SETTINGS);

  /** For `routerLink`. Null when this version does not know the name, or its identifier is missing. */
  link(destination: Named | null | undefined): UrlTree | null {
    const address = this.addressOf(destination);
    if (!address) return null;
    if (!address.startsWith('#')) return this.router.parseUrl(this.tenancy.urlFor(address));
    // Over the screen that is showing, with its own filters: settings is a window, not a screen.
    const below = this.router.parseUrl(this.tenancy.currentUrl());
    below.fragment = address.slice(1);
    return below;
  }

  /** Whether it exists and the person may open it: what decides if a link is offered. */
  canOpen(destination: Named | null | undefined): boolean {
    const address = this.addressOf(destination);
    if (!address) return false;
    const section = readSettingsFragment(address)?.section;
    if (section) return this.canOpenSettings(section);
    const match = resolveRoute(address.split('?')[0]);
    return !!match && canAccess(this.auth, match.entry.access);
  }

  /** Goes there. False when there was nowhere to go. */
  async open(destination: Named | null | undefined): Promise<boolean> {
    const link = this.link(destination);
    return link ? this.router.navigateByUrl(link) : false;
  }

  /** Whether that settings section is showing, or on its way: a dozen failed reads open it once. */
  isOpen(destination: Named): boolean {
    const section = readSettingsFragment(this.addressOf(destination))?.section;
    if (!section) return false;
    const coming = this.router.getCurrentNavigation()?.extractedUrl;
    return openSettingsSection(this.router.url) === section || readSettingsFragment(coming?.fragment)?.section === section;
  }

  /** Checked again: it may come from a newer server, and then it leads nowhere instead of failing. */
  private addressOf(destination: Named | null | undefined): string | null {
    const known = destination ? asDestination(destination.type, destination.id) : null;
    return known ? destinationAddress(known) : null;
  }
}
