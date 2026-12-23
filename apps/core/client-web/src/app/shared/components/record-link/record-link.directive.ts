import { Directive, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth';
import { canAccess } from '../../../core/modules/route-access';
import { resolveRoute } from '../../../core/modules/module-registry';
import { pathWithoutOrganization } from '../../../core/tenancy/organization-url';

/**
 * A record named inside another screen: the customer of a lot, the bill behind a cost.
 *
 *     <a [vxRecordLink]="['/contacts/customers', movement.customerId, 'edit']">{{ movement.customer }}</a>
 *
 * The name is information and stays for everybody. The link is an offer, and only whoever can open
 * the record's screen gets it: the rest read plain text instead of clicking into «Acceso denegado»
 * (auditoría V-06). `appCanOpen` hides the whole element, which is right for a button and wrong for a
 * name.
 *
 * It asks the manifest, like every other place that offers a screen (`canAccess`), and it is a
 * `RouterLink` in everything else: opening in a new tab, `Ctrl`+click, the row menu.
 */
@Directive({
  selector: 'a[vxRecordLink]',
  standalone: true,
  hostDirectives: [{ directive: RouterLink, inputs: ['queryParams', 'fragment'] }],
})
export class RecordLinkDirective {
  private readonly auth = inject(AuthService);
  private readonly link = inject(RouterLink, { self: true });

  readonly vxRecordLink = input.required<string | readonly unknown[] | null | undefined>();

  private readonly target = computed(() => {
    const link = this.vxRecordLink();
    if (!link || (Array.isArray(link) && link.some((part) => part === null || part === undefined || part === ''))) return null;
    const path = typeof link === 'string' ? link : link.map(String).join('/').replace(/\/+/g, '/');
    const match = resolveRoute(pathWithoutOrganization(path.split('?')[0]));
    // An address no screen answers is left as it is: hiding it would hide a broken link.
    return !match || canAccess(this.auth, match.entry.access) ? link : null;
  });

  constructor() {
    effect(() => {
      const target = this.target();
      this.link.routerLink = target === null ? null : typeof target === 'string' ? target : [...target];
      // `RouterLink` computes its address when an input changes; set from here, it has to be told.
      this.link.ngOnChanges({});
    });
  }
}
