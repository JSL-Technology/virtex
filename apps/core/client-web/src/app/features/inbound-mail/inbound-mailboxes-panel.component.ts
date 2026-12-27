import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, Copy, RefreshCw } from 'lucide-angular';
import { Observable } from 'rxjs';
import { composeKey } from '@virtex/shared/types';
import { ConsequencesService } from '../../core/consequences/consequences.service';
import { NotificationService } from '../../core/services/notification';
import { AuthService } from '../../core/services/auth';
import { InboundMailbox, InboundMailPurpose, InboundMailService } from './inbound-mail.service';
import { refreshable } from '../../core/http/reads/refreshable';

const PURPOSES: InboundMailPurpose[] = ['BILLS', 'ORDERS'];

/**
 * The company's mail addresses: one for supplier bills, one for customer orders. Suppliers and
 * customers write to them; what arrives becomes drafts for a person to review. The address's
 * token is its secret, so it can be replaced, and who may write to it can be narrowed.
 */
@Component({
  selector: 'app-inbound-mailboxes-panel',
  standalone: true,
  imports: [TranslatePipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inbound-mailboxes-panel.component.html',
  styleUrl: './inbound-mail-inbox.component.scss',
})
export class InboundMailboxesPanelComponent implements OnInit {
  private readonly api = inject(InboundMailService);
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);

  readonly purposes = PURPOSES;
  private readonly mailboxesRead = refreshable(() => this.api.mailboxes());
  /** The addresses are a secret: only who manages them sees the panel, and only once they were read. */
  readonly canManage = computed(() => this.auth.hasPermissions(['inbound_mail:manage']) && this.mailboxesRead.state() !== 'failed');
  readonly configured = computed(() => this.mailboxesRead.value()?.configured ?? true);
  readonly mailboxes = computed<Partial<Record<InboundMailPurpose, InboundMailbox>>>(() =>
    Object.fromEntries((this.mailboxesRead.value()?.mailboxes ?? []).map((mailbox) => [mailbox.purpose, mailbox])),
  );
  readonly busy = signal<InboundMailPurpose | null>(null);
  protected readonly CopyIcon = Copy;
  protected readonly RotateIcon = RefreshCw;
  protected readonly k = composeKey;

  ngOnInit(): void {
    if (this.canManage()) this.mailboxesRead.load();
  }

  create(purpose: InboundMailPurpose): void {
    this.save(purpose, this.api.create(purpose));
  }

  /** The address people write to stops working: asked first, unlike giving the company its first one. */
  async rotate(purpose: InboundMailPurpose): Promise<void> {
    const consent = await this.consequences.ask('rotate_mailbox');
    if (consent) this.save(purpose, this.api.rotate(purpose, consent));
  }

  private save(purpose: InboundMailPurpose, request: Observable<InboundMailbox>): void {
    this.busy.set(purpose);
    request.subscribe({
      next: (mailbox) => this.store(mailbox),
      error: (err) => this.failed(err),
    });
  }

  setActive(purpose: InboundMailPurpose, active: boolean): void {
    this.busy.set(purpose);
    this.api.update(purpose, { active }).subscribe({ next: (mailbox) => this.store(mailbox), error: (err) => this.failed(err) });
  }

  saveSenders(purpose: InboundMailPurpose, text: string): void {
    const allowedSenders = text.split(/[\s,;]+/).map((value) => value.trim()).filter(Boolean);
    this.busy.set(purpose);
    this.api.update(purpose, { allowedSenders }).subscribe({
      next: (mailbox) => {
        this.store(mailbox);
        this.notifications.showSuccess('inbound_mail.senders_saved');
      },
      error: (err) => this.failed(err),
    });
  }

  copy(address: string): void {
    void navigator.clipboard?.writeText(address).then(() => this.notifications.showSuccess('inbound_mail.copied'));
  }

  private store(mailbox: InboundMailbox): void {
    this.mailboxesRead.update((read) => ({
      ...read,
      mailboxes: [...read.mailboxes.filter(({ purpose }) => purpose !== mailbox.purpose), mailbox],
    }));
    this.busy.set(null);
  }

  private failed(err: unknown): void {
    this.busy.set(null);
    this.notifications.showHttpError(err, 'inbound_mail.save_failed');
  }
}
