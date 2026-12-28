import type { QuoteStatusValue } from '@virtex/shared/types';
import { offerOf, reasonOf } from '../../../../../testing/document-actions';
import { quoteActions } from './quote.actions';

const quote = (status: QuoteStatusValue, expired = false) => quoteActions({ status, expired }, () => undefined);

describe('quote actions', () => {
  it.each<[QuoteStatusValue, string[]]>([
    ['DRAFT', ['mark-sent', 'accept', 'duplicate', 'cancel', 'reject']],
    ['SENT', ['accept', 'duplicate', 'reject', 'cancel']],
    ['ACCEPTED', ['convert', 'duplicate', 'reject']],
    ['REJECTED', ['duplicate']],
    ['INVOICED', ['duplicate']],
    ['CANCELLED', ['duplicate']],
  ])('%s: %j', (status, free) => {
    expect(offerOf(quote(status)).free.sort()).toEqual([...free].sort());
  });

  it('an expired one cannot be accepted at that price: it is said, and it can still be copied', () => {
    expect(reasonOf(quote('SENT', true), 'accept')).toEqual({ key: 'sales.quotes.expired_block' });
    expect(offerOf(quote('SENT', true)).free).toContain('duplicate');
  });
});
