import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { FORMAT_PIPES, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { composeKey } from '@virtex/shared/types';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { AuthService } from '../../../core/services/auth';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { AgentRun, AgentsApiService, CopilotFeedbackReport, CopilotProposalEntry, ReplenishmentSettings } from './agents.service';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { OpensDirective, RecordLinkDirective } from '../../../shared/components/record-link';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * Admin › AI › Agents: the replenishment agent's settings, a run on request, and the log of
 * what every agent did and proposed — with the copilot's drafts and what became of each.
 *
 * An agent never commits the company: it writes drafts, or sends them into the approval flow the
 * company already has. This is where an administrator turns it on, bounds it, and checks its work.
 */
@Component({
  selector: 'app-ai-agents-panel',
  standalone: true,
  imports: [OpensDirective, RecordLinkDirective, NonePipe, VxNumberInputDirective, FormsModule, TranslatePipe, HasPermissionDirective, ...FORMAT_PIPES, ...VX_FORM_A11Y],
  templateUrl: './agents-panel.component.html',
  styleUrl: './agents-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiAgentsPanelComponent implements OnInit {
  private readonly api = inject(AgentsApiService);
  private readonly auth = inject(AuthService);
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);
  protected readonly k = composeKey;

  protected readonly settingsRead = refreshable(() => this.api.replenishmentSettings());
  readonly settings = computed<ReplenishmentSettings | null>(() => this.settingsRead.value() ?? null);
  protected readonly runsRead = refreshable(() => this.api.runs());
  readonly runs = computed<AgentRun[]>(() => this.runsRead.value() ?? []);
  protected readonly proposalsRead = refreshable(() => this.api.copilotProposals());
  readonly proposals = computed<CopilotProposalEntry[]>(() => this.proposalsRead.value() ?? []);
  protected readonly feedbackRead = refreshable(() => this.api.copilotFeedback());
  readonly feedback = computed<CopilotFeedbackReport | null>(() => this.feedbackRead.value() ?? null);
  readonly running = signal(false);
  /** Turning the agent on and bounding it is `ai_agents:manage`; reading what it did is not. */
  protected readonly canManage = computed(() => this.auth.hasPermissions(['ai_agents:manage']));

  /** The replenishment agent is a plan feature (`ai_agents`); the log of runs is not. */
  readonly agentsInPlan = this.auth.hasFeature('ai_agents');

  ngOnInit(): void {
    // Not asked of a plan without agents: the API answers 403 and the console says so.
    if (this.agentsInPlan) {
      this.settingsRead.load();
    }
    this.loadLog();
  }

  loadLog(): void {
    this.runsRead.load();
    this.proposalsRead.load();
    this.feedbackRead.load();
  }

  update(changes: Partial<ReplenishmentSettings>): void {
    this.api.updateReplenishment(changes).subscribe({
      next: (settings) => this.settingsRead.set(settings),
      error: (error) => this.notifications.showHttpError(error, 'ai.agents.save_failed'),
    });
  }

  setLimit(value: string | number | null): void {
    const amount = Number(value);
    this.update({ maxOrderAmount: value === '' || value === null || !(amount > 0) ? null : amount });
  }

  async runNow(): Promise<void> {
    const consent = await this.consequences.ask('run_replenishment', {}, this.settings()?.submitForApproval ? 'submits' : undefined);
    if (!consent) return;
    this.running.set(true);
    this.api.runReplenishment(consent).subscribe({
      next: (result) => {
        this.running.set(false);
        this.notifications.showSuccess('ai.agents.replenishment.ran', { count: result.orders.length });
        this.loadLog();
      },
      error: (error) => {
        this.running.set(false);
        this.notifications.showHttpError(error, 'ai.agents.replenishment.run_failed');
      },
    });
  }
}
