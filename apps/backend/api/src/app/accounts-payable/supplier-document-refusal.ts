import type { ReceivedDocumentError } from '@virtex/shared/types';
import { BadRequestError } from '../i18n/localized.exception';
import { fiscalAuthorityOf, exampleDocumentNumber, type ReceivedDocumentCheck } from '../markets';

/** What is wrong with the number, as whoever is copying it can act on it. */
const REASON: Readonly<Record<ReceivedDocumentError, string>> = {
  format: 'accounts_payable.supplier_document_reason.format',
  unknown_type: 'accounts_payable.supplier_document_reason.unknown_type',
  check_digit: 'accounts_payable.supplier_document_reason.check_digit',
};

/**
 * The refusal of a supplier's document number the market's rule does not accept.
 *
 * One place for the bill and for the supplier's credit note: both ended in the rule's own word,
 * «… para el comprobante del proveedor (format)» (QA-23).
 */
export function supplierDocumentRefused(country: string | null, raw: string, check: ReceivedDocumentCheck): BadRequestError {
  const error = check.error ?? 'format';
  return new BadRequestError('accounts_payable.supplier_document_refused', {
    document: raw.trim(),
    authority: fiscalAuthorityOf(country),
    reason: { messageKey: REASON[error], params: error === 'format' ? { example: exampleDocumentNumber(country) ?? '—' } : {} },
  });
}
