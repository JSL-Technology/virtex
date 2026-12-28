import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { ChevronLeft, ChevronRight, LucideAngularModule } from 'lucide-angular';

/** The document before this one and the one after, without going back to the list. */
@Component({
  selector: 'app-document-arrows',
  standalone: true,
  imports: [LucideAngularModule, TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="arrows" role="group" [attr.aria-label]="'invoices.invoice_toolbar.records' | translate">
      <button type="button" class="icon-button" [disabled]="!hasPrevious()" (click)="moved.emit('prev')"
        [title]="'invoices.invoice_toolbar.previous' | translate" [attr.aria-label]="'invoices.invoice_toolbar.previous' | translate">
        <lucide-icon [img]="PreviousIcon" size="18" aria-hidden="true"></lucide-icon>
      </button>
      <button type="button" class="icon-button" [disabled]="!hasNext()" (click)="moved.emit('next')"
        [title]="'invoices.invoice_toolbar.go_next' | translate" [attr.aria-label]="'invoices.invoice_toolbar.go_next' | translate">
        <lucide-icon [img]="NextIcon" size="18" aria-hidden="true"></lucide-icon>
      </button>
    </div>
  `,
  styles: '.arrows { display: inline-flex; gap: var(--space-1); }',
})
export class DocumentArrowsComponent {
  /** Whether there is a document that way; the arrow is disabled when not (QA R3-B04). */
  readonly hasPrevious = input(false);
  readonly hasNext = input(false);
  readonly moved = output<'prev' | 'next'>();

  protected readonly PreviousIcon = ChevronLeft;
  protected readonly NextIcon = ChevronRight;
}
