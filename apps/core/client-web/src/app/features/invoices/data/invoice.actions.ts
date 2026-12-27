import { Ban, Copy, FileDown, FileMinus, FilePen, FilePlus2, FileUp, HandCoins, Mail, Printer, Send, Trash2 } from 'lucide-angular';
import { MenuBlock, MenuItem } from '../../../shared/components/context-menu';
import type { Invoice } from '../../../core/services/invoices';
import { invoiceStatusKey } from '../../../core/services/invoice-status';
import { OWED_INVOICE_STATUSES, isOwedInvoice, InvoiceStatusValue } from '@virtex/shared/types';

export type InvoiceAction =
  | 'issue'
  | 'edit-draft'
  | 'collect'
  | 'email'
  | 'print'
  | 'pdf'
  | 'copy-from'
  | 'duplicate'
  | 'credit-note'
  | 'debit-note'
  | 'void'
  | 'delete-draft';

/** An issued document that still stands. */
const ISSUED: readonly InvoiceStatusValue[] = [...OWED_INVOICE_STATUSES, 'Paid'];

/**
 * What can be done with an invoice or a credit note: who may, and in which status. Read by the
 * document's own bar and by its row in the list; the permissions are the API's (`invoices.controller.ts`).
 *
 * An issued fiscal document is neither edited nor deleted: it is corrected with a note, or voided the
 * way its market allows (QA R3-M04).
 *
 * One its authority rejected or never received has no fiscal validity (QA-03, QA-05, QA-20): it takes
 * no note, and «Anular» annuls or withdraws it. Collecting it is still possible, but it is not what
 * the document asks for first: correcting it is.
 */
export function invoiceActions(
  invoice: Pick<Invoice, 'type' | 'status' | 'balance' | 'total' | 'creditedTotal' | 'consideration' | 'fiscalCause'>,
  options: { debitNotes: boolean },
  run: (action: InvoiceAction) => void,
): MenuItem[] {
  const only = (...statuses: readonly InvoiceStatusValue[]): MenuBlock | null =>
    statuses.includes(invoice.status) ? null : { statuses: statuses.map(invoiceStatusKey) };
  const draft = invoice.status === 'Draft';
  const isInvoice = invoice.type === 'INVOICE';
  /** Before it is issued there is nothing to send, print or correct. */
  const issued = (): MenuBlock | null => (draft ? { key: 'invoices.detail.issue_first' } : null);
  /** Still something left to reverse. */
  const reversible = (): MenuBlock | null =>
    issued() ??
    only(...ISSUED) ??
    (Number(invoice.creditedTotal ?? 0) < Number(invoice.total ?? 0) ? null : { key: 'invoices.detail.fully_credited' });
  /** A note cites a document its authority holds. */
  const citable = (): MenuBlock | null => (invoice.fiscalCause ? { key: 'invoices.detail.correct_it_first' } : null);
  const owes = (): MenuBlock | null =>
    issued() ??
    only(...OWED_INVOICE_STATUSES) ??
    (isOwedInvoice(invoice) ? null : { key: 'invoices.detail.nothing_owed' });
  return [
    { id: 'issue', label: 'invoices.detail.issue_document', icon: Send, permission: 'invoices:create', primary: true, visible: () => draft, run: () => run('issue') },
    { id: 'edit-draft', label: 'invoices.detail.edit_draft', icon: FilePen, permission: 'invoices:edit', visible: () => draft, run: () => run('edit-draft') },
    { id: 'collect', label: 'invoices.invoice_toolbar.collect', icon: HandCoins, permission: 'accounts_receivable:collect', primary: !invoice.fiscalCause, visible: () => isInvoice, blocked: owes, run: () => run('collect') },
    { id: 'print', label: 'invoices.invoice_toolbar.print', icon: Printer, permission: 'invoices:view', blocked: issued, run: () => run('print') },
    { id: 'email', label: 'invoices.invoice_toolbar.send', icon: Mail, permission: 'invoices:view', blocked: () => issued() ?? only(...ISSUED, 'Credit Note'), run: () => run('email') },
    { id: 'pdf', label: 'invoices.invoice_toolbar.pdf', icon: FileDown, permission: 'invoices:view', blocked: issued, run: () => run('pdf') },
    { id: 'copy-from', label: 'invoices.invoice_toolbar.copy_from', icon: FileUp, occasional: true, permission: 'invoices:edit', visible: () => draft, run: () => run('copy-from') },
    { id: 'duplicate', label: 'actions.duplicate', icon: Copy, occasional: true, permission: 'invoices:create', visible: () => isInvoice, run: () => run('duplicate') },
    { id: 'credit-note', label: 'invoices.detail.credit_note', icon: FileMinus, occasional: true, permission: 'invoices:void', visible: () => isInvoice, blocked: () => reversible() ?? citable(), run: () => run('credit-note') },
    {
      id: 'debit-note',
      label: 'invoices.detail.debit_note',
      icon: FilePlus2,
      occasional: true,
      permission: 'invoices:create',
      // Nobody owes a delivery free of charge, so nothing can be added to what they owe (F-07).
      visible: () => options.debitNotes && isInvoice && invoice.consideration !== 'GRATUITOUS',
      blocked: () => issued() ?? only(...ISSUED) ?? citable(),
      run: () => run('debit-note'),
    },
    { id: 'void', label: 'invoices.detail.void_invoice', icon: Ban, danger: true, occasional: true, permission: 'invoices:void', visible: () => isInvoice && !draft, blocked: reversible, run: () => run('void') },
    { id: 'delete-draft', label: 'invoices.detail.delete_draft', icon: Trash2, danger: true, occasional: true, permission: 'invoices:edit', visible: () => draft, run: () => run('delete-draft') },
  ];
}
