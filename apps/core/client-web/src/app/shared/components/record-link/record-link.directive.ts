import { Directive, ElementRef, computed, effect, inject, input, output } from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import { AuthService } from '../../../core/services/auth';
import { Destinations, type Named } from '../../../core/navigation/destinations.service';
import { canAccess } from '../../../core/modules/route-access';
import { resolveRoute } from '../../../core/modules/module-registry';
import { pathWithoutOrganization } from '../../../core/tenancy/organization-url';

/**
 * A record named inside another screen: the customer of a lot, the bill behind a cost.
 *
 *     <a [appRecordLink]="['/contacts/customers', movement.customerId, 'edit']">{{ movement.customer }}</a>
 *     <a [appRecordLink]="source">{{ source.label }}</a>      <!-- what the server names: { type, id } -->
 *
 * The name is information and stays for everybody. The link is an offer, and only whoever can open
 * the record's screen gets it: the rest read plain text instead of clicking into «Acceso denegado»
 * (auditoría V-06). `appCanOpen` hides the whole element, which is right for a button and wrong for a
 * name.
 *
 * It asks the manifest, like every other place that offers a screen (`canAccess`), and it is a
 * `RouterLink` in everything else: opening in a new tab, `Ctrl`+click, the row menu.
 *
 * Inside a row that opens on its own click, the link wins: one press opens one thing, with the mouse
 * and with Enter. For whoever has no link the press belongs to the row, like the rest of its text.
 */
@Directive({
  selector: 'a[appRecordLink]',
  standalone: true,
  hostDirectives: [{ directive: RouterLink, inputs: ['queryParams', 'fragment'] }],
  host: { '(click)': 'claim($event); follow()', '(keydown.enter)': 'claim($event)' },
})
export class RecordLinkDirective {
  private readonly auth = inject(AuthService);
  private readonly link = inject(RouterLink, { self: true });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  private readonly destinations = inject(Destinations);
  private readonly router = inject(Router);

  readonly appRecordLink = input.required<string | readonly unknown[] | Named | null | undefined>();

  /** Taken, with the mouse or with Enter: what held the link —a menu, a window— closes. */
  readonly followed = output<void>();

  private readonly target = computed<string | readonly unknown[] | UrlTree | null>(() => {
    const link = this.appRecordLink();
    if (isDestination(link)) return this.destinations.canOpen(link) ? this.destinations.link(link) : null;
    if (!link || (Array.isArray(link) && link.some((part) => part === null || part === undefined || part === ''))) return null;
    const path = typeof link === 'string' ? link : link.map(String).join('/').replace(/\/+/g, '/');
    const match = resolveRoute(pathWithoutOrganization(path.split('?')[0]));
    // An address no screen answers is left as it is: hiding it would hide a broken link.
    if (match && !canAccess(this.auth, match.entry.access)) return null;
    // As plain text, `RouterLink` writes the `?` into the path and nothing matches.
    return typeof link === 'string' && /[?#]/.test(link) ? this.router.parseUrl(link) : link;
  });

  constructor() {
    effect(() => {
      const target = this.target();
      this.link.routerLink = isParts(target) ? [...target] : target;
      // `RouterLink` computes its address when an input changes; set from here, it has to be told.
      this.link.ngOnChanges({});
    });
  }

  protected follow(): void {
    if (this.target() !== null) this.followed.emit();
  }

  /** Only inside such a row: elsewhere the page still hears the press, and closes what was open. */
  protected claim(event: Event): void {
    if (this.target() !== null && this.host.closest('tr[tabindex], li[tabindex]')) event.stopPropagation();
  }
}

const isParts = (target: string | readonly unknown[] | UrlTree | null): target is readonly unknown[] => Array.isArray(target);

/** `{ type, id }`: neither an address nor its parts. */
const isDestination = (link: string | readonly unknown[] | Named | null | undefined): link is Named =>
  !!link && typeof link === 'object' && !Array.isArray(link);
