import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { ForcedSignOutCause, ServerMessage, ServerMessages } from '@virtex/shared/types';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import { ServiceUnavailableError } from '../i18n/localized.exception';
import { REPLICAS_ANSWER_WITHIN_MS } from './configured-io.adapter';
import { SocketAuthenticatorPort } from './ports/socket-authenticator.port';

/** What a socket is known by once admitted. */
interface SocketIdentity {
  userId: string;
  organizationId: string;
  /** When its identity is next re-checked (see `revalidateSockets`). */
  nextCheckAt: number;
}

/** What one replica asks the others; the answer travels over Redis, so it says nothing else. */
interface BetweenReplicas {
  'connected-members': (organizationId: string, answer: (userIds: string[]) => void) => void;
  'has-room': (room: string, answer: (has: boolean) => void) => void;
}

type Outgoing = { [Name in ServerMessage]: (payload: ServerMessages[Name]) => void };
/** Windows only listen: nothing a client says is taken from the socket. */
export type RealtimeServer = Server<Record<string, never>, Outgoing, BetweenReplicas, SocketIdentity>;
type RealtimeSocket = Socket<DefaultEventsMap, Outgoing, BetweenReplicas, SocketIdentity>;

/** How often each socket's identity is re-checked. */
export const SOCKET_REVALIDATE_EVERY_MS = 5 * 60 * 1000;
/** How often the gateway looks for sockets that are due. */
const SOCKET_REVALIDATE_SWEEP_MS = 60 * 1000;

/**
 * The rooms a socket is in, which is all the gateway knows of who is connected.
 *
 * It used to keep its own maps of sockets by person. A map lives in one process, so with two
 * replicas a notice reached only the windows connected to the one that wrote it, and a person was
 * announced as gone while another replica still held them. Rooms are the server's, and the Redis
 * adapter (`ConfiguredIoAdapter`) makes them the same on every replica.
 */
const companyRoom = (organizationId: string) => `org:${organizationId}`;
const memberRoom = (organizationId: string, userId: string) => `member:${organizationId}:${userId}`;
const personRoom = (userId: string) => `user:${userId}`;
const sessionRoom = (sessionId: string) => `session:${sessionId}`;
/** A socket whose token names no session cannot be told from the person's others: it ends with any of them. */
const unattributedRoom = (userId: string) => `session-of:${userId}`;

/**
 * The live channel to the windows people have open. One-way: the server tells, the window listens.
 *
 * CORS is deliberately not declared here: a decorator is evaluated before configuration is loaded,
 * and a second rule for the same session once kept a developer's origin on production's list.
 * `ConfiguredIoAdapter` gives it the one the HTTP API uses.
 */
@WebSocketGateway()
export class EventsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy {
  @WebSocketServer()
  server: RealtimeServer;

  private readonly logger = new Logger(EventsGateway.name);
  private revalidationTimer: ReturnType<typeof setInterval> | null = null;
  private revalidating = false;

  constructor(
    // Who the socket belongs to is Identity's answer, not this gateway's: it used to verify tokens
    // and re-derive the session checks here by hand, and the copy drifted from the HTTP path.
    private readonly socketAuthenticator: SocketAuthenticatorPort,
  ) {}

