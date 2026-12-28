import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { CashCountLine } from '@virtex/shared/types';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { TillStore } from '../../../state/till.store';
import { CashCount, CashCountComponent } from './cash-count.component';
import { DialogComponent } from './dialog.component';

/**
 * The opening float counted note by note (doc 15, V5): what the cashier receives in the drawer.
 * Confirming hands the count back to the open-shift form, which opens the shift with its total.
 */
@Component({
  selector: 'pos-opening-count-dialog',
  standalone: true,
  imports: [TranslateModule, DialogComponent, CashCountComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.cash_count.opening_title'" [wide]="true" (closed)="closed.emit()">
      <p class="field-hint">{{ 'pos.cash_count.opening_hint' | translate }}</p>
      <pos-cash-count [currency]="till.currency()" [initial]="initial()" (changed)="count.set($event)" />
      <ng-container dialog-actions>
        <button type="button" class="btn" (click)="closed.emit()">
          {{ 'pos.cancel' | translate }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          [disabled]="!count().lines.length"
          (click)="confirmed.emit(count())"
          data-testid="pos-opening-count-confirm"
        >
          {{ 'pos.cash_count.use_count' | translate }}
        </button>
      </ng-container>
    </pos-dialog>
  `,
})
export class OpeningCountDialogComponent {
  protected readonly till = inject(TillStore);
  /** The count already made, to correct it. */
  readonly initial = input<readonly CashCountLine[]>([]);
  readonly confirmed = output<CashCount>();
  readonly closed = output<void>();
  protected readonly count = signal<CashCount>({ lines: [], total: 0 });
}
