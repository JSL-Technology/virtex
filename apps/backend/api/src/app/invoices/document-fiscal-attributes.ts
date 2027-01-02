import { EntityManager } from 'typeorm';
import { fiscalAuthorityOf, validateDocumentFiscalAttributes } from '../markets';
import { BadRequestError } from '../i18n/localized.exception';
import { issuedDocumentFiscalAttributes } from '../organizations/contracts/fiscal-identity.contract';
import { Invoice } from './entities/invoice.entity';

/**
 * What a document says it is to the authority (`fiscalAttributes`), as it will stay: what was
 * stated for it, else what the document it modifies declared, else the company's own answer
 * (audit 2026-12-13, F-06). A required answer none of them gives refuses the issue — the
 * authority's code is never invented — and names the fields the company has to answer.
 */
export async function issuedFiscalAttributes(
  invoice: Pick<Invoice, 'originalInvoiceId' | 'fiscalAttributes'>,
  organizationId: string,
  manager: EntityManager,
): Promise<Record<string, string>> {
  const original = invoice.originalInvoiceId
    ? await manager.getRepository(Invoice).findOne({
        where: { id: invoice.originalInvoiceId, organizationId },
        select: ['id', 'fiscalAttributes'],
      })
    : null;
  return issuedDocumentFiscalAttributes(manager, organizationId, {
    stated: invoice.fiscalAttributes,
    inherited: original?.fiscalAttributes,
  });
}

/**
 * What a draft STATES of its fiscal attributes, checked against its market's catalogue and kept
 * to the keys the market asks of a document; nothing arbitrary reaches the column.
 */
export function statedFiscalAttributes(countryCode: string | null, values: Record<string, unknown> | undefined): Record<string, string> {
  const stated = values ?? {};
  const errors = validateDocumentFiscalAttributes(countryCode, stated);
  if (errors.length > 0) {
    throw new BadRequestError('invoices.document_fiscal_attributes_refused', {
      authority: fiscalAuthorityOf(countryCode),
      fields: errors.map((error) => error.label).join(', '),
    });
  }
  const kept: Record<string, string> = {};
  for (const [key, raw] of Object.entries(stated)) {
    if (typeof raw === 'string' && raw.trim()) kept[key] = raw.trim();
  }
  return kept;
}