  onModuleInit(): void {
    this.revalidationTimer = setInterval(() => void this.revalidateSockets(), SOCKET_REVALIDATE_SWEEP_MS);
    this.revalidationTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.revalidationTimer) clearInterval(this.revalidationTimer);
    this.revalidationTimer = null;
  }

  afterInit(server: RealtimeServer): void {
    server.on('connected-members', (organizationId, answer) => answer(this.connectedHere(organizationId)));
    server.on('has-room', (room, answer) => answer(this.isHere(room)));
  }

  async handleConnection(client: RealtimeSocket): Promise<void> {
    try {
      const cookieHeader = client.handshake.headers.cookie;
      // The revocation denylist, the token version, the account status and membership of the
      // organization are decided by Identity, as for an HTTP request. `null` is «no acceptable
      // token»; a rejection is a genuine token whose session or membership no longer holds.
      const principal = cookieHeader ? await this.socketAuthenticator.authenticate(cookieHeader) : null;
      // The company is the one the principal resolved to, not the one the token asserted. Without
      // one there is no room to be in, and refusing is clearer than a connection that hears nothing.
      if (!principal?.organizationId) {
        client.disconnect();
        return;
      }

      const { id: userId, organizationId, sessionId } = principal;
      client.data = { userId, organizationId, nextCheckAt: Date.now() + SOCKET_REVALIDATE_EVERY_MS };
      await client.join([
        companyRoom(organizationId),
        memberRoom(organizationId, userId),
        personRoom(userId),
        sessionId ? sessionRoom(sessionId) : unattributedRoom(userId),
      ]);

      // Presence belongs to the company: told to every socket, each company learned the names and
      // working hours of every other one's people. A second window repeats what is already known,
      // which changes nothing for whoever hears it.
      this.server.to(companyRoom(organizationId)).emit('user-status-update', { userId, isOnline: true });
    } catch {
      client.disconnect();
    }
  }

  /** Announced once the person's last window in the company is gone, on whichever replica it was. */
  async handleDisconnect(client: RealtimeSocket): Promise<void> {
    const { userId, organizationId } = client.data;
    if (!userId || !organizationId) return;
    try {
      const room = memberRoom(organizationId, userId);
      if (this.isHere(room) || (await this.inTime(this.server.serverSideEmitWithAck('has-room', room))).includes(true)) return;
      this.server.to(companyRoom(organizationId)).emit('user-status-update', { userId, isOnline: false });
    } catch (error) {
      // Whether another replica holds them is not known, and «gone» would be a guess. The people
      // screen asks again when it is opened.
      this.logger.warn({ event: 'ws_presence_unknown', userId }, `Could not ask the other replicas: ${(error as Error).message}`);
    }
  }

  /** To every window the person has open, in any of their companies, on any replica. */
  sendToUser<Name extends ServerMessage>(userId: string, name: Name, payload: ServerMessages[Name]): void {
    (this.server.to(personRoom(userId)) as { emit(event: ServerMessage, data: unknown): boolean }).emit(name, payload);
  }

  /**
   * Hangs up on the sockets of sessions that are over, saying why first when somebody ended them.
   *
   * A socket authenticates once and never makes another request, so nothing else would close it: it
   * kept receiving the company's events until its access token expired on its own.
   */
  endSessions({ userId, sessionIds, cause }: { userId: string; sessionIds: readonly string[]; cause?: ForcedSignOutCause }): void {
    const rooms = [...sessionIds.map(sessionRoom), unattributedRoom(userId)];
    if (cause) this.server.to(rooms).emit('force-logout', { cause });
    // The adapter hangs up on nobody by itself: it tells every replica, this one included, through
    // Redis. This replica's own are closed whatever becomes of that; the rest, at the latest, when
    // their identity is next re-checked.
    this.server.local.in(rooms).disconnectSockets(true);
    this.server.in(rooms).disconnectSockets(true);
  }

  /** Who of the company has a window open, on every replica. */
  async connectedMembers(organizationId: string): Promise<string[]> {
    let elsewhere: string[][];
    try {
      elsewhere = await this.inTime(this.server.serverSideEmitWithAck('connected-members', organizationId));
    } catch (error) {
      // Half an answer would show as absent the people another replica holds.
      this.logger.warn({ event: 'ws_presence_unavailable', organizationId }, `Not every replica answered: ${(error as Error).message}`);
      throw new ServiceUnavailableError('users.presence_unavailable');
    }
    return [...new Set([...this.connectedHere(organizationId), ...elsewhere.flat()])];
  }

  /** With Redis away the adapter neither answers nor fails, so whoever asks would wait for ever. */
  private async inTime<T>(answer: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('no answer from the other replicas')), REPLICAS_ANSWER_WITHIN_MS + 500);
    });
    try {
      return await Promise.race([answer, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private isHere(room: string): boolean {
    return this.server.of('/').adapter.rooms.has(room);
  }

  private connectedHere(organizationId: string): string[] {
    const people = new Set<string>();
    for (const { data } of this.server.of('/').sockets.values()) {
      if (data.organizationId === organizationId && data.userId) people.add(data.userId);
    }
    return [...people];
  }

  /**
   * Re-checks every socket of this replica that is due, and hangs up on those whose identity no
   * longer holds.
   *
   * A revoked session is told at once (`endSessions`); this covers everything else that ends
   * someone's right to hear a company's room —a membership suspended, a member removed, an account
   * blocked, a revocation lost while Redis was away— with the same rules as an HTTP request.
   */
  async revalidateSockets(now = Date.now()): Promise<void> {
    if (this.revalidating) return;
    this.revalidating = true;
    try {
      for (const socket of [...(this.server?.of('/').sockets.values() ?? [])]) {
        if (!socket.data.userId || (socket.data.nextCheckAt ?? 0) > now) continue;
        socket.data.nextCheckAt = now + SOCKET_REVALIDATE_EVERY_MS;

        const cookieHeader = socket.handshake.headers.cookie;
        const stillValid = cookieHeader ? await this.socketAuthenticator.revalidate(cookieHeader).catch(() => false) : false;
        if (stillValid) continue;

        socket.disconnect(true);
        this.logger.log(
          { event: 'ws_disconnected_on_revalidation', userId: socket.data.userId },
          'Socket closed because its identity no longer holds',
        );
      }
    } finally {
      this.revalidating = false;
    }
  }
}
