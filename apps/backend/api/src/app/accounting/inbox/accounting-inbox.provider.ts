import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  INBOX_ITEM_LIMIT,
  InboxItem,
  ModuleInbox,
  ModuleInboxPort,
} from '../../shared/inbox/module-inbox.port';
import { toIsoDate } from '../../common/dates';
import { DeadlinesToMeetRegistry } from '../../contracts/filing-deadlines/filing-deadlines.contract';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import { JournalEntry, JournalEntryStatus } from '../../journal-entries/entities/journal-entry.entity';
import { AccountingPeriod, PeriodStatus } from '../entities/accounting-period.entity';
import { periodCloseDueSql } from '../../shared/database/period-close-due';

/** Con cuántos días de adelanto aparece una declaración que vence. */
const DEADLINE_DAYS = 7;

/**
 * Lo que tiene pendiente Contabilidad.
 *
 * Tres cosas, y las tres son de la EMPRESA y no de una persona: un asiento en borrador es un hecho
 * económico que ocurrió y no está en los libros; un periodo cuya fecha de fin ya pasó y sigue
 * abierto es un mes que nadie ha cerrado; y una declaración que vence esta semana y no consta como
 * presentada es una multa en camino. Las tres cuestan dinero cuanto más tiempo pasan ahí, que es por
 * lo que la bandeja ordena por antigüedad y no por fecha de creación.
 */
@Injectable()
export class AccountingInboxProvider extends ModuleInboxPort implements OnModuleInit {
  readonly moduleId = 'contabilidad';

  constructor(
    @InjectRepository(JournalEntry)
    private readonly entries: Repository<JournalEntry>,
    @InjectRepository(AccountingPeriod)
    private readonly periods: Repository<AccountingPeriod>,
    private readonly registry: ModuleInboxRegistry,
    private readonly deadlines: DeadlinesToMeetRegistry,
  ) {
    super();
  }

  /** Se apunta solo: la bandeja no lleva una lista de módulos que alguien deba recordar. */
  onModuleInit(): void {
    this.registry.register(this);
  }

  async pending(organizationId: string): Promise<ModuleInbox> {
    const [drafts, draftCount] = await this.entries.findAndCount({
      where: { organizationId, status: JournalEntryStatus.DRAFT },
      order: { date: 'ASC' },
      take: INBOX_ITEM_LIMIT,
    });

    // Un periodo vencido y abierto: su fecha de fin ya pasó y nadie lo cerró — y es de la empresa:
    // terminó después de que empezara a llevar sus libros aquí, o tiene asientos (QA U24).
    const [overdue, overdueCount] = await this.periods
      .createQueryBuilder('p')
      .where('p.organizationId = :organizationId', { organizationId })
      .andWhere('p.status = :open', { open: PeriodStatus.OPEN })
      .andWhere('p.endDate < CURRENT_DATE')
      .andWhere(periodCloseDueSql('p', ':organizationId'))
      .orderBy('p.endDate', 'ASC')
      .take(INBOX_ITEM_LIMIT)
      .getManyAndCount();

    const deadlines = await this.deadlines.within(organizationId, DEADLINE_DAYS);

    const items: InboxItem[] = [
      ...deadlines.map((deadline) => ({
        id: `${deadline.code}|${deadline.period}`,
        titleKey: 'inbox.accounting.return_due',
        titleParams: { name: deadline.name, period: deadline.period },
        route: '/accounting/fiscal-returns',
        blockedSince: new Date(deadline.dueOn).toISOString(),
        dueOn: deadline.dueOn,
      })),
      ...overdue.map((period) => ({
        id: period.id,
        titleKey: 'inbox.accounting.period_overdue',
        titleParams: { period: period.name },
        route: '/accounting/periods',
        blockedSince: new Date(period.endDate).toISOString(),
      })),
      ...drafts.map((entry) => ({
        id: entry.id,
        titleKey: 'inbox.accounting.draft_entry',
        // A draft has no number yet: what it is about and its date tell it apart, not its row's id.
        titleParams: { number: entry.entryNumber || [entry.description, toIsoDate(entry.date)].filter(Boolean).join(' · ') },
        route: `/accounting/journal-entries/${entry.id}/edit`,
        blockedSince: new Date(entry.date).toISOString(),
      })),
    ]
      .sort((a, b) => a.blockedSince.localeCompare(b.blockedSince))
      .slice(0, INBOX_ITEM_LIMIT);

    return { moduleId: this.moduleId, count: draftCount + overdueCount + deadlines.length, items };
  }
}
