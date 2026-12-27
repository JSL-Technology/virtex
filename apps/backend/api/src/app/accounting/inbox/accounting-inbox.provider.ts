import { Injectable, OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';

import {
  INBOX_ITEM_LIMIT,
  InboxItem,
  ModuleInbox,
  ModuleInboxPort,
} from '../../shared/inbox/module-inbox.port';
import { toIsoDate } from '../../common/dates';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import { JournalEntry, JournalEntryStatus } from '../../journal-entries/entities/journal-entry.entity';
import { AccountingPeriod, PeriodStatus } from '../entities/accounting-period.entity';
import { periodCloseDueSql } from '../../shared/database/period-close-due';
import { organizationCalendar } from '../../organizations/contracts/fiscal-today.contract';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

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

  constructor(
    @InjectTenantRepository(JournalEntry)
    private readonly entries: Repository<JournalEntry>,
    @InjectTenantRepository(AccountingPeriod)
    private readonly periods: Repository<AccountingPeriod>,
    private readonly registry: ModuleInboxRegistry,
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
    // terminó después de que empezara a llevar sus libros aquí, o tiene asientos (QA U24). «Ya pasó»
    // es en el calendario de la empresa, no en el del servidor (L-9c).
    const calendar = await organizationCalendar(this.periods.manager, organizationId);
    const [overdue, overdueCount] = await this.periods
      .createQueryBuilder('p')
      .where('p.organizationId = :organizationId', { organizationId })
      .andWhere('p.status = :open', { open: PeriodStatus.OPEN })
      .andWhere('p.endDate < :today', { today: calendar.today })
      .andWhere(periodCloseDueSql('p', ':organizationId', ':booksOpenedOn'), { booksOpenedOn: calendar.booksOpenedOn })
      .orderBy('p.endDate', 'ASC')
      .take(INBOX_ITEM_LIMIT)
      .getManyAndCount();

    const items: InboxItem[] = [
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

    return { moduleId: this.moduleId, count: draftCount + overdueCount, items };
  }
}
