import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import { VendorBillStatus } from '@virtex/shared/types';

import {
  INBOX_ITEM_LIMIT,
  InboxAnswer,
  InboxQueue,
  ModuleInboxPort,
  inboxTitle,
} from '../../shared/inbox/module-inbox.port';
import { PERMISSIONS } from '../../shared/permissions';
import { type Viewer, withinBranches } from '../../shared/viewer';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { VendorBill } from '../entities/vendor-bill.entity';
import { vendorBillNumber } from '../vendor-bill-name';
import { PAYABLES } from '../contracts/payables.contract';

/**
 * Lo que tiene bloqueado Compras.
 *
 * Facturas de proveedor vencidas sin pagar —un proveedor que espera, y a veces un recargo— y en
 * borrador: un gasto que ya ocurrió y todavía no está en los libros. Cuanto más tiempo lleve ahí,
 * más probable es que el periodo se cierre sin él y haya que reabrirlo.
 *
 * Las que esperan aprobación no están aquí: esperan una decisión, y la bandeja de aprobaciones ya
 * se las enseña a quien puede tomarla. Contarlas en las dos era el mismo documento dos veces.
 */
@Injectable()
export class PayablesInboxProvider extends ModuleInboxPort implements OnModuleInit {
  readonly moduleId = 'compras';

  readonly queues: readonly InboxQueue[] = [
    {
      id: 'compras.overdue',
      permissions: [PERMISSIONS.ACCOUNTS_PAYABLE_VIEW],
      pending: (viewer) => this.overdue(viewer),
    },
    {
      id: 'compras.drafts',
      permissions: [PERMISSIONS.ACCOUNTS_PAYABLE_VIEW, PERMISSIONS.ACCOUNTS_PAYABLE_EDIT],
      pending: (viewer) => this.drafts(viewer),
    },
  ];

  constructor(
    @InjectRepository(VendorBill)
    private readonly bills: Repository<VendorBill>,
    private readonly registry: ModuleInboxRegistry,
  ) {
    super();
  }

  /** Se apunta solo: la bandeja no lleva una lista de módulos que alguien deba recordar. */
  onModuleInit(): void {
    this.registry.register(this);
  }

  private async overdue(viewer: Viewer): Promise<InboxAnswer> {
    const today = await organizationToday(this.bills.manager, viewer.organizationId);
    const [rows, count] = await this.bills.findAndCount({
      where: {
        organizationId: viewer.organizationId,
        ...withinBranches(viewer),
        ...PAYABLES.whereOverdue(today),
      },
      order: { dueDate: 'ASC', id: 'ASC' },
      take: INBOX_ITEM_LIMIT,
    });

    return {
      count,
      items: rows.map((bill) => ({
        id: bill.id,
        ...inboxTitle(vendorBillNumber(bill), 'inbox.payables.overdue_bill', 'inbox.payables.overdue_bill_unnumbered'),
        destination: { type: 'vendor_bill' as const, id: bill.id },
        blockedSince: new Date(bill.dueDate).toISOString(),
        counterparty: bill.vendor?.name ?? null,
        amount: Number(bill.balance),
        currencyCode: bill.currencyCode,
        action: {
          labelKey: 'inbox.payables.pay',
          destination: { type: 'pay_vendor_bill' as const, id: bill.id },
        },
      })),
    };
  }

  private async drafts(viewer: Viewer): Promise<InboxAnswer> {
    const [rows, count] = await this.bills.findAndCount({
      where: { organizationId: viewer.organizationId, ...withinBranches(viewer), status: VendorBillStatus.DRAFT },
      order: { date: 'ASC', id: 'ASC' },
      take: INBOX_ITEM_LIMIT,
    });

    return {
      count,
      items: rows.map((bill) => ({
        id: bill.id,
        ...inboxTitle(vendorBillNumber(bill), 'inbox.payables.draft_bill', 'inbox.payables.draft_bill_unnumbered'),
        destination: { type: 'vendor_bill' as const, id: bill.id },
        blockedSince: new Date(bill.date).toISOString(),
        counterparty: bill.vendor?.name ?? null,
        amount: Number(bill.total),
        currencyCode: bill.currencyCode,
      })),
    };
  }
}
