import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, Sparkles } from 'lucide-angular';
import { isEmailAddress } from '@virtex/shared/formats';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { composeKey, Consent, MESSAGE_TONES, MessageTone } from '@virtex/shared/types';
import { ConsentDirective } from '@virtex/shared/ui-consent';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { InvoicesService } from '../../../../core/services/invoices';
import { NotificationService } from '../../../../core/services/notification';
import { AiService } from '../../../ai/data/ai.service';
import { refreshable } from '../../../../core/http/reads/refreshable';

export const MAX_NOTE_CHARS = 1000;

/**
 * Sending an invoice by e-mail: to whom, and a personal note.
 *
 * The note can be drafted by the assistant in the tone the person picks; it arrives in the box for
 * them to read and edit, and is sent only when they press Send. The figures in a drafted note come
 * from the invoice — the server refuses a draft that states any other.
 */
@Component({
  selector: 'app-invoice-email-dialog',
  standalone: true,
  imports: [ConsentDirective, FormsModule, TranslatePipe, LucideAngularModule, VxDialogComponent, ...VX_FORM_A11Y],
  templateUrl: './invoice-email-dialog.component.html',
  styleUrl: './invoice-email-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoiceEmailDialogComponent implements OnInit {
  private readonly invoices = inject(InvoicesService);
  private readonly notifications = inject(NotificationService);
  private readonly ai = inject(AiService);

  readonly invoiceId = input.required<string>();
  readonly number = input<string>('');
  readonly customer = input<string>('');
  /** Whether the assistant may draft the note (permission and plan). */
  readonly canCompose = input(false);
  readonly busy = input(false);

  readonly sent = output<{ to?: string; message?: string; consent: Consent<'email_invoice'> }>();
  readonly dismissed = output<void>();

  protected readonly ComposeIcon = Sparkles;
  protected readonly MAX_NOTE_CHARS = MAX_NOTE_CHARS;
  protected readonly TONES: readonly MessageTone[] = MESSAGE_TONES;
  protected readonly k = composeKey;

  readonly to = signal('');
  readonly message = signal('');
  readonly tone = signal<MessageTone>('cordial');
  readonly composing = signal(false);

  /**
   * Whether a language model is there to draft with. The «Draft with AI» button used to show with
   * no provider configured and answered every press with an error (QA R3-M08); it now shows only
   * when the permission, the plan and a reachable model all allow it.
   */
  private readonly aiRead = refreshable(() => this.ai.status());
  readonly composeAvailable = computed(() => this.canCompose() && !!this.aiRead.value()?.languageModel?.available);

  readonly addressInvalid = computed(() => {
    const address = this.to().trim();
    return !!address && !isEmailAddress(address);
  });
  readonly canSend = computed(() => !this.busy() && !this.composing() && !this.addressInvalid() && this.message().length <= MAX_NOTE_CHARS);

  ngOnInit(): void {
    this.aiRead.load();
  }

  compose(): void {
    if (this.composing()) return;
    this.composing.set(true);
    this.invoices.composeMessage(this.invoiceId(), this.tone()).subscribe({
      next: ({ message }) => {
        this.message.set(message);
        this.composing.set(false);
      },
      error: (err) => {
        this.composing.set(false);
        this.notifications.showHttpError(err, 'invoices.email.compose_failed');
      },
    });
  }

  send(consent: Consent<'email_invoice'>): void {
    if (!this.canSend()) return;
    const to = this.to().trim();
    const message = this.message().trim();
    this.sent.emit({ to: to || undefined, message: message || undefined, consent });
  }
}
