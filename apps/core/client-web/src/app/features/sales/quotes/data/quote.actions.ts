import { Ban, CheckCircle, Copy, FileText, Send, XCircle } from 'lucide-angular';
import type { QuoteStatusValue } from '@virtex/shared/types';
import { MenuBlock, MenuItem, onlyInStatus } from '../../../../shared/components/context-menu';
import type { Quote } from './quotes.service';

export type QuoteAction = 'mark-sent' | 'accept' | 'convert' | 'duplicate' | 'reject' | 'cancel';

/**
 * What can be done with a quote: who may, and in which status. Read by the quote's own bar and by its
 * row in the list; the permission is the API's (`quotes.controller.ts`).
 */
export function quoteActions(quote: Pick<Quote, 'status' | 'expired'>, run: (action: QuoteAction) => void): MenuItem[] {
  const permission = 'invoices:create';
  const only = (...statuses: QuoteStatusValue[]): MenuBlock | null =>
    onlyInStatus(quote.status, statuses, 'sales.quotes.status.');
  // An expired offer no longer binds the seller at that price: it gets a new date, or a copy.
  const current = (): MenuBlock | null => (quote.expired ? { key: 'sales.quotes.expired_block' } : null);
  return [
    { id: 'mark-sent', label: 'sales.quotes.mark_sent', icon: Send, permission, blocked: () => only('DRAFT') ?? current(), run: () => run('mark-sent') },
    { id: 'accept', label: 'sales.quotes.accept', icon: CheckCircle, permission, primary: true, blocked: () => only('DRAFT', 'SENT') ?? current(), run: () => run('accept') },
    { id: 'convert', label: 'sales.quotes.convert', icon: FileText, permission, primary: true, blocked: () => only('ACCEPTED'), run: () => run('convert') },
    { id: 'duplicate', label: 'sales.quotes.duplicate', icon: Copy, occasional: true, permission, run: () => run('duplicate') },
    { id: 'reject', label: 'sales.quotes.reject', icon: XCircle, danger: true, permission, blocked: () => only('DRAFT', 'SENT', 'ACCEPTED'), run: () => run('reject') },
    { id: 'cancel', label: 'sales.quotes.cancel_quote', icon: Ban, danger: true, occasional: true, permission, blocked: () => only('DRAFT', 'SENT'), run: () => run('cancel') },
  ];
}
