import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, Mail, RotateCcw, X } from 'lucide-angular';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { composeKey } from '@virtex/shared/types';
import { VxBadgeComponent, VxTone } from '../../shared/components/badge/badge.component';
import { InboundMailPurpose, InboundMailService, InboundMessage, InboundMessageStatus, RefusedAttachment } from './inbound-mail.service';
import { InboundMailArchive } from './inbound-mail-archive.service';
import { FileViewer } from '../../core/files/file-viewer.service';
import { NotificationService } from '../../core/services/notification';
import { RecordLinkDirective } from '../../shared/components/record-link';

/** One thing in a message a person has to finish, as the purpose's module described it. */
export interface InboxReviewItem {
  key: string;
  label: string;
  reasons: string[];
  /** Where to finish it: the form, prefilled. */
  link: unknown[];
  queryParams: Record<string, string>;
}

/** Attachments of one message that came to nothing, under what happened to them. */
export interface RefusedAttachmentGroup {
  titleKey: string;
  files: RefusedAttachment[];
}

const OPEN: InboundMessageStatus[] = ['RECEIVED', 'PROCESSING', 'NEEDS_REVIEW', 'FAILED', 'REJECTED', 'PROCESSED'];

/**
 * What arrived by mail for one purpose: what became a draft (to open), what waits for a person (to
 * finish in the form), what failed (to retry). Shown on the list it feeds — supplier bills, quotes.
 */
@Component({
  selector: 'app-inbound-mail-inbox',
  standalone: true,
  imports: [RecordLinkDirective, RouterLink, TranslatePipe, LucideAngularModule, VxBadgeComponent, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inbound-mail-inbox.component.html',
  styleUrl: './inbound-mail-inbox.component.scss',
})
export class InboundMailInboxComponent implements OnInit {
  private readonly api = inject(InboundMailService);
  private readonly archive = inject(InboundMailArchive);
  private readonly files = inject(FileViewer);
  private readonly notifications = inject(NotificationService);

  readonly purpose = input.required<InboundMailPurpose>();
  readonly messages = signal<InboundMessage[]>([]);
  readonly busy = signal<string | null>(null);
  readonly failed = signal(false);
  readonly visible = computed(() => this.messages().filter((message) => message.status !== 'DISMISSED'));

  protected readonly MailIcon = Mail;
  protected readonly RetryIcon = RotateCcw;
  protected readonly DismissIcon = X;
  protected readonly k = composeKey;

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.messages(this.purpose(), OPEN).subscribe({
      next: (list) => {
        this.messages.set(list.slice(0, 20));
        this.failed.set(false);
      },
      // Without the permission, or without mail set up, there is simply nothing to show.
      error: () => this.failed.set(true),
    });
  }

  tone(status: InboundMessageStatus): VxTone {
    return status === 'PROCESSED' ? 'ok' : status === 'NEEDS_REVIEW' ? 'warning' : status === 'FAILED' || status === 'REJECTED' ? 'danger' : 'info';
  }

  /** The items of a message a person has to finish, in the purpose's own terms. */
  reviewItems(message: InboundMessage): InboxReviewItem[] {
    const review = message.review ?? {};
    if (this.purpose() === 'BILLS') {
      const bills = (review['bills'] as Array<{ attachmentId: string; fileName: string; reasons: string[]; purchaseOrder: { id: string } | null }>) ?? [];
      return bills.map((bill) => ({
        key: bill.attachmentId,
        label: bill.fileName,
        reasons: bill.reasons.map((reason) => composeKey('inbound_mail.bill_reason', reason)),
        link: ['/accounts-payable/new'],
        queryParams: { fromMail: message.id, attachment: bill.attachmentId, ...(bill.purchaseOrder ? { purchaseOrderId: bill.purchaseOrder.id } : {}) },
      }));
    }
    const order = review['order'] as { reasons: string[] } | undefined;
    return order
      ? [{ key: message.id, label: message.subject, reasons: order.reasons.map((reason) => composeKey('inbound_mail.order_reason', reason)), link: ['/quotes/new'], queryParams: { fromMail: message.id } }]
      : [];
  }

  /**
   * The attachments a person would otherwise look for in vain: those the mailbox refused to keep,
   * and those it kept but the purpose could not read (still there to open, above). Either may have
   * been the bill or the order the message was sent for.
   */
  refusedAttachments(message: InboundMessage): RefusedAttachmentGroup[] {
    const unread = (message.review?.['unread'] as RefusedAttachment[] | undefined) ?? [];
    return [
      { titleKey: 'inbound_mail.attachments_not_kept', files: message.skippedAttachments ?? [] },
      { titleKey: 'inbound_mail.attachments_not_read', files: unread },
    ].filter((group) => group.files.length > 0);
  }

  retry(message: InboundMessage): void {
    this.busy.set(message.id);
    this.api.retry(this.purpose(), message.id).subscribe({
      next: () => {
        this.busy.set(null);
        this.load();
      },
      error: () => this.busy.set(null),
    });
  }

  async dismiss(message: InboundMessage): Promise<void> {
    this.busy.set(message.id);
    await this.archive.archive(this.purpose(), message.id, () => this.load());
    this.busy.set(null);
  }

  /** In a tab of its own when it is a PDF or a picture; anything else is saved under its name. */
  open(message: InboundMessage, attachment: InboundMessage['attachments'][number]): void {
    this.api.attachment(this.purpose(), message.id, attachment.id).subscribe({
      next: (blob) => this.files.show({ blob, fileName: attachment.fileName }),
      error: (error) => this.notifications.showHttpError(error, 'inbound_mail.attachment_unavailable'),
    });
  }
}
