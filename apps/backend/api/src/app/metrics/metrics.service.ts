
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Counter, Gauge } from 'prom-client';
import { InjectMetric } from '@willsoto/nestjs-prometheus';

@Injectable()
export class MetricsService {
  constructor(
    @InjectMetric('saas_limit_hit_total') public limitHitCounter: Counter<string>,
    @InjectMetric('saas_webhook_failure_total') public webhookFailureCounter: Counter<string>,
    @InjectMetric('payment_provider_info') public paymentProviderInfo: Gauge<string>,
    @InjectMetric('virtex_build_info') buildInfo: Gauge<string>,
    config: ConfigService,
  ) {
    const known = (name: string) => config.get<string>(name) || 'unknown';
    buildInfo.set({ version: known('APP_VERSION'), commit: known('GIT_COMMIT') }, 1);
  }
}
