import { ChangeDetectionStrategy, Component, effect, inject, input, signal, computed } from '@angular/core';
import { AppLinkPipe } from '../../../core/tenancy/app-link.pipe';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, CheckCircle2, Circle, Sparkles } from 'lucide-angular';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { AiReport } from '../cashflow/cashflow.service';
import { CloseAssistantService, CloseAssistantView } from './close-assistant.service';
import { refreshable } from '../../../core/http/reads/refreshable';

const POLL_MS = 4000;
const pending = (status: string | undefined | null) => status === 'QUEUED' || status === 'RUNNING';

/**
 * The close, as a plan: the period's checklist in the order to work through it, what else in the
 * period deserves a look (findings nobody reviewed, bills waiting from e-mail), and — on request —
 * the plan written out by the AI from exactly those facts.
 */
@Component({
  selector: 'app-close-assistant',
  standalone: true,
  imports: [AppLinkPipe, RouterLink, TranslatePipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './close-assistant.component.html',
  styleUrl: './close-assistant.component.scss',
})
export class CloseAssistantComponent {
  private readonly api = inject(CloseAssistantService);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);

  readonly periodId = input<string | null>(null);
  private readonly viewRead = refreshable(() => this.api.view(this.periodId()!));
  readonly view = computed<CloseAssistantView | null>(() => this.viewRead.value() ?? null);
  private readonly planRead = refreshable(() => this.api.plan(this.periodId()!), { again: (plan) => pending(plan?.status) && POLL_MS });
  readonly plan = computed<AiReport | null>(() => this.planRead.value() ?? null);
  readonly requesting = signal(false);
  // Writing the plan is the assistant's: the permission, and a plan that includes it.
  readonly canWrite = this.auth.hasPermissions(['ai_reports:view']) && this.auth.hasFeature('ai_assistant');
  protected readonly DoneIcon = CheckCircle2;
  protected readonly TodoIcon = Circle;
  protected readonly AiIcon = Sparkles;
  protected readonly pending = pending;

  constructor() {
    effect(() => {
      this.viewRead.clear();
      this.planRead.clear();
      if (!this.periodId()) return;
      this.viewRead.load();
      if (this.canWrite) this.planRead.load();
    });
  }

  writePlan(): void {
    const periodId = this.periodId();
    if (!periodId) return;
    this.requesting.set(true);
    this.api.requestPlan(periodId).subscribe({
      next: (plan) => {
        this.requesting.set(false);
        this.planRead.set(plan);
      },
      error: (err) => {
        this.requesting.set(false);
        this.notifications.showHttpError(err, 'ai.close.plan_failed');
      },
    });
  }
}
