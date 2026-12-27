import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ServerMessage } from '@virtex/shared/types';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { ConfiguredIoAdapter } from './configured-io.adapter';
import { EventsGateway, type RealtimeServer, SOCKET_REVALIDATE_EVERY_MS } from './events.gateway';

/** `describe` when Redis is configured, `describe.skip` otherwise (see jest.global-setup). */
const describeWithRedis: jest.Describe = process.env['REDIS_HOST'] ? describe : describe.skip;
const REDIS = { host: process.env['REDIS_HOST'] ?? 'localhost', port: Number(process.env['REDIS_PORT'] ?? 6379) };
/** Nothing listens there. */
const NO_REDIS = { host: '127.0.0.1', port: 1 };

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

interface Claims {
  id: string;
  organizationId?: string;
  sessionId?: string;
}

/** What Identity answers: these suites are about the channel, not about who may enter. */
const ended = new Set<string>();
const claimsOf = (cookie: string): Claims | null => (cookie.startsWith('who=') ? JSON.parse(decodeURIComponent(cookie.slice(4))) : null);
const identity = {
  authenticate: async (cookie: string) => {
    const claims = claimsOf(cookie);
    if (claims && ended.has(claims.sessionId ?? claims.id)) throw new Error('AUTH_SESSION_EXPIRED');
    return claims;
  },
  revalidate: async (cookie: string) => {
    const claims = claimsOf(cookie);
    return Boolean(claims) && !ended.has(claims?.sessionId ?? '') && !ended.has(claims?.id ?? '');
  },
};

/** One copy of the API: its own process as far as Socket.IO can tell, sharing only Redis. */
class Replica {
  private readonly http: HttpServer = createServer();
  private readonly adapter: ConfiguredIoAdapter;
  readonly gateway = new EventsGateway(identity as never);

  constructor(redis: { host: string; port: number }) {
    this.adapter = new ConfiguredIoAdapter(this.http as never, { http: [], websocket: [] }, redis);
  }

  async start(): Promise<this> {
    const server = this.adapter.createIOServer(0) as unknown as RealtimeServer;
    this.gateway.server = server;
    this.gateway.afterInit(server);
    server.on('connection', (socket) => {
      socket.on('disconnect', () => void this.gateway.handleDisconnect(socket));
      void this.gateway.handleConnection(socket);
    });
    await new Promise<void>((resolve) => this.http.listen(0, '127.0.0.1', resolve));
    return this;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await this.gateway.server.close();
    await this.adapter.dispose();
  }
}

/** A window somebody has open, with everything it was told. */
class Window {
  readonly heard: Array<[ServerMessage, unknown]> = [];
  readonly socket: ClientSocket;

  constructor(replica: Replica, claims: Claims | null) {
    this.socket = io(replica.url, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: { cookie: claims ? `who=${encodeURIComponent(JSON.stringify(claims))}` : 'other=1' },
    });
    this.socket.onAny((name: ServerMessage, payload: unknown) => this.heard.push([name, payload]));
  }

  presence(): unknown[] {
    return this.heard.filter(([name]) => name === 'user-status-update').map(([, payload]) => payload);
  }
}

