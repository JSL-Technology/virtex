import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';

import {
  INBOX_ITEM_LIMIT,
  InboxAnswer,
  InboxQueue,
  ModuleInboxPort,
} from '../../shared/inbox/module-inbox.port';
import { toIsoDate } from '../../common/dates';
import { PERMISSIONS } from '../../shared/permissions';
import { type Viewer, withinBranches } from '../../shared/viewer';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import { Invoice, InvoiceStatus } from '../entities/invoice.entity';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';

/**
 * Lo que tiene bloqueado Ventas.
 *
 * Dos colas de la EMPRESA: facturas en borrador —una venta que ocurrió y no se ha emitido, así que
 * ni está en los libros ni se puede cobrar— y facturas emitidas cuyo vencimiento ya pasó y siguen
 * sin cobrar. Las dos empeoran con el tiempo, que es lo que ordena la bandeja.
 *
 * Una factura vencida NO es un error de nadie: es trabajo que alguien tiene que hacer. Esa es la
 * diferencia entre una bandeja y una lista de alertas, y la razón de que la bandeja enlace al
 * documento en vez de a un informe.
 */
@Injectable()
export class SalesInboxProvider extends ModuleInboxPort implements OnModuleInit {
  readonly moduleId = 'ventas';

  readonly queues: readonly InboxQueue[] = [
    {
      id: 'ventas.overdue',
      permissions: [PERMISSIONS.INVOICES_VIEW],
      pending: (viewer) => this.overdue(viewer),
    },
    {
      id: 'ventas.drafts',
      permissions: [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_EDIT],
      pending: (viewer) => this.drafts(viewer),
    },
  ];

  constructor(
    @InjectRepository(Invoice)
    private readonly invoices: Repository<Invoice>,
    private readonly registry: ModuleInboxRegistry,
  ) {
    super();
  }

  /** Se apunta solo: la bandeja no lleva una lista de módulos que alguien deba recordar. */
  onModuleInit(): void {
    this.registry.register(this);
  }

  private async overdue(viewer: Viewer): Promise<InboxAnswer> {
    const today = await organizationToday(this.invoices.manager, viewer.organizationId);
    const [rows, count] = await this.invoices.findAndCount({
      where: {
        organizationId: viewer.organizationId,
        ...withinBranches(viewer),
        status: In([InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID]),
        dueDate: LessThan(today),
      },
      order: { dueDate: 'ASC', id: 'ASC' },
      take: INBOX_ITEM_LIMIT,
    });

    return {
      count,
      items: rows.map((invoice) => ({
        id: invoice.id,
        titleKey: 'inbox.sales.overdue_invoice',
        titleParams: { number: nameOf(invoice) },
        destination: { type: 'invoice' as const, id: invoice.id },
        blockedSince: new Date(invoice.dueDate).toISOString(),
        counterparty: invoice.customerName || null,
        // Lo que falta por cobrar, no el total de la factura.
        amount: Number(invoice.balance),
        currencyCode: invoice.currencyCode,
        action: {
          labelKey: 'inbox.sales.collect',
          destination: { type: 'collect_invoice' as const, id: invoice.id },
        },
      })),
    };
  }

  private async drafts(viewer: Viewer): Promise<InboxAnswer> {
    const [rows, count] = await this.invoices.findAndCount({
      where: { organizationId: viewer.organizationId, ...withinBranches(viewer), status: InvoiceStatus.DRAFT },
      order: { issueDate: 'ASC', id: 'ASC' },
      take: INBOX_ITEM_LIMIT,
    });

    return {
      count,
      items: rows.map((invoice) => ({
        id: invoice.id,
        titleKey: 'inbox.sales.draft_invoice',
        titleParams: { number: nameOf(invoice) },
        destination: { type: 'invoice' as const, id: invoice.id },
        blockedSince: new Date(invoice.issueDate).toISOString(),
        counterparty: invoice.customerName || null,
        amount: Number(invoice.total),
        currencyCode: invoice.currencyCode,
      })),
    };
  }
}

/** Un borrador aún no tiene número: lo distinguen el cliente y la fecha, no ocho letras de su id. */
function nameOf(invoice: Pick<Invoice, 'invoiceNumber' | 'customerName' | 'issueDate'>): string {
  return invoice.invoiceNumber || [invoice.customerName, toIsoDate(invoice.issueDate)].filter(Boolean).join(' · ');
}
