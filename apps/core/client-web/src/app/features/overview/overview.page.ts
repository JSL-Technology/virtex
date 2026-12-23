import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { composeKey, type OverviewActivity, type OverviewFigure, type UpcomingEvent } from '@virtex/shared/types';
import { FORMAT_PIPES, FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, RefreshCw } from 'lucide-angular';

import { NonePipe } from '../../core/http/reads/none.pipe';
import { refreshable } from '../../core/http/reads/refreshable';
import { ApprovalsInboxService } from '../../core/inbox/approvals-inbox.service';
import { InboxItem } from '../../core/inbox/inbox-item';
import { InboxPresenter } from '../../core/inbox/inbox-presenter.service';
import { ModuleInboxService } from '../../core/inbox/module-inbox.service';
import { CanOpenDirective } from '../../core/modules/can-open.directive';
import { OpenableScreens } from '../../core/modules/openable-screens.service';
import { AuthService } from '../../core/services/auth';
import { TabAware } from '../../core/tabs/tab.model';
import { ActiveOrganizationService } from '../../core/tenancy/active-organization.service';
import { VxBadgeComponent } from '../../shared/components/badge';
import { FigureComponent } from '../../shared/components/figure';
import { InboxListComponent } from '../../shared/components/gestures';
import { RecordLinkDirective } from '../../shared/components/record-link/record-link.directive';
import { ENTITY_VIEW, EVENT_VIEW, FIGURE_VIEW, OverviewService } from './overview.service';

/** How many waiting items the page lists before sending the reader to the whole inbox. */
export const WAITING_LIMIT = 6;

/**
 * The page everybody lands on: what waits for this person, what is coming, and the figures of the
 * documents they may read.
 *
 * It asks only for what is sent to anybody and filtered by the server — `/overview/*`, `/me/inbox`,
 * `/approvals/inbox` — so nobody starts the day with a rejection (auditoría V-21). The business
 * indicators, which are the whole company's and ask for `dashboard:view`, are a screen of Análisis;
 * they were embedded here whole, under the pending work, and made this the screen with the most
 * calls of the product (V-12).
 */
