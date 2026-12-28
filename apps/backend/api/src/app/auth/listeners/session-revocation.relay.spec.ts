import { AuthSessionsRevokedEvent } from '../events/auth.events';
import { SessionRevocationRelay } from './session-revocation.relay';

describe('SessionRevocationRelay', () => {
  it('tells the live channel whose sessions are over, and why when somebody else ended them', () => {
    const endSessions = jest.fn();
    const relay = new SessionRevocationRelay({ endSessions } as never);

    relay.relay(new AuthSessionsRevokedEvent('user-1', ['sess-1', 'sess-2'], 'blocked_by_administrator'));

    expect(endSessions).toHaveBeenCalledWith({ userId: 'user-1', sessionIds: ['sess-1', 'sess-2'], cause: 'blocked_by_administrator' });
  });
});
