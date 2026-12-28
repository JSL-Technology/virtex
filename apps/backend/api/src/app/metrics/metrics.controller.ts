import { Controller, Get, Headers, Res } from '@nestjs/common';
import { Environment } from '../config/environment';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import { timingSafeEqual } from 'crypto';
import { NotFoundError } from '../i18n/localized.exception';
import { Public } from '../security/decorators/public.decorator';
import { ClusterGauges } from '../shared/observability/cluster-gauges';
import { InModule } from '../shared/product-scope/product-scope';
import { bearerToken } from '../common/http/bearer-token';

/**
 * `GET /metrics` for the scraper, and for nobody else (audit 2026-12-12, operations).
 *
 * The library's controller answered behind the user session: a scraper has none, and every signed-in
 * user of any tenant could read the process's telemetry. Here the route is outside the session and
 * guarded by its own bearer token, `METRICS_TOKEN`; without one configured the route does not exist
 * (404), so a deployment that forgot to set it exposes nothing rather than everything.
 */
@InModule('plataforma')
@Controller()
export class MetricsController extends PrometheusController {
  constructor(
    private readonly config: Environment,
    private readonly clusterGauges: ClusterGauges,
  ) {
    super();
  }

  @Get()
  @Public()
  override async index(@Res({ passthrough: true }) response: unknown, @Headers('authorization') authorization?: string): Promise<string> {
    const token = this.config.get('METRICS_TOKEN')?.trim();
    const presented = bearerToken(authorization);
    if (!token || !presented || !sameSecret(presented, token)) throw new NotFoundError('common.not_found');
    await this.clusterGauges.load();
    return super.index(response);
  }
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
