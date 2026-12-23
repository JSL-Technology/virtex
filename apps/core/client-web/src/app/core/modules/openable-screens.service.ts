import { Injectable, inject } from '@angular/core';
import { AuthService } from '../services/auth';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';
import { canAccess } from './route-access';
import { resolveRoute } from './module-registry';

/** Which screens the person can open, asked of the manifest like every other place that offers one. */
@Injectable({ providedIn: 'root' })
export class OpenableScreens {
  private readonly auth = inject(AuthService);
  private readonly tenancy = inject(ActiveOrganizationService);

  /** An address no manifest declares is not offered. */
  canOpen(route: string): boolean {
    const match = resolveRoute(route);
    return !!match && canAccess(this.auth, match.entry.access);
  }

  /** The address, in the current company, of the first of these screens the person can open; null if none. */
  first(routes: readonly string[]): string | null {
    const route = routes.find((one) => this.canOpen(one));
    return route ? this.tenancy.urlFor(route) : null;
  }
}
