import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import { OfflineSignerService } from '../../../core/offline-signer.service';
import { ToastService } from '../../../core/toast.service';
import { OfflineTillStore } from '../../../state/offline-till.store';
import { TillStore } from '../../../state/till.store';

/** How often a device waiting for something asks again while its panel is open. */
const ASK_EVERY_MS = 15_000;

/**
 * Whether this device can issue electronic documents without the server (R-05), and what is missing
 * when it cannot: a supervisor asks for it here, an administrator approves it in the back office
 * after comparing the code both screens show, and this panel says when it is done.
 *
 * Nothing at all is shown where the company has not turned it on.
 */
@Component({
  selector: 'pos-offline-signing-panel',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown()) {
      <section class="panel" aria-labelledby="pos-signing-title" data-testid="pos-signing">
        <h3 id="pos-signing-title">{{ 'pos.signing.title' | translate }}</h3>
        @switch (signer.status()) {
          @case ('UNSUPPORTED') {
            <p>{{ 'pos.signing.unsupported' | translate }}</p>
          }
          @case ('NONE') {
            <p>{{ (auth.canSupervise() ? 'pos.signing.none' : 'pos.signing.none_ask') | translate }}</p>
          }
          @case ('PENDING') {
            <p>{{ 'pos.signing.pending' | translate: { date: (device()?.requestedAt | vxDate: 'dateTime') } }}</p>
            <p class="code" data-testid="pos-signing-code">{{ device()?.verificationCode }}</p>
            <p class="muted">{{ 'pos.signing.pending_help' | translate }}</p>
          }
          @case ('REVOKED') {
            <p role="alert">{{ 'pos.signing.revoked' | translate: { date: (device()?.revokedAt | vxDate: 'dateTime') } }}</p>
            @if (device()?.revokeReason; as reason) {
              <p class="muted">{{ 'pos.signing.revoked_reason' | translate: { reason } }}</p>
            }
            @if (!auth.canSupervise()) {
              <p class="muted">{{ 'pos.signing.none_ask' | translate }}</p>
            }
          }
          @case ('AUTHORIZED') {
            @if (offline.signsUntil(); as until) {
              <p class="ready">{{ 'pos.signing.ready' | translate: { date: (until | vxDate: 'dateTime') } }}</p>
              <dl>
                <div>
                  <dt>{{ 'pos.signing.consumer_left' | translate }}</dt>
                  <dd>{{ left().consumer }}</dd>
                </div>
                <div>
                  <dt>{{ 'pos.signing.taxpayer_left' | translate }}</dt>
                  <dd>{{ left().taxpayer }}</dd>
                </div>
              </dl>
              <p class="muted">{{ 'pos.signing.ready_help' | translate }}</p>
            } @else if (signer.problem(); as problem) {
              <p role="alert">{{ problem.key | translate: problem.params }}</p>
            } @else {
              <p>{{ (till.shiftReady() ? 'pos.signing.preparing' : 'pos.signing.needs_shift') | translate }}</p>
            }
          }
        }
        @if (auth.canSupervise() && (signer.status() === 'NONE' || signer.status() === 'REVOKED')) {
          <button type="button" class="btn" [disabled]="asking()" (click)="ask()" data-testid="pos-signing-request">
            {{ (asking() ? 'pos.signing.requesting' : 'pos.signing.request') | translate }}
          </button>
        }
      </section>
    }
  `,
  styles: [
    `
      .panel {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
        margin-top: 16px;
        padding: 14px;
        border: 1px solid var(--pos-border);
        border-radius: var(--pos-radius);
      }
      h3 {
        margin: 0;
        font-size: 1rem;
      }
      p {
        margin: 0;
      }
      .muted {
        color: var(--pos-muted);
        font-size: 0.9rem;
      }
      .ready {
        color: var(--pos-success);
        font-weight: 600;
      }
      .code {
        font: 700 1.35rem/1.4 ui-monospace, Menlo, Consolas, monospace;
        letter-spacing: 1px;
        user-select: all;
      }
      dl {
        display: grid;
        gap: 4px;
        width: 100%;
        margin: 0;
      }
      dl div {
        display: flex;
        justify-content: space-between;
      }
      dt {
        color: var(--pos-muted);
      }
      dd {
        margin: 0;
        font-weight: 600;
      }
    `,
  ],
})
export class OfflineSigningPanelComponent implements OnInit {
  protected readonly till = inject(TillStore);
  protected readonly offline = inject(OfflineTillStore);
  protected readonly signer = inject(OfflineSignerService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  protected readonly asking = signal(false);
  protected readonly shown = computed(() => !['UNKNOWN', 'OFF'].includes(this.signer.status()));
  protected readonly device = computed(() => this.signer.state()?.device ?? null);
  /** How many of each document it can still issue. */
  protected readonly left = computed(() => {
    const types = this.signer.authorization()?.documentTypes;
    const numbers = this.offline.holding()?.numbers ?? [];
    const count = (type: string | null | undefined) => numbers.filter((number) => number.electronic && number.documentType === type).length;
    return { consumer: count(types?.consumer), taxpayer: count(types?.taxpayer) };
  });
  /** Somebody or something else has to act before this device can sign. */
  private readonly waiting = computed(() => this.signer.status() === 'PENDING' || (this.signer.status() === 'AUTHORIZED' && !this.offline.signsUntil()));

  constructor() {
    const timer = setInterval(() => {
      if (this.waiting()) void this.check();
    }, ASK_EVERY_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void {
    void this.check();
  }

  protected ask(): void {
    if (this.asking()) return;
    this.asking.set(true);
    void this.signer
      .request()
      .catch((error: unknown) => this.toast.error(this.till.errorKey(error, 'pos.signing.request_failed'), this.till.errorParams(error)))
      .finally(() => this.asking.set(false));
  }

  /** Where the device stands now; the moment it can sign, the numbers it signs under are asked for. */
  private async check(): Promise<void> {
    const could = this.offline.signsUntil() !== null;
    await this.signer.refresh(this.till.shiftReady());
    if (!could && this.offline.signsUntil()) await this.offline.prepare(true);
  }
}
