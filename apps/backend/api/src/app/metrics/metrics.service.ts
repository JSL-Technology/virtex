
import { Injectable } from '@nestjs/common';
import { Environment } from '../config/environment';
import { Counter, Gauge } from 'prom-client';
import { InjectMetric } from '@willsoto/nestjs-prometheus';

@Injectable()
export class MetricsService {
  constructor(
    @InjectMetric('saas_limit_hit_total') public limitHitCounter: Counter<string>,
    @InjectMetric('saas_webhook_failure_total') public webhookFailureCounter: Counter<string>,
    @InjectMetric('payment_provider_info') public paymentProviderInfo: Gauge<string>,
    @InjectMetric('virtex_build_info') buildInfo: Gauge<string>,
    config: Environment,
  ) {
    buildInfo.set({ version: config.get('APP_VERSION') || 'unknown', commit: config.get('GIT_COMMIT') || 'unknown' }, 1);
  }
}
