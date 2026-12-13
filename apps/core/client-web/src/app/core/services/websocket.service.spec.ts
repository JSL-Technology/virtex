import { TestBed } from '@angular/core/testing';
import { take } from 'rxjs';
import { WebSocketService } from './websocket.service';

type AnyHandler = (event: string, payload: unknown) => void;

class FakeSocket {
  active = true;
  connected = false;
  anyHandlers: AnyHandler[] = [];
  emitted: Array<[string, unknown]> = [];
  on = jest.fn();
  onAny(handler: AnyHandler) {
    this.anyHandlers.push(handler);
  }
  offAny = jest.fn(() => (this.anyHandlers = []));
  removeAllListeners = jest.fn();
  disconnect = jest.fn(() => (this.active = false));
  emit(event: string, payload: unknown) {
    this.emitted.push([event, payload]);
  }
  /** What the server pushing `event` looks like to the client. */
  push(event: string, payload: unknown) {
    for (const handler of this.anyHandlers) handler(event, payload);
  }
}

const sockets: FakeSocket[] = [];
jest.mock('socket.io-client', () => ({
  io: jest.fn(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  }),
}));

describe('WebSocketService', () => {
  let service: WebSocketService;

  beforeEach(() => {
    sockets.length = 0;
    TestBed.configureTestingModule({});
    service = TestBed.inject(WebSocketService);
  });

  it('delivers to a subscriber that subscribed before the first connection', () => {
    const received: unknown[] = [];
    service.listen('user-status-update').subscribe((data) => received.push(data));
    service.connect();
    sockets[0].push('user-status-update', { userId: 'u1', isOnline: true });
    expect(received).toEqual([{ userId: 'u1', isOnline: true }]);
  });

  it('keeps delivering after the socket is replaced by a new sign-in', () => {
    const received: unknown[] = [];
    service.connect();
    service.listen('force-logout').subscribe((data) => received.push(data));
    service.disconnect();
    service.connect();
    expect(sockets).toHaveLength(2);
    sockets[1].push('force-logout', { reason: 'revoked' });
    expect(received).toEqual([{ reason: 'revoked' }]);
  });

  it('unsubscribing removes only that subscriber', () => {
    const a: unknown[] = [];
    const b: unknown[] = [];
    service.connect();
    const first = service.listen('new_notification').subscribe((n) => a.push(n));
    service.listen('new_notification').subscribe((n) => b.push(n));
    first.unsubscribe();
    sockets[0].push('new_notification', { id: 'n1' });
    expect(a).toEqual([]);
    expect(b).toEqual([{ id: 'n1' }]);
  });

  it('a subscriber that completes itself while being called does not disturb the others', () => {
    const b: unknown[] = [];
    service.connect();
    service.listen('e').pipe(take(1)).subscribe();
    service.listen('e').subscribe((n) => b.push(n));
    sockets[0].push('e', 1);
    sockets[0].push('e', 2);
    expect(b).toEqual([1, 2]);
  });

  it('does not open a second socket while the first is still handshaking', () => {
    service.connect();
    service.connect();
    expect(sockets).toHaveLength(1);
  });

  it('releases a socket the server closed before opening a new one', () => {
    service.connect();
    sockets[0].active = false;
    service.connect();
    expect(sockets).toHaveLength(2);
    expect(sockets[0].offAny).toHaveBeenCalled();
    expect(sockets[0].disconnect).toHaveBeenCalled();
  });

  it('emits on the current socket and does nothing without one', () => {
    service.emit('user-status', { isOnline: true });
    service.connect();
    service.emit('user-status', { isOnline: true });
    expect(sockets[0].emitted).toEqual([['user-status', { isOnline: true }]]);
  });
});
