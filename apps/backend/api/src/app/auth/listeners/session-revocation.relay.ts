import { Injectable } from '@nestjs/common';
import { OnDomainEvent } from '../../common/events/domain-event';
import { EventsGateway } from '../../websockets/events.gateway';
import { SESSIONS_REVOKED, AuthSessionsRevokedEvent } from '../events/auth.events';

/**
 * Tells the live channel which sessions are over.
 *
 * The socket handshake closes the door to NEW connections from a revoked session; this closes it
 * for the one already inside, on whichever replica it is, so the gateway needs no knowledge of
 * Identity's events.
 */
@Injectable()
export class SessionRevocationRelay {
  constructor(private readonly gateway: EventsGateway) {}

  @OnDomainEvent(SESSIONS_REVOKED)
  relay(event: AuthSessionsRevokedEvent): void {
    this.gateway.endSessions(event);
  }
}