@Component({
  selector: 'app-overview-page',
  standalone: true,
  imports: [
    NgTemplateOutlet, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, NonePipe,
    CanOpenDirective, RecordLinkDirective, VxBadgeComponent, FigureComponent, InboxListComponent,
  ],
  templateUrl: './overview.page.html',
  styleUrls: ['./overview.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OverviewPage implements OnInit, TabAware {
  private readonly overview = inject(OverviewService);
  private readonly auth = inject(AuthService);
  private readonly screens = inject(OpenableScreens);
  private readonly approvals = inject(ApprovalsInboxService);
  private readonly modules = inject(ModuleInboxService);
  private readonly present = inject(InboxPresenter);
  private readonly tenancy = inject(ActiveOrganizationService);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);

  protected readonly RefreshIcon = RefreshCw;
  protected readonly skeletons = [0, 1, 2] as const;
  readonly today = new Date();

  readonly firstName = computed(() => this.auth.currentUser()?.firstName?.trim() || '');
  readonly greetingKey = computed(() => {
    const hour = new Date().getHours();
    return hour < 12 ? 'overview.greeting.morning' : hour < 19 ? 'overview.greeting.afternoon' : 'overview.greeting.evening';
  });

  readonly quickActions = computed(() => this.overview.quickActions());

  protected readonly decisions = refreshable(() => this.approvals.pending());
  protected readonly events = refreshable(() => this.overview.events());
  protected readonly figures = refreshable(() => this.overview.figures());
  protected readonly activity = refreshable(() => this.overview.activity());

  // ── Te espera ──────────────────────────────────────────────────────────────

  /** What this person can decide. What waits for somebody else is in the inbox, and is not theirs. */
  private readonly mine = computed(() => (this.decisions.value() ?? []).filter((decision) => decision.canDecide));

  readonly waitingTotal = computed(() => this.mine().length + this.modules.total());

  /** Decisions first — they block somebody else — then what has waited longest, whatever its module. */
  readonly waiting = computed<InboxItem[]>(() => {
    const inbox = this.tenancy.urlFor('/approvals');
    const decisions = this.mine().map((decision) => ({
      ...this.present.decision(decision),
      action: { labelKey: 'overview.waiting.decide', link: inbox },
    }));
    const stopped = this.modules
      .modules()
      .flatMap((module) => module.items.map((item, at) => ({ since: item.blockedSince, item: () => this.present.moduleItems(module)[at] })))
      .sort((a, b) => a.since.localeCompare(b.since))
      .slice(0, WAITING_LIMIT)
      .map((one) => one.item());
    return [...decisions, ...stopped].slice(0, WAITING_LIMIT);
  });

  readonly waitingState = computed<'loading' | 'ready'>(() => {
    if (this.waiting().length) return 'ready';
    return this.decisions.state() === 'loading' || (this.modules.isLoading() && !this.modules.known()) ? 'loading' : 'ready';
  });

  /** Something could not be counted: the list may be short, and saying «nothing» would be a guess. */
  readonly waitingIncomplete = computed(() => !this.modules.complete());

  // ── Cifras, vencimientos y actividad ───────────────────────────────────────

  readonly figureCards = computed(() => (this.figures.value() ?? []).map((figure) => this.figureCard(figure)));
  readonly eventRows = computed(() => (this.events.value() ?? []).map((event) => this.eventRow(event)));
  readonly activityRows = computed(() => (this.activity.value() ?? []).map((row) => this.activityRow(row)));

  ngOnInit(): void {
    this.refresh();
  }

  /** The tab is kept alive while another is in front; what it shows is asked again on return. */
  onTabActivated(): void {
    this.refresh();
  }

  refresh(): void {
    void this.modules.refresh();
    for (const panel of [this.decisions, this.events, this.figures, this.activity]) panel.load();
  }

  private figureCard(figure: OverviewFigure) {
    const view = FIGURE_VIEW[figure.id];
    return {
      id: figure.id,
      labelKey: view.labelKey,
      value: figure.id === 'SALES_TODAY' || figure.id === 'RECEIVABLES' ? this.format.money(figure.value, figure.currencyCode) : this.format.number(figure.value, '1.0-0'),
      change: figure.change,
      changeKey: view.changeKey ?? null,
      note: view.detailKey && figure.detail ? (this.translate.instant(view.detailKey, { count: figure.detail }) as string) : null,
      link: this.screens.first(view.sources),
    };
  }

  private eventRow(event: UpcomingEvent) {
    const view = EVENT_VIEW[event.kind];
    // A period is named by its month, which every language has; its stored name is in Spanish.
    const reference = event.kind === 'PERIOD_CLOSE' ? this.format.date(event.date, 'monthYear', { dateOnly: true }) : event.reference;
    return {
      ...event,
      icon: view.icon,
      tone: view.tone,
      title: this.sentence(composeKey('overview.events.item', event.kind), reference),
      kindKey: composeKey('overview.events.kind', event.kind),
      day: this.format.date(event.date, 'dayMonth', { dateOnly: true }),
      link: this.tenancy.urlFor(view.document(event.documentId)),
    };
  }

  private activityRow(row: OverviewActivity) {
    const view = ENTITY_VIEW[row.entity];
    return {
      ...row,
      icon: view.icon,
      title: this.sentence(composeKey('overview.activity.item', row.entity, row.action), row.reference),
      when: this.format.relativeTime(row.timestamp),
      link: this.tenancy.urlFor(row.action === 'DELETE' ? view.list : view.record(row.entityId)),
    };
  }

  /** A document with no number of its own — a draft, a contact — says so instead of leaving a gap. */
  private sentence(key: string, reference: string | null): string {
    return this.translate.instant(key, { reference: reference ?? this.translate.instant('overview.activity.no_reference') });
  }
}
