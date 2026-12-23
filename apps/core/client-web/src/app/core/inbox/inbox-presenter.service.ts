import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { InboxItem as PendingItem, ModuleInbox } from '@virtex/shared/types';
import { FormatService } from '@virtex/shared/ui-i18n';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';
import type { PendingDecision } from './approvals-inbox.service';
import type { InboxItem } from './inbox-item';

/**
 * What waits for somebody, in the reader's words: the sentence, the amount and the address.
 *
 * The server sends keys and facts, and two screens show them — the inbox, whole, and the home page,
 * its first lines. Composed in one place, the same overdue invoice reads the same in both.
 */
@Injectable({ providedIn: 'root' })
export class InboxPresenter {
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly tenancy = inject(ActiveOrganizationService);

  /** A document waiting for this person's decision. */
  decision(decision: PendingDecision): InboxItem {
    const step = decision.step === null ? null : (this.translate.instant('approvals.step_step', { step: decision.step }) as string);
    return {
      id: decisionKey(decision),
      title: this.translate.instant(decision.documentTypeKey),
      detail: [decision.number, decision.party, step].filter((part) => !!part).join(' · '),
      amount: this.amount(decision.amount, decision.currencyCode),
      when: decision.requestedAt ? this.format.date(decision.requestedAt) : undefined,
      link: decision.route ? this.tenancy.urlFor(decision.route) : null,
    };
  }

  /** The work a module has stopped, in the order the server gave it: what has waited longest, first. */
  moduleItems(module: ModuleInbox): InboxItem[] {
    return module.items.map((item) => this.moduleItem(module.moduleId, item));
  }

  private moduleItem(moduleId: string, item: PendingItem): InboxItem {
    return {
      id: `${moduleId}:${item.id}`,
      title: this.translate.instant(item.titleKey, item.titleParams),
      ...(item.counterparty ? { detail: item.counterparty } : {}),
      amount: this.amount(item.amount, item.currencyCode),
      when: this.translate.instant('inbox.blocked_since', { date: this.format.date(item.blockedSince.slice(0, 10), undefined, { dateOnly: true }) }),
      link: this.tenancy.urlFor(item.route),
      ...(item.action
        ? {
            action: {
              labelKey: item.action.labelKey,
              link: this.tenancy.urlFor(item.action.route),
              ...(item.action.queryParams ? { queryParams: item.action.queryParams } : {}),
            },
          }
        : {}),
    };
  }

  private amount(value: number | null | undefined, currencyCode: string | null | undefined): string | undefined {
    return value === null || value === undefined ? undefined : this.format.money(value, currencyCode);
  }
}

/** One decision among all the sources: two of them may use the same id. */
export function decisionKey(decision: Pick<PendingDecision, 'source' | 'id'>): string {
  return `${decision.source}:${decision.id}`;
}
