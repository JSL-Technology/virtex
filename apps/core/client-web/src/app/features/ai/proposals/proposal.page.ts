import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, TriangleAlert } from 'lucide-angular';
import { composeKey } from '@virtex/shared/types';
import { NotificationService } from '../../../core/services/notification';
import { DocumentShellComponent, DocumentTone } from '../../../shared/components/gestures';
import { CopilotApiService, CopilotProposal } from '../copilot/copilot-api.service';
import { DraftFiguresComponent } from './draft-figures.component';
import { RecordLinkDirective } from '../../../shared/components/record-link';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * A draft proposed for the person — by an external agent over MCP, or in the assistant — to review
 * and confirm. Confirming creates it as a draft (never posted, never sent); the record says it was
 * proposed by an agent.
 */
@Component({
  selector: 'app-proposal-page',
  standalone: true,
  imports: [RecordLinkDirective, TranslatePipe, LucideAngularModule, DocumentShellComponent, DraftFiguresComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- A document window like every other: its header, its state, its loading and its error. -->
    <vx-document-shell
      [title]="proposal() ? (k('ai.copilot.proposal', proposal()!.tool) | translate) : ('page_titles.ai_proposal' | translate)"
      [subtitle]="proposal()?.summary ?? null"
      [statusKey]="proposal() ? k('ai.copilot.proposal_status', proposal()!.status) : null"
      [statusTone]="tone()"
      [read]="proposalRead"
    >
    <section class="proposal card">
      @if (proposal(); as p) {
        @if (p.channel === 'MCP' || p.afterExternalText) {
          <p class="proposal__warning" role="note">
            <lucide-icon [img]="WarnIcon" size="14" aria-hidden="true"></lucide-icon>
            {{ (p.channel === 'MCP' ? 'ai.mcp.proposal_from_agent' : 'ai.copilot.after_external_text') | translate }}
          </p>
        }
        <app-draft-figures [preview]="p.preview" />
        @switch (p.status) {
          @case ('PROPOSED') {
            <div class="proposal__actions">
              <button type="button" class="primary-button" [disabled]="busy()" (click)="decide('confirm')">{{ 'ai.copilot.confirm' | translate }}</button>
              <button type="button" class="secondary-button" [disabled]="busy()" (click)="decide('reject')">{{ 'ai.copilot.discard' | translate }}</button>
            </div>
          }
          @case ('CONFIRMED') {
            @if (p.result; as created) {
              <a [appRecordLink]="created.destination">{{ 'ai.copilot.open_draft' | translate: { number: created.label } }}</a>
            }
          }
          @default {
            <p>{{ k('ai.copilot.proposal_status', p.status) | translate }}</p>
          }
        }
      }
    </section>
    </vx-document-shell>
  `,
  styles: [
    `.proposal { max-width: 44rem; padding: var(--space-5); display: flex; flex-direction: column; gap: var(--space-3); }
     .proposal__warning { display: flex; gap: var(--space-1); color: var(--warning-text); font-size: var(--text-sm); margin: 0; }
     .proposal__actions { display: flex; gap: var(--space-2); }`,
  ],
})
export class ProposalPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(CopilotApiService);
  private readonly notifications = inject(NotificationService);

  protected readonly proposalRead = refreshable(() => this.api.proposal(this.route.snapshot.paramMap.get('id') ?? ''), {
    failed: 'ai.copilot.proposal_not_found',
  });
  readonly proposal = computed<CopilotProposal | null>(() => this.proposalRead.value() ?? null);
  readonly busy = signal(false);
  protected readonly WarnIcon = TriangleAlert;
  protected readonly k = composeKey;

  /** Waiting for a decision reads as a warning; confirmed as success; the rest as neutral. */
  readonly tone = computed<DocumentTone>(() => {
    const status = this.proposal()?.status;
    return status === 'PROPOSED' ? 'warning' : status === 'CONFIRMED' ? 'ok' : status === 'FAILED' ? 'danger' : 'neutral';
  });

  ngOnInit(): void {
    this.proposalRead.load();
  }

  decide(decision: 'confirm' | 'reject'): void {
    const current = this.proposal();
    if (!current) return;
    this.busy.set(true);
    (decision === 'confirm' ? this.api.confirm(current.id) : this.api.reject(current.id)).subscribe({
      next: (updated) => {
        this.busy.set(false);
        this.proposalRead.set(updated);
      },
      error: (err) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'ai.copilot.failed');
      },
    });
  }
}
