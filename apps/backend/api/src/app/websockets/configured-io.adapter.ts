import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';

import type { RedisConnectionOptions } from '../cache/redis.config';
import { CorsOrigins } from '../shared/http/cors-origins';

/** What the adapter sends without waiting for the outcome. */
const UNATTENDED = ['publish', 'subscribe', 'psubscribe', 'unsubscribe', 'punsubscribe'] as const;

/** How long a question to the other replicas waits for all of them. */
export const REPLICAS_ANSWER_WITHIN_MS = 2_000;

/**
 * The Socket.IO server: its allowed origins taken from configuration, and its rooms shared by every
 * replica of the API.
 *
 * ## Why an adapter and not the decorator
 *
 * `@WebSocketGateway({ cors: ... })` is evaluated when the class is IMPORTED, which happens before
 * `ConfigModule` has loaded `.env` — so a decorator that tried to read the configuration would
 * read whatever `process.env` happened to hold at import time, and silently fall back in exactly
 * the deployments that matter. That is why the origin ended up hardcoded in the first place.
 *
 * An adapter is constructed from the running application, after configuration is resolved, and the
 * options it returns override whatever the decorator declared. So the gateway keeps a bare
 * decorator and this decides — one rule, applied where the rule can actually be read.
 *
 * `credentials: true` is required: the handshake authenticates with the same httpOnly cookies the
 * HTTP API uses, and a browser will not attach them to a cross-origin upgrade without it. That is
 * also precisely why the origin list must not include a value nobody chose.
 *
 * ## Why Redis
 *
 * A window is connected to one replica and what it must hear can happen on any. Each replica keeps
 * its own sockets, so without this a notice, or the reason of a forced sign-out, reached a window
 * only when the balancer happened to have sent both to the same place. Redis is already required
 * by the deployment. It is transport, not storage: with it away, each replica goes on serving its
 * own sockets, and what was not told is read from the database on the next request.
 */
export class ConfiguredIoAdapter extends IoAdapter {
  private readonly logger = new Logger(ConfiguredIoAdapter.name);
  private readonly connections: Redis[] = [];

  constructor(
    app: INestApplicationContext,
    private readonly origins: CorsOrigins,
    private readonly redis: RedisConnectionOptions,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      cors: {
        // The same list `app.enableCors` was given. Not a wildcard: with `credentials: true` a
        // wildcard is rejected by browsers anyway, and reflecting the request's own origin would
        // make the allow-list decorative.
        origin: [...this.origins.http],
        credentials: true,
      },
    }) as Server;
    server.adapter(this.acrossReplicas());
    return server;
  }

  override async dispose(): Promise<void> {
    await super.dispose();
    await Promise.allSettled(
      // Asked to a Redis that is not there, `quit` waits for it to come back.
      this.connections.map((connection) => (connection.status === 'ready' ? connection.quit() : connection.disconnect())),
    );
  }

  private acrossReplicas(): ReturnType<typeof createAdapter> {
    // Two connections: one that is subscribed can do nothing else. A message nobody could be told in
    // time is worth nothing later; a subscription waits for Redis for as long as it takes.
    return createAdapter(this.connection(1), this.connection(null), {
      key: 'virtex:ws',
      requestsTimeout: REPLICAS_ANSWER_WITHIN_MS,
    });
  }

  private connection(maxRetriesPerRequest: number | null): Redis {
    const connection = new Redis({ ...this.redis, maxRetriesPerRequest });
    // It retries every couple of seconds: said once when it goes, and once when it is back.
    let away = false;
    connection.on('error', (error) => {
      if (!away) this.logger.warn({ event: 'ws_redis_unavailable' }, `This replica is on its own: ${error.message}`);
      away = true;
    });
    connection.on('ready', () => {
      if (away) this.logger.log({ event: 'ws_redis_back' }, 'Told what happens on the other replicas again');
      away = false;
    });
    // With Redis away each of these was an unhandled rejection, and one of those ends the process.
    for (const command of UNATTENDED) {
      const send = connection[command].bind(connection) as (...args: unknown[]) => Promise<unknown>;
      Object.assign(connection, {
        [command]: (...args: unknown[]) =>
          send(...args).catch((error: Error) => {
            this.logger.warn({ event: 'ws_replicas_not_told', command }, `The other replicas were not told: ${error.message}`);
          }),
      });
    }
    this.connections.push(connection);
    return connection;
  }
}
