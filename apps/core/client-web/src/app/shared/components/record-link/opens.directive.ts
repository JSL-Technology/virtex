import { Directive, computed, effect, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Destinations, type Named } from '../../../core/navigation/destinations.service';

/**
 * A link that DOES something —«Cobrar», «Configura los comprobantes», «Abrir»— to what the server names:
 *
 *     <a [appOpens]="check.remedy.destination">{{ check.remedy.labelKey | translate }}</a>
 *
 * Offered only to whoever can open it, like `appCanOpen`. For the NAME of a record, which stays for
 * everybody, use `[appRecordLink]`.
 */
@Directive({
  selector: 'a[appOpens]',
  standalone: true,
  hostDirectives: [RouterLink],
  host: { '(click)': 'followed.emit()', '[hidden]': '!target()', '[attr.aria-hidden]': 'target() ? null : "true"' },
})
export class OpensDirective {
  private readonly destinations = inject(Destinations);
  private readonly routerLink = inject(RouterLink, { self: true });

  readonly appOpens = input.required<Named | null | undefined>();

  /** Taken, with the mouse or with Enter: what held the link —a window— closes. */
  readonly followed = output<void>();

  protected readonly target = computed(() => {
    const destination = this.appOpens();
    return this.destinations.canOpen(destination) ? this.destinations.link(destination) : null;
  });

  constructor() {
    effect(() => {
      this.routerLink.routerLink = this.target();
      // `RouterLink` computes its address when an input changes; set from here, it has to be told.
      this.routerLink.ngOnChanges({});
    });
  }
}
