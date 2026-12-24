import type { EntityManager } from 'typeorm';
import { fiscalStandingOf } from '../../einvoicing/contracts/fiscal-standing.contract';
import { publishIntegrationEvent } from '../../shared/integration-events/publish-integration-event';
import { Invoice } from '../entities/invoice.entity';
import { toPublicInvoiceSummary } from './public-invoice.dto';

/** Tells the company's other programs of an invoice, as the public API shows it, in the caller's transaction. */
export function publishInvoiceEvent(manager: EntityManager, type: 'invoice.issued' | 'invoice.voided', invoice: Invoice): Promise<void> {
  const { id, organizationId } = invoice;
  return publishIntegrationEvent(manager, organizationId, type, async () =>
    toPublicInvoiceSummary(invoice, (await fiscalStandingOf(manager, organizationId, [id])).get(id)),
  );
}
