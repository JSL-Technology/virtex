import { Injectable, OnDestroy } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import type { ServerMessage, ServerMessages } from '@virtex/shared/types';
import { Observable, Subject } from 'rxjs';
import { environment } from '../../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class WebSocketService implements OnDestroy {
  private socket: Socket | null = null;
  private connectionReady = new Subject<void>();
  public connectionReady$ = this.connectionReady.asObservable();
  /** Subscribers by message; see `listen`. */
  private readonly subscribers = new Map<string, Set<(payload: never) => void>>();

  connect(): void {
    // `active` is true while connected AND while Socket.IO is still handshaking or retrying after a
    // transport drop. Checking only `connected` opened a second socket whenever two callers (the
    // session bootstrap and the notification centre) asked during the handshake, and the first one
    // stayed open, unreferenced, delivering every event twice.
    if (this.socket?.active) {
      return;
    }
    // A socket the server closed on purpose is inactive and will not come back; release it before
    // replacing it so nothing is left listening on it.
    this.socket?.removeAllListeners();
    this.socket?.offAny();
    this.socket?.disconnect();

    const baseUrl = environment.apiUrl.split('/api')[0].replace(/\/$/, '');
    this.socket = io(baseUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
    this.socket.onAny((eventName: string, payload: unknown) => this.dispatch(eventName, payload));

    // On 'disconnect' nothing is done here. After a transport drop Socket.IO reconnects on its own;
    // a socket the server closed ended with its session, and asking again would be refused forever.
    this.socket.on('connect', () => this.connectionReady.next());
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  /**
   * What the server tells, as an Observable that outlives any one socket.
   *
   * Handlers used to be attached straight to `this.socket`. That lost them twice over: a caller that
   * subscribed before `connect()` (the user-management page on a cold load) got an Observable that
   * never emitted, because `listen` returned without doing anything when there was no socket; and
   * every listener was bound to the socket that existed at the time, so after a sign-out and a new
   * sign-in — which creates a new socket — the `force-logout` listener `AuthService` attaches once
   * was left on the discarded one, and an administrator's forced sign-out no longer reached this
   * browser. Unsubscribing called `socket.off(eventName)`, which removes EVERY handler for the
   * event, so closing one page silenced the same event for every other subscriber.
   *
   * Now subscribers live in a registry owned by this service and each socket forwards every event
   * to it through one `onAny` hook, so a subscription works before the first connection, survives
   * reconnections and new sockets, and unsubscribing removes only its own handler.
   */
  listen<Name extends ServerMessage>(eventName: Name): Observable<ServerMessages[Name]> {
    return new Observable((observer) => {
      const handler = (payload: ServerMessages[Name]) => observer.next(payload);
      let handlers = this.subscribers.get(eventName);
      if (!handlers) {
        handlers = new Set();
        this.subscribers.set(eventName, handlers);
      }
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
        if (handlers.size === 0) this.subscribers.delete(eventName);
      };
    });
  }

  private dispatch(eventName: string, payload: unknown): void {
    // Copied before iterating: a handler may unsubscribe itself (`take(1)`) while being called.
    for (const handler of [...(this.subscribers.get(eventName) ?? [])]) handler(payload as never);
  }

  ngOnDestroy() {
    this.disconnect();
  }
}
