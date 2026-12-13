import { Injectable, OnDestroy } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { Observable, Subject } from 'rxjs';
import { environment } from '../../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class WebSocketService implements OnDestroy {
  private socket: Socket | null = null;
  // Subject para notificar cuando la conexión está establecida
  private connectionReady = new Subject<void>();
  public connectionReady$ = this.connectionReady.asObservable();
  /** Subscribers by event name; see `listen`. */
  private readonly subscribers = new Map<string, Set<(payload: unknown) => void>>();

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
    console.log(`Attempting to connect WebSocket to: ${baseUrl}`);
    this.socket = io(baseUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
    this.socket.onAny((eventName: string, payload: unknown) => this.dispatch(eventName, payload));

    this.socket.on('connect', () => {
      console.log('WebSocket connected successfully!', this.socket?.id);
      // Notificar a los suscriptores que la conexión está lista
      this.connectionReady.next();
    });

    this.socket.on('disconnect', (reason) => {
      // When the server closes the socket ('io server disconnect'), it did so deliberately —
      // typically because the session is no longer valid (expired/revoked token, force-logout).
      // Manually reconnecting here just produces an endless connect/disconnect storm, so we DON'T.
      // For transport-level drops ('transport close', 'ping timeout') Socket.IO reconnects on its
      // own, which is the behaviour we actually want.
      if (reason === 'io server disconnect' || reason === 'io client disconnect') {
        console.log(`WebSocket closed (${reason}); not auto-reconnecting.`);
      } else {
        console.warn('WebSocket disconnected:', reason);
      }
    });

    this.socket.on('connect_error', (err) => {
      console.error('WebSocket connection error:', err);
    });
  }

  disconnect(): void {
    if (this.socket) {
      console.log('Disconnecting WebSocket...');
      this.socket.disconnect();
      this.socket = null;
    }
  }

  /**
   * The events the server pushes, as an Observable that outlives any one socket.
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
  listen<T>(eventName: string): Observable<T> {
    return new Observable<T>((observer) => {
      const handler = (payload: unknown) => observer.next(payload as T);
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

  /**
   * Send an event on the current connection.
   *
   * Socket.IO buffers an emit made between `connect()` and the handshake, so calling this right
   * after `connect()` is safe. With no socket at all there is no session to report to: the events
   * this client sends are presence updates, which mean nothing for a browser that is not connected,
   * so the call is a no-op rather than an error.
   */
  emit(eventName: string, data: unknown): void {
    this.socket?.emit(eventName, data);
  }

  private dispatch(eventName: string, payload: unknown): void {
    // Copied before iterating: a handler may unsubscribe itself (`take(1)`) while being called.
    for (const handler of [...(this.subscribers.get(eventName) ?? [])]) handler(payload);
  }

  ngOnDestroy() {
    this.disconnect();
  }
}