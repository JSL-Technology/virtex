import { Controller, Get, Headers, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import { timingSafeEqual } from 'crypto';
import { NotFoundError } from '../i18n/localized.exception';
import { Public } from '../security/decorators/public.decorator';
import { ClusterGauges } from '../shared/observability/cluster-gauges';
import { InModule } from '../shared/product-scope/product-scope';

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
    private readonly config: ConfigService,
    private readonly clusterGauges: ClusterGauges,
  ) {
    super();
  }

  @Get()
  @Public()
  override async index(@Res({ passthrough: true }) response: unknown, @Headers('authorization') authorization?: string): Promise<string> {
    const token = this.config.get<string>('METRICS_TOKEN')?.trim();
    const presented = bearerToken(authorization);
    if (!token || !sameSecret(presented, token)) throw new NotFoundError('common.not_found');
    await this.clusterGauges.load();
    return super.index(response);
  }
}

/**
 * The credential of an `Authorization: Bearer …` header, read without a regular expression: the
 * header is the caller's, and a pattern like `\s+(.+)` backtracks on a long run of spaces (CodeQL
 * js/polynomial-redos). Anything longer than a token can be is refused unread.
 */
function bearerToken(header: string | undefined): string {
  if (!header || header.length > 512) return '';
  const value = header.trim();
  if (value.slice(0, 7).toLowerCase() !== 'bearer ') return '';
  return value.slice(7).trim();
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
