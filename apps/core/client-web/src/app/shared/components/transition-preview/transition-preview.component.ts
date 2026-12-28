import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';

import { LucideAngularModule, Check, X, AlertTriangle } from 'lucide-angular';
import { Consent, LedgerEffect, Precondition, SequenceEffect, StockEffect, TransitionPreview, WindowedId } from '@virtex/shared/types';
import { ConsentDirective } from '@virtex/shared/ui-consent';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule, FORMAT_PIPES, FormatService, wordCitedParams } from '@virtex/shared/ui-i18n';
import { OpensDirective } from '../record-link/opens.directive';

/**
 * What a business transition would do, shown before it does it.
 *
 * ## Why the ledger entry is the centrepiece
 *
 * The person pressing "Emitir" is accountable for the numbers. Showing the debits and credits that
 * the document will post is what lets them accept responsibility for it — and it teaches the
 * accounting of their own business while they work, which no amount of documentation does.
 *
 * ## Why a failed precondition carries a link
 *
 * "The period is closed" without a way to open it is a more detailed way of saying no. Every
 * blocking condition that has an unambiguous destination offers it, to whoever can open it; the ones
 * that do not say so by offering nothing, rather than by guessing.
 */
@Component({
  selector: 'app-transition-preview',
  standalone: true,
  imports: [CommonModule, ConsentDirective, OpensDirective, TranslateModule, LucideAngularModule, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transition-preview.component.html',
  styleUrls: ['./transition-preview.component.scss'],
})
export class TransitionPreviewComponent<A extends WindowedId> {
  /** What confirming agrees to: the button gives the proof the request asks for. */
  readonly action = input.required<A>();
  readonly preview = input.required<TransitionPreview>();
  readonly busy = input(false);
  readonly confirmLabelKey = input('common.confirm');

  readonly confirmed = output<Consent<A>>();
  readonly cancelled = output<void>();

  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);

  protected readonly PassIcon = Check;
  protected readonly FailIcon = X;
  protected readonly WarnIcon = AlertTriangle;

  protected readonly failed = computed(() =>
    this.preview().preconditions.filter((p) => p.status === 'failed'),
  );
  protected readonly passed = computed(() =>
    this.preview().preconditions.filter((p) => p.status === 'passed'),
  );

  protected readonly ledgers = computed(
    () => this.preview().effects.filter((e): e is LedgerEffect => e.kind === 'ledger'),
  );
  protected readonly stock = computed(
    () => this.preview().effects.filter((e): e is StockEffect => e.kind === 'stock'),
  );
  protected readonly sequences = computed(
    () => this.preview().effects.filter((e): e is SequenceEffect => e.kind === 'sequence'),
  );

  /**
   * A precondition's parameters as its sentence needs them: the messages it cites worded in the
   * reader's language — the reasons the authority's rules refuse the document, for one (QA-05) —
   * and quantities and dates as the reader writes them. Rendered raw, a list of reasons read
   * «[object Object]».
   */
  protected paramsOf(check: Precondition): Record<string, unknown> {
    const params = check.params ?? {};
    return this.format.localizeParams(wordCitedParams(this.translate, params, (inner) => this.format.localizeParams(inner)));
  }

  /**
   * An entry whose debits and credits differ is a bug in the posting, and the user is the last
   * person who should discover it after the fact. Shown, not hidden.
   */
  protected readonly unbalanced = computed(() =>
    this.ledgers().filter((l) => Math.abs(l.totalDebit - l.totalCredit) >= 0.005),
  );
}