const until = async (condition: () => boolean, what: string): Promise<void> => {
  const limit = Date.now() + 4_000;
  while (!condition()) {
    if (Date.now() > limit) throw new Error(`Never happened: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
/** Long enough for a message that should not arrive to have arrived. */
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 150));

describeWithRedis('EventsGateway · two replicas of the API', () => {
  let here: Replica;
  let there: Replica;
  const windows: Window[] = [];

  /** Opened, and admitted: a window hears its own arrival. */
  async function open(replica: Replica, claims: Claims & { organizationId: string }): Promise<Window> {
    const window = new Window(replica, claims);
    windows.push(window);
    await until(() => window.presence().length > 0, `${claims.id} connected`);
    return window;
  }

  beforeAll(async () => {
    [here, there] = await Promise.all([new Replica(REDIS).start(), new Replica(REDIS).start()]);
    // Each one is subscribed once the other can be asked.
    await until(() => here.gateway.server.of('/').adapter !== undefined, 'started');
    await aMoment();
  });
  afterEach(async () => {
    windows.splice(0).forEach(({ socket }) => socket.disconnect());
    ended.clear();
    await until(() => [here, there].every(({ gateway }) => gateway.server.of('/').sockets.size === 0), 'every window closed');
    await aMoment();
  });
  afterAll(() => Promise.all([here.stop(), there.stop()]));

  it('tells a person wherever their windows are connected', async () => {
    const one = await open(here, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    const other = await open(there, { id: 'ana', organizationId: ORG_B, sessionId: 's2' });
    const someoneElse = await open(there, { id: 'luis', organizationId: ORG_A, sessionId: 's3' });

    here.gateway.sendToUser('ana', 'import-progress', { batchId: 'b', progress: 50, processed: 1, total: 2 });

    const told = (window: Window) => window.heard.some(([name]) => name === 'import-progress');
    await until(() => told(one) && told(other), 'both windows told');
    await aMoment();
    expect(told(someoneElse)).toBe(false);
  });

  // It used to reach every socket of the server: staff names and working hours, to other companies.
  it('announces who comes only to their company', async () => {
    const colleague = await open(there, { id: 'luis', organizationId: ORG_A, sessionId: 's3' });
    const stranger = await open(there, { id: 'eva', organizationId: ORG_B, sessionId: 's4' });

    await open(here, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });

    await until(() => colleague.presence().length === 2, 'the colleague told');
    await aMoment();
    expect(colleague.presence()).toContainEqual({ userId: 'ana', isOnline: true });
    expect(stranger.presence()).toEqual([{ userId: 'eva', isOnline: true }]);
  });

  it('says somebody left when their last window closes, not while another replica holds one', async () => {
    const colleague = await open(here, { id: 'luis', organizationId: ORG_A, sessionId: 's3' });
    const first = await open(here, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    const last = await open(there, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    const gone = () => colleague.presence().some((said) => (said as { isOnline: boolean }).isOnline === false);

    first.socket.disconnect();
    await aMoment();
    expect(gone()).toBe(false);

    last.socket.disconnect();
    await until(gone, 'announced as gone');
  });

  // Counted by person and not by company, closing the window of one said nothing in it.
  it('says somebody left a company though they keep another one open', async () => {
    const colleague = await open(here, { id: 'luis', organizationId: ORG_A, sessionId: 's3' });
    const inA = await open(here, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    await open(here, { id: 'ana', organizationId: ORG_B, sessionId: 's1' });

    inA.socket.disconnect();
    await until(() => colleague.presence().some((said) => (said as { isOnline: boolean }).isOnline === false), 'gone from A');
  });

  it('knows who of a company is connected, whichever replica holds them', async () => {
    await open(here, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    await open(there, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    await open(there, { id: 'luis', organizationId: ORG_A, sessionId: 's3' });
    await open(there, { id: 'eva', organizationId: ORG_B, sessionId: 's4' });

    expect((await here.gateway.connectedMembers(ORG_A)).sort()).toEqual(['ana', 'luis']);
    expect(await there.gateway.connectedMembers(ORG_B)).toEqual(['eva']);
  });

  describe('a session that is over', () => {
    it('hangs up on its windows on every replica, saying why first', async () => {
      const near = await open(here, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
      const far = await open(there, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
      const colleague = await open(there, { id: 'luis', organizationId: ORG_A, sessionId: 's3' });

      here.gateway.endSessions({ userId: 'ana', sessionIds: ['s1'], cause: 'blocked_by_administrator' });

      await until(() => !near.socket.connected && !far.socket.connected, 'both hung up');
      for (const window of [near, far]) expect(window.heard).toContainEqual(['force-logout', { cause: 'blocked_by_administrator' }]);
      expect(colleague.socket.connected).toBe(true);
      expect(colleague.heard.map(([name]) => name)).not.toContain('force-logout');
    });

    it('leaves the person’s other sessions alone, and gives no reason when nobody else ended it', async () => {
      const closed = await open(there, { id: 'ana', organizationId: ORG_A, sessionId: 's1' });
      const phone = await open(there, { id: 'ana', organizationId: ORG_A, sessionId: 's2' });

      here.gateway.endSessions({ userId: 'ana', sessionIds: ['s1'] });

      await until(() => !closed.socket.connected, 'hung up');
      await aMoment();
      expect(closed.heard.map(([name]) => name)).not.toContain('force-logout');
      expect(phone.socket.connected).toBe(true);
    });

    it('takes with any of them a window whose token names none', async () => {
      const unnamed = await open(there, { id: 'ana', organizationId: ORG_A });
      here.gateway.endSessions({ userId: 'ana', sessionIds: ['s1'] });
      await until(() => !unnamed.socket.connected, 'hung up');
    });
  });
});

describe('EventsGateway · one replica, with Redis away', () => {
  let replica: Replica;
  const opened: Window[] = [];

  async function open(claims: Claims & { organizationId: string }): Promise<Window> {
    const window = new Window(replica, claims);
    opened.push(window);
    await until(() => window.presence().length > 0, `${claims.id} connected`);
    return window;
  }

  beforeAll(async () => {
    replica = await new Replica(NO_REDIS).start();
  });
  afterEach(async () => {
    opened.splice(0).forEach(({ socket }) => socket.disconnect());
    ended.clear();
    await until(() => replica.gateway.server.of('/').sockets.size === 0, 'every window closed');
  });
  afterAll(() => replica.stop());

  it.each([
    ['no acceptable token', null],
    ['a token that names no company', { id: 'ana' }],
    ['a session already over', { id: 'ana', organizationId: ORG_A, sessionId: 'over' }],
  ])('does not admit %s', async (_, claims) => {
    ended.add('over');
    const window = new Window(replica, claims);
    let closed = false;
    window.socket.on('disconnect', () => (closed = true));
    await until(() => closed, 'refused');
    expect(window.heard).toEqual([]);
  });

  it('goes on telling its own windows, and hanging up on them', async () => {
    const window = await open({ id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    replica.gateway.endSessions({ userId: 'ana', sessionIds: ['s1'], cause: 'closed_by_administrator' });
    await until(() => !window.socket.connected, 'hung up');
    expect(window.heard).toContainEqual(['force-logout', { cause: 'closed_by_administrator' }]);
  });

  it('does not pass half an answer for who is connected', async () => {
    await open({ id: 'ana', organizationId: ORG_A, sessionId: 's1' });
    await expect(replica.gateway.connectedMembers(ORG_A)).rejects.toMatchObject({ messageKey: 'users.presence_unavailable' });
  });

  describe('re-checking who is inside', () => {
    const later = () => Date.now() + SOCKET_REVALIDATE_EVERY_MS + 1;

    it('hangs up on whoever may no longer be there: a suspended member, a blocked account', async () => {
      const gone = await open({ id: 'ana', organizationId: ORG_A, sessionId: 's1' });
      const stays = await open({ id: 'luis', organizationId: ORG_A, sessionId: 's3' });
      ended.add('ana');

      // Not before its turn.
      await replica.gateway.revalidateSockets();
      await aMoment();
      expect(gone.socket.connected).toBe(true);

      await replica.gateway.revalidateSockets(later());
      await until(() => !gone.socket.connected, 'hung up');
      expect(stays.socket.connected).toBe(true);
    });

    it('stops its timer with the module', () => {
      const gateway = new EventsGateway(identity as never);
      gateway.onModuleInit();
      gateway.onModuleDestroy();
      expect((gateway as unknown as { revalidationTimer: unknown }).revalidationTimer).toBeNull();
    });
  });
});
