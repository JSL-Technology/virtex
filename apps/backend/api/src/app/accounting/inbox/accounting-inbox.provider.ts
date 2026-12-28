import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  INBOX_ITEM_LIMIT,
  InboxAnswer,
  InboxQueue,
  ModuleInboxPort,
} from '../../shared/inbox/module-inbox.port';
import { PERMISSIONS } from '../../shared/permissions';
import type { Viewer } from '../../shared/viewer';
import { toIsoDate } from '../../common/dates';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import { JournalEntry, JournalEntryStatus } from '../../journal-entries/entities/journal-entry.entity';
import { AccountingPeriod, PeriodStatus } from '../entities/accounting-period.entity';
import { periodCloseDueSql } from '../../shared/database/period-close-due';

/**
 * Lo que tiene bloqueado Contabilidad.
 *
 * Dos cosas, y las dos son de la EMPRESA y no de una persona: un asiento en borrador es un hecho
 * económico que ocurrió y no está en los libros, y un periodo cuya fecha de fin ya pasó y sigue
 * abierto es un mes que nadie ha cerrado. Las dos cuestan dinero cuanto más tiempo pasan ahí, que
 * es por lo que la bandeja ordena por antigüedad y no por fecha de creación.
 */
@Injectable()
export class AccountingInboxProvider extends ModuleInboxPort implements OnModuleInit {
  readonly moduleId = 'contabilidad';

  readonly queues: readonly InboxQueue[] = [
    {
      id: 'contabilidad.overdue_periods',
      permissions: [PERMISSIONS.ACCOUNTING_VIEW],
      pending: (viewer) => this.overduePeriods(viewer),
    },
    {
      id: 'contabilidad.drafts',
      permissions: [PERMISSIONS.JOURNAL_ENTRIES_VIEW, PERMISSIONS.JOURNAL_ENTRIES_EDIT],
      pending: (viewer) => this.drafts(viewer),
    },
  ];

  constructor(
    @InjectRepository(JournalEntry)
    private readonly entries: Repository<JournalEntry>,
    @InjectRepository(AccountingPeriod)
    private readonly periods: Repository<AccountingPeriod>,
    private readonly registry: ModuleInboxRegistry,
  ) {
    super();
  }

  /** Se apunta solo: la bandeja no lleva una lista de módulos que alguien deba recordar. */
  onModuleInit(): void {
    this.registry.register(this);
  }

  private async drafts({ organizationId }: Viewer): Promise<InboxAnswer> {
    const [drafts, count] = await this.entries.findAndCount({
      where: { organizationId, status: JournalEntryStatus.DRAFT },
      order: { date: 'ASC' },
      take: INBOX_ITEM_LIMIT,
    });
    return {
      count,
      items: drafts.map((entry) => ({
        id: entry.id,
        titleKey: 'inbox.accounting.draft_entry',
        titleParams: { number: entry.entryNumber || [entry.description, toIsoDate(entry.date)].filter(Boolean).join(' · ') },
        destination: { type: 'journal_entry' as const, id: entry.id },
        blockedSince: new Date(entry.date).toISOString(),
      })),
    };
  }

  private async overduePeriods({ organizationId }: Viewer): Promise<InboxAnswer> {
    // Un periodo vencido y abierto: su fecha de fin ya pasó y nadie lo cerró — y es de la empresa:
    // terminó después de que empezara a llevar sus libros aquí, o tiene asientos (QA U24).
    const [overdue, count] = await this.periods
      .createQueryBuilder('p')
      .where('p.organizationId = :organizationId', { organizationId })
      .andWhere('p.status = :open', { open: PeriodStatus.OPEN })
      .andWhere('p.endDate < CURRENT_DATE')
      .andWhere(periodCloseDueSql('p', ':organizationId'))
      .orderBy('p.endDate', 'ASC')
      .take(INBOX_ITEM_LIMIT)
      .getManyAndCount();
    return {
      count,
      items: overdue.map((period) => ({
        id: period.id,
        titleKey: 'inbox.accounting.period_overdue',
        titleParams: { period: period.name },
        destination: { type: 'accounting_period' as const, id: period.id },
        blockedSince: new Date(period.endDate).toISOString(),
      })),
    };
  }
}
