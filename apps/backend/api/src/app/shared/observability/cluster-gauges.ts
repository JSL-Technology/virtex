import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { Environment } from '../../config/environment';
import Redis from 'ioredis';
import { Gauge, register } from 'prom-client';
import { redisConnectionOptions } from '../../cache/redis.config';

/** The values of each gauge, by its name. */
export type Readings = Record<string, Array<{ labels: Record<string, string>; value: number }>>;

const KEY = 'metrics:cluster-gauges';
/** Older than this, nobody is measuring any more: better no value than one that no longer holds. */
const MAX_AGE_MS = 30 * 60 * 1000;

/**
 * Gauges that say something about the whole deployment, not about one process (audit 2026-12-18, R-14).
 *
 * One replica at a time runs the job that measures them, and it set them in its own memory. With two
 * replicas the other kept answering whatever it had measured last: an alert on a backlog sent hours
 * ago, or none on one that was growing. The job now leaves its readings in Redis, and every replica
 * answers the scraper with those. They are the same everywhere, so a rule takes their `max`.
 */
@Injectable()
export class ClusterGauges implements OnModuleDestroy {
  private readonly logger = new Logger(ClusterGauges.name);
  private readonly redis: Redis;
  private shown = new Set<string>();

  constructor(config: Environment) {
    // Bounded: a scrape, and the job that publishes, must not wait for a Redis that is down.
    this.redis = new Redis({ ...redisConnectionOptions(config), lazyConnect: true, commandTimeout: 2000 });
    this.redis.on('error', (error: Error) => this.logger.debug(`Redis: ${error.message}`));
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }

  /** Replaces what `topic` measured before. Never throws: telemetry does not stop the job it is about. */
  async publish(topic: string, readings: Readings): Promise<void> {
    try {
      await this.redis.hset(KEY, topic, JSON.stringify({ at: Date.now(), readings }));
    } catch (error) {
      this.logger.warn(`Las métricas de ${topic} no se publicaron: ${(error as Error).message}`);
    }
  }

  /** Puts the last readings in this process's registry, for the scrape about to be answered. */
  async load(): Promise<void> {
    let topics: Record<string, string> = {};
    try {
      topics = await this.redis.hgetall(KEY);
    } catch (error) {
      this.logger.warn(`Las métricas del despliegue no se pudieron leer: ${(error as Error).message}`);
    }
    for (const name of this.shown) gaugeNamed(name)?.reset();
    this.shown = new Set();
    for (const raw of Object.values(topics)) {
      const { at, readings } = JSON.parse(raw) as { at: number; readings: Readings };
      if (Date.now() - at > MAX_AGE_MS) continue;
      for (const [name, values] of Object.entries(readings)) {
        // A gauge this version does not have: another one is being rolled out.
        const gauge = gaugeNamed(name);
        if (!gauge) continue;
        this.shown.add(name);
        for (const { labels, value } of values) gauge.set(labels, value);
      }
    }
  }
}

function gaugeNamed(name: string): Gauge<string> | undefined {
  return register.getSingleMetric(name) as Gauge<string> | undefined;
}

/** Global: whichever job measures the deployment publishes without wiring a module. */
@Global()
@Module({ providers: [ClusterGauges], exports: [ClusterGauges] })
export class ClusterGaugesModule {}
