import { offerOf } from '../../../../testing/document-actions';
import { stockTransferActions } from './stock-transfer.actions';

describe('stock transfer actions', () => {
  it('a draft is posted or cancelled; what already moved the goods is neither', () => {
    expect(offerOf(stockTransferActions({ status: 'DRAFT' }, () => undefined)).free).toEqual(['post', 'cancel']);
    expect(offerOf(stockTransferActions({ status: 'POSTED' }, () => undefined))).toEqual({ free: [], waiting: ['post', 'cancel'], absent: [] });
  });

  it('whoever only reads the stock moves none', () => {
    expect(offerOf(stockTransferActions({ status: 'DRAFT' }, () => undefined), ['inventory:view']).free).toEqual([]);
  });
});
