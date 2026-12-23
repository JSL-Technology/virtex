import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Observable, catchError, distinctUntilChanged, of, startWith, switchMap, timer } from 'rxjs';
import type { TaxpayerAnswer, TaxpayerStatus } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { TaxpayersService } from '../../../core/api/taxpayers.service';
import { VxBadgeComponent, VxTone } from '../badge';

/** Typing settles before the registry is asked. */
const TYPING_MS = 350;
/** The shortest number any registry lists: less is still being typed. */
const SHORTEST_NUMBER = 8;

/** What each state is called and how much it should worry, wherever a taxpayer is shown. */
export const TAXPAYER_STATE: Record<TaxpayerStatus | 'NOT_LISTED' | 'INVALID', { labelKey: string; tone: VxTone }> = {
  ACTIVE: { labelKey: 'taxpayer_registry.status.active', tone: 'ok' },
  SUSPENDED: { labelKey: 'taxpayer_registry.status.suspended', tone: 'warning' },
  TEMPORARY_CLOSURE: { labelKey: 'taxpayer_registry.status.temporary_closure', tone: 'warning' },
  DEREGISTERED: { labelKey: 'taxpayer_registry.status.deregistered', tone: 'danger' },
  ANNULLED: { labelKey: 'taxpayer_registry.status.annulled', tone: 'danger' },
  REJECTED: { labelKey: 'taxpayer_registry.status.rejected', tone: 'danger' },
  NOT_LISTED: { labelKey: 'taxpayer_registry.status.unlisted', tone: 'warning' },
  INVALID: { labelKey: 'taxpayer_registry.status.invalid', tone: 'danger' },
};

/**
 * Whose a number is, beside the field it is typed in (ADR-0034).
 *
 * It asks when the typing stops, says who the authority has it registered to and in what state, and
 * offers the registered name so nobody types it. It never stops anything: the registry is a copy and
 * may be days old, which is why it always says of when. Where there is nobody to ask —another
 * country, a passport, a registry not in force— it shows nothing at all.
 */
@Component({
  selector: 'app-taxpayer-state',
  standalone: true,
  imports: [TranslateModule, VxBadgeComponent, ...FORMAT_PIPES],
  templateUrl: './taxpayer-state.component.html',
  styleUrls: ['./taxpayer-state.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxpayerStateComponent {
  readonly taxId = input<string | null | undefined>('');
  /** The document the number is of; none where the form does not ask for it. */
  readonly documentType = input<string | null | undefined>(null);
  /** Whose number it is; the company's own country when the form does not say. */
  readonly country = input<string | null | undefined>(null);
  /** The name as the form has it, to offer the registered one when it is another. */
  readonly name = input<string | null | undefined>('');
  /** An answer somebody already has: shown as it is, and nothing is asked. */
  readonly known = input<TaxpayerAnswer | null | undefined>(undefined);

  /** The company says its own number, and there is nobody else to be careful with. */
  readonly own = input(false);

  readonly nameChosen = output<string>();

  private readonly taxpayers = inject(TaxpayersService);
  private readonly pack = inject(CountryPackService).pack;

  /** The number to ask about, or null when there is nobody to ask. */
  private readonly asked = computed(() => {
    const pack = this.pack();
    const registry = pack?.taxpayerRegistry;
    if (this.known() !== undefined || !pack || !registry) return null;
    const documentType = this.documentType();
    if ((this.country() || pack.countryCode).toUpperCase() !== pack.countryCode || (documentType && !registry.documentTypes.includes(documentType))) return null;
    const taxId = (this.taxId() ?? '').replace(/[\s.-]/g, '');
    return taxId.length >= SHORTEST_NUMBER ? `${pack.countryCode}/${taxId}` : null;
  });

  private readonly looked = toSignal(
    toObservable(this.asked).pipe(
      distinctUntilChanged(),
      // The answer about the number before goes at once: beside another number it would be a lie.
      switchMap((asked): Observable<TaxpayerAnswer | null> => {
        if (!asked) return of(null);
        const [country, taxId] = asked.split('/');
        return timer(TYPING_MS).pipe(
          switchMap(() => this.taxpayers.lookup(country, taxId)),
          catchError(() => of(null)),
          startWith(null),
        );
      }),
    ),
    { initialValue: null },
  );

  protected readonly answer = computed(() => {
    const answer = this.known() !== undefined ? this.known() : this.looked();
    return !answer || answer.outcome === 'UNAVAILABLE' ? null : answer;
  });

  protected readonly state = computed(() => {
    const answer = this.answer();
    if (!answer || answer.outcome === 'UNAVAILABLE') return null;
    return TAXPAYER_STATE[answer.outcome === 'REGISTERED' ? (answer.taxpayer?.status ?? 'ACTIVE') : answer.outcome];
  });

  /** What the answer means for whoever is typing the number; null when it is what one expects. */
  protected readonly noteKey = computed(() => {
    const answer = this.answer();
    if (answer?.outcome === 'NOT_LISTED') return this.own() ? 'taxpayer_registry.card.own_not_listed' : 'taxpayer_registry.card.not_listed';
    if (answer?.outcome === 'INVALID') return 'taxpayer_registry.card.invalid';
    if (!answer || answer.concern === 'none') return null;
    return this.own() ? 'taxpayer_registry.card.own_not_active' : 'taxpayer_registry.card.not_active';
  });

  /** The registered name, when the form has another one. */
  protected readonly offered = computed(() => {
    const registered = this.answer()?.taxpayer?.legalName;
    return registered && comparable(registered) !== comparable(this.name() ?? '') ? registered : null;
  });
}

function comparable(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
