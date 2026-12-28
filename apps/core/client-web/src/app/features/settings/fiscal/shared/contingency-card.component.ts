import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FORMAT_PIPES, FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../../core/services/auth';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';
import { Contingency, ContingencyOverview, FiscalContingencyService } from '../../data/fiscal-contingency.service';
import { FiscalDocumentTypeView } from '../../data/fiscal-settings.service';
import { ContingencyDeclareDialogComponent } from './contingency-declare-dialog.component';
import { ContingencyDocumentsComponent } from './contingency-documents.component';
import { ContingencyEndDialogComponent } from './contingency-end-dialog.component';
import { refreshable } from '../../../../core/http/reads/refreshable';

/**
 * The contingencies the company declared because it could not issue electronic documents (R-03).
 *
 * The server refused every paper document outside one and told the person to register it, and no
 * screen did. The card records the declaration made at the authority's portal, says until when it
 * covers paper documents, records its end, and shows which of those documents still wait for the
 * electronic one that replaces them and how long is left to send it.
 */
@Component({
  selector: 'vx-contingency-card',
  standalone: true,
  imports: [
    NonePipe,
    TranslateModule,
    ...FORMAT_PIPES,
    VxBadgeComponent,
    HasPermissionDirective,
    ContingencyDeclareDialogComponent,
    ContingencyDocumentsComponent,
    ContingencyEndDialogComponent,
  ],
  templateUrl: './contingency-card.component.html',
  styleUrls: ['./contingency-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContingencyCardComponent implements OnInit {
  private readonly api = inject(FiscalContingencyService);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly format = inject(FormatService);

  /** The market's document types, for the names of what was issued on paper. */
  readonly documentTypes = input<FiscalDocumentTypeView[]>([]);
  /** What the company may issue changed: whatever shows it should be read again. */
  readonly changed = output<void>();

  protected readonly overviewRead = refreshable(() => this.api.overview(), { answered: (overview) => this.openWhatWaits(overview) });
  protected readonly overview = computed<ContingencyOverview | null>(() => this.overviewRead.value() ?? null);
  private opened = false;
  protected readonly regime = computed(() => this.overview()?.regime ?? null);
  /** A company that issues nothing electronic has nothing to declare; one that did keeps its record. */
  protected readonly applies = computed(() => !!this.regime() && (this.regime()?.issuesElectronically || (this.overview()?.contingencies.length ?? 0) > 0));
  protected readonly open = computed(() => this.overview()?.contingencies.find((contingency) => !contingency.endedAt) ?? null);
  protected readonly ended = computed(() => (this.overview()?.contingencies ?? []).filter((contingency) => contingency.endedAt));

  protected readonly dialog = signal<'declare' | 'end' | null>(null);
  /** The contingency whose documents are on screen. */
  protected readonly shownId = signal<string | null>(null);
  protected readonly shown = computed(() => this.overview()?.contingencies.find((contingency) => contingency.id === this.shownId()) ?? null);

  ngOnInit(): void {
    if (!this.auth.hasPermissions(['invoices:view'])) return;
    this.overviewRead.load();
  }

  /** On arriving, so a term that is running out is not behind a click; never again over what is being read. */
  private openWhatWaits(overview: ContingencyOverview): void {
    if (this.opened) return;
    this.opened = true;
    const waiting = overview.contingencies.filter((contingency) => this.owes(contingency));
    this.shownId.set(waiting[waiting.length - 1]?.id ?? null);
  }

  /** Ended, with paper documents whose replacement nobody issued or the authority did not take. */
  protected owes(contingency: Contingency): boolean {
    return !!contingency.endedAt && contingency.pending + contingency.attention > 0;
  }

  protected complete(contingency: Contingency): boolean {
    return contingency.documents > 0 && contingency.replaced === contingency.documents;
  }

  protected overdue(contingency: Contingency): boolean {
    return !!contingency.replacementDeadline && !this.complete(contingency) && contingency.documents > 0 && Date.now() > new Date(contingency.replacementDeadline).getTime();
  }

  protected toggle(contingency: Contingency): void {
    this.shownId.update((id) => (id === contingency.id ? null : contingency.id));
  }

  protected onDeclared(contingency: Contingency): void {
    this.dialog.set(null);
    this.notifications.showSuccess('settings.fiscal.contingency.declared', { date: this.format.date(contingency.expiresAt, 'dateTime') });
    this.overviewRead.load();
    this.changed.emit();
  }

  protected onEnded(contingency: Contingency): void {
    this.dialog.set(null);
    if (contingency.documents > 0) {
      this.notifications.showSuccess('settings.fiscal.contingency.ended', { date: this.format.date(contingency.replacementDeadline ?? '', 'dateTime') });
      this.shownId.set(contingency.id);
    } else {
      this.notifications.showSuccess('settings.fiscal.contingency.ended_nothing');
    }
    this.overviewRead.load();
    this.changed.emit();
  }
}
