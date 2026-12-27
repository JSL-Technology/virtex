import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, ShieldCheck, TriangleAlert } from 'lucide-angular';
import { NotificationService } from '../../../core/services/notification';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { VxErrorStateComponent, VxSpinnerComponent } from '../../../shared/components/feedback';
import { NoticeShellComponent } from '../../../shared/components/gestures';
import { McpConsentInfo, McpService } from './mcp.service';
import { refreshable } from '../../../core/http/reads/refreshable';

const PARAMS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'scope', 'state'] as const;

/**
 * An external AI agent asks to act in Virtex as the signed-in person, in the company they are in.
 * The page says which agent, where it will send them back, and what it may do — read, and propose
 * drafts that the person confirms here — and nothing is granted until they say yes.
 */
@Component({
  selector: 'app-mcp-consent-page',
  standalone: true,
  imports: [TranslatePipe, LucideAngularModule, NoticeShellComponent, RouterLink, VxErrorStateComponent, VxSpinnerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (info(); as i) {
      <vx-notice-shell [icon]="ShieldIcon" [title]="'ai.mcp.consent_title' | translate: { client: i.clientName }">
        <p>{{ 'ai.mcp.consent_intro' | translate }}</p>
        <ul class="mcp-consent__scopes">
          @for (scope of i.scopes; track scope) {
            <li>{{ (scope === 'erp:draft' ? 'ai.mcp.scope.draft' : 'ai.mcp.scope.read') | translate }}</li>
          }
        </ul>
        <p class="banner-warning">
          <lucide-icon [img]="WarnIcon" size="16" aria-hidden="true"></lucide-icon>
          {{ 'ai.mcp.consent_return' | translate: { host: i.redirectHost } }}
        </p>
        <ng-container noticeActions>
          <button type="button" class="primary-button" [disabled]="busy()" (click)="decide(true)">{{ 'ai.mcp.allow' | translate }}</button>
          <button type="button" class="secondary-button" [disabled]="busy()" (click)="decide(false)">{{ 'ai.mcp.deny' | translate }}</button>
        </ng-container>
      </vx-notice-shell>
    } @else {
      <vx-notice-shell [icon]="invalid() ? WarnIcon : ShieldIcon" [tone]="invalid() ? 'danger' : 'info'" titleKey="page_titles.mcp_consent">
        @if (invalid()) {
          <p role="alert">{{ 'ai.mcp.invalid_request' | translate }}</p>
        } @else if (unread()) {
          <vx-error-state (retry)="infoRead.load()" />
        } @else {
          <vx-spinner [withLabel]="true" />
        }
        @if (invalid() || unread()) {
          <a noticeActions class="secondary-button" [routerLink]="home()">{{ 'unauthorized.back_dashboard' | translate }}</a>
        }
      </vx-notice-shell>
    }
  `,
  styles: [
    `.mcp-consent__scopes { margin: 0 auto; padding-left: var(--space-5); text-align: left; color: var(--content-primary); }`,
  ],
})
export class McpConsentPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(McpService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);

  protected readonly infoRead = refreshable(() => this.api.consentInfo(this.params));
  readonly info = computed<McpConsentInfo | null>(() => this.infoRead.value() ?? null);
  /** The request itself is wrong or has expired: asking again gives the same answer. */
  readonly invalid = computed(() => (this.infoRead.reason() as HttpErrorResponse | null)?.status === 400);
  /** It could not be read: no connection, or no access to the assistant. Not the same as invalid. */
  readonly unread = computed(() => this.infoRead.state() === 'failed' && !this.invalid());
  readonly busy = signal(false);
  protected readonly home = computed(() => this.organization.urlFor('/overview'));
  protected readonly ShieldIcon = ShieldCheck;
  protected readonly WarnIcon = TriangleAlert;
  private params: Record<string, string> = {};

  ngOnInit(): void {
    const query = this.route.snapshot.queryParamMap;
    for (const key of PARAMS) {
      const value = query.get(key);
      if (value !== null) this.params[key] = value;
    }
    this.infoRead.load();
  }

  decide(approve: boolean): void {
    this.busy.set(true);
    this.api.consent(this.params, approve).subscribe({
      // Back to the agent, with its code (or the refusal). The address was checked against the
      // agent's registration on the server before it was ever offered here.
      next: ({ redirect }) => window.location.assign(redirect),
      error: (err) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'ai.mcp.invalid_request');
      },
    });
  }
}
