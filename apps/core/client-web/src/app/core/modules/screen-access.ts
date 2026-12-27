import type { RequiredPermission } from '@virtex/shared/types';
import { Signal, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../services/auth';

/** The key under which a window's `editPermission` reaches its page, in the route data. */
export const EDIT_PERMISSION_DATA = 'editPermission';

/**
 * What the person looking at a screen may do with it (auditoría V-06).
 *
 * The screen declares two permissions, once, in its manifest: the one that opens it and the one that
 * changes it. This answers the second for whoever is looking, so the frame, the page and its line
 * tables all follow the same answer instead of each repeating a permission string.
 *
 * It only stops the interface from offering what the server would refuse. The server decides.
 */
export class ScreenAccess {
  readonly canEdit: Signal<boolean>;

  constructor(holder: Pick<AuthService, 'hasPermissions'> | null, editPermission: RequiredPermission | null) {
    this.canEdit = computed(() => !editPermission || !!holder?.hasPermissions([editPermission]));
  }
}

/**
 * The access of the screen this is called from: a page, its frame or any piece inside it.
 *
 * Both hosts, the router and the tab, give the page an `ActivatedRoute` that carries the manifest's
 * declaration. Outside a screen —a dialog, a test— nothing is declared and nothing is held back.
 */
export function injectScreenAccess(): ScreenAccess {
  const declared = inject(ActivatedRoute, { optional: true })?.snapshot?.data?.[EDIT_PERMISSION_DATA] as RequiredPermission | undefined;
  return declared ? new ScreenAccess(inject(AuthService), declared) : new ScreenAccess(null, null);
}
