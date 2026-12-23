import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable, catchError, distinctUntilChanged, map, of, startWith, switchMap, tap, timer } from 'rxjs';
import { ConnectivityService } from '../../../core/connectivity.service';
import { PosApiService } from '../../../core/pos-api.service';
import { BuyerState, answeredState, bareTaxId } from '../../../domain/buyer-state';
import { OfflineTillStore } from '../../../state/offline-till.store';

/** Typing settles before anybody is asked. */
const TYPING_MS = 350;
/** The shortest number any registry lists: less is still being typed. */
const SHORTEST_NUMBER = 8;

interface Question {
  country: string;
  taxId: string;
  offline: boolean;
}

/**
 * Whose number the buyer gave, under the field it is typed in (ADR-0034): said while they are still
 * at the counter with their document in hand. Asked of the server, or of what the till keeps when it
 * is cut off. It never stops a sale.
 */
@Component({
  selector: 'pos-buyer-state',
  standalone: true,
  imports: [TranslateModule],
  template: `
    <!-- Always in the page, so whoever listens instead of reading is told when the answer arrives. -->
    <div role="status" aria-live="polite" data-testid="pos-buyer-state">
      @if (state(); as s) {
        <p [class]="'buyer buyer--' + s.tone">
          @if (s.registeredName; as registered) {
            <strong>{{ registered }}</strong>
          }
          {{ s.key | translate: params() }}
        </p>
      }
    </div>
  `,
  styles: [
    `
      .buyer {
        margin: 0;
        padding: 0 14px 8px;
        font-size: 0.85rem;
        color: var(--pos-muted);
        overflow-wrap: anywhere;
      }
      .buyer strong {
        display: block;
        color: var(--pos-text);
      }
      .buyer--warning {
        color: var(--pos-warning);
      }
      .buyer--danger {
        color: var(--pos-danger);
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuyerStateComponent {
  readonly taxId = input.required<string>();
  /** The company's country, whose registry is asked. */
  readonly country = input.required<string | null>();
  /** The name the number is registered to, as soon as it is known. */
  readonly named = output<string>();

  private readonly api = inject(PosApiService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly format = inject(FormatService);
  private readonly offline = inject(OfflineTillStore);

  private readonly question = computed<Question | null>(
    () => {
      const taxId = bareTaxId(this.taxId());
      const country = this.country();
      return country && taxId.length >= SHORTEST_NUMBER ? { country, taxId, offline: this.connectivity.offline() } : null;
    },
    { equal: (a, b) => a?.taxId === b?.taxId && a?.country === b?.country && a?.offline === b?.offline },
  );

  protected readonly state = toSignal(
    toObservable(this.question).pipe(
      distinctUntilChanged(),
      // What was said of the number before goes at once: beside another number it would be a lie.
      switchMap((question) =>
        question
          ? timer(TYPING_MS).pipe(
              switchMap(() => this.ask(question)),
              tap((state) => state?.registeredName && this.named.emit(state.registeredName)),
              startWith(null),
            )
          : of(null),
      ),
    ),
    { initialValue: null },
  );

  protected readonly params = computed(() => this.format.localizeParams(this.state()?.params));

  private ask({ country, taxId, offline }: Question): Observable<BuyerState | null> {
    if (offline) return of(this.offline.buyerState(taxId));
    return this.api.taxpayer(country, taxId).pipe(
      this.connectivity.watch(),
      map(answeredState),
      // Refused, as for a country with no registry: nothing to say. With nobody there the till is now
      // cut off, and that is another question.
      catchError(() => of(null)),
    );
  }
}
