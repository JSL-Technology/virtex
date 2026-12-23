import { DESTINATIONS, DestinationType, asDestination, destinationAddress, opensOneRecord } from './destinations.contract';

describe('destinations', () => {
  it('a record opens by its identifier, written once for whoever sends it', () => {
    expect(destinationAddress({ type: 'invoice', id: 'i-1' })).toBe('/invoices/i-1');
    expect(destinationAddress({ type: 'workflow_task', id: 't-1' })).toBe('/workflow-tasks?task=t-1');
    expect(destinationAddress({ type: 'budget_variance', id: '2026-09' })).toBe('/accounting/variance-analysis?from=2026-09&to=2026-09');
  });

  it('an identifier cannot change the address it is put in', () => {
    expect(destinationAddress({ type: 'invoice', id: '../settings?x=1#y' })).toBe('/invoices/..%2Fsettings%3Fx%3D1%23y');
  });

  it('what was stored is read back only if it can still be opened', () => {
    expect(asDestination('invoice', 'i-1')).toEqual({ type: 'invoice', id: 'i-1' });
    expect(asDestination('invoice', '  ')).toBeNull();
    expect(asDestination('invoice', null)).toBeNull();
    expect(asDestination('approval_request', 'r-1')).toEqual({ type: 'approval_request', id: 'r-1' });
    expect(asDestination('approval_request')).toEqual({ type: 'approval_request' });
    expect(asDestination('something_newer', 'x')).toBeNull();
    expect(asDestination('toString', 'x')).toBeNull();
    expect(asDestination({ type: 'invoice' })).toBeNull();
  });

  it('the only place-holder is the identifier', () => {
    for (const type of Object.keys(DESTINATIONS) as DestinationType[]) {
      const address: string = DESTINATIONS[type];
      const holders = address.match(/:[A-Za-z]+/g) ?? [];
      expect({ type, holders: [...new Set(holders)] }).toEqual({ type, holders: opensOneRecord(type) ? [':id'] : [] });
    }
  });
});
