import { ConsentDirective } from '@virtex/shared/ui-consent';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Consent, composeKey } from '@virtex/shared/types';
import { TranslateService } from '@ngx-translate/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable } from 'rxjs';
import { NotificationService } from '../../../../core/services/notification';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { OfflineTillsService, SigningDevice, tillNameOf } from '../../data/offline-tills.service';

/** `refuse` a request, `revoke` an authorisation: one act on the server, two for whoever does it. */
export type DeviceAct = 'authorize' | 'refuse' | 'revoke' | 'retire';

/** What the server takes as a reason. */
const REASON = { min: 3, max: 255 };

/**
 * Lets a till sign for the company, stops it, or gives up the numbers it kept (R-05).
 *
 * Authorising says out loud what it grants and asks that the code be compared with the one on the
 * till: whoever approves a request they did not check could be approving someone else's device.
 * Stopping one says what stopping it does not undo, the hours it had already been given.
 */
@Component({
  selector: 'vx-offline-till-dialog',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxDialogComponent, ConsentDirective],
  templateUrl: './offline-till-dialog.component.html',
  styleUrls: ['./offline-till-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfflineTillDialogComponent {
  private readonly api = inject(OfflineTillsService);
  private readonly notifications = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly act = input.required<DeviceAct>();
  readonly device = input.required<SigningDevice>();
  readonly leaseHours = input.required<number>();
  /** Another device was authorised for the same till, and stops being it. */
  readonly replaces = input(false);
  readonly done = output<void>();
  readonly dismissed = output<void>();

  protected readonly k = composeKey;
  protected readonly maxReason = REASON.max;
  protected readonly compared = signal(false);
  protected readonly reason = signal('');
  protected readonly checked = signal(false);
  protected readonly busy = signal(false);

  protected readonly reasonMissing = computed(() => this.reason().trim().length < REASON.min);
  /** Until when it can go on signing with what it was handed; null when it cannot. */
  protected readonly signsUntil = computed(() => {
    const until = this.device().leaseExpiresAt;
    return until && Date.parse(until) > Date.now() ? until : null;
  });

  protected name(): string {
    return tillNameOf(this.device(), (key) => this.translate.instant(key));
  }

  /** What it grants is on the screen and the password is asked on top of it: the server's own question. */
  protected authorize(): void {
    this.checked.set(true);
    if (this.compared()) this.send(() => this.api.authorize(this.device(), this.name()));
  }

  protected stop(asked: Consent<'stop_offline_till'>): void {
    this.checked.set(true);
    if (!this.reasonMissing()) this.send(() => this.api.revoke(this.device().id, this.reason().trim(), asked));
  }

  protected retire(asked: Consent<'retire_till_numbers'>): void {
    this.send(() => this.api.retireNumbers(this.device().id, asked));
  }

  private send(request: () => Observable<SigningDevice>): void {
    if (this.busy()) return;
    this.busy.set(true);
    request()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.notifications.showSuccess(composeKey('settings.fiscal.offline_tills.done', this.act()), { till: this.name() });
          this.done.emit();
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.offline_tills.act_failed');
        },
      });
  }

}
