import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { REQUEST_LOG_CONTEXT, RequestLogContext } from '../observability/request-id';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryRunner } from 'typeorm';
import { Observable, defer, from, switchMap } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { AuthenticatedRequest } from '@virtex/shared/util-auth';
import { BUSY_RETRY_AFTER_SECONDS, ConnectionTurns, turnsFor } from './connection-turns';
import { TenantStore, runInTenantContext } from './tenant-context';
import { DEFAULT_TRANSACTION_GRACE_MS, openTenantConnection, returnTenantConnection } from './tenant-connection';
import { SHORT_LIVED_CONNECTIONS } from './short-lived-connections.decorator';

/**
 * Pins each request to one connection and stamps the tenant on it.
 *
 * ## Why a connection and not a transaction
 *
 * The tenant setting lives on a connection, so the request's queries have to share one. A
 * transaction would also achieve that, and would additionally force every read into a transaction
 * it does not need and change the semantics of the 96 places that open their own. Holding a query
 * runner gives the same connection affinity without imposing that.
 *
 * The cost is honest and worth naming: a request occupies a pool connection for its whole life,
 * including time spent on work that is not database work. For an ERP, where nearly every request is
 * database-bound anyway, that is a fair trade for an isolation guarantee the application cannot
 * forget to apply. The pool size becomes the concurrency limit, which is a knob rather than a
 * surprise: requests take turns for three quarters of it (`ConnectionTurns`), and the rest is there
 * for the second connection some of them need, without which the pool would lock up.
 *
 * ## Why RESET matters as much as SET
 *
 * The connection goes back to a shared pool. A setting left behind would be inherited by whoever
 * picks it up next — one tenant reading another's data through a stale variable, which is the exact
 * failure the policies exist to prevent. `finalize` runs on success, error and unsubscribe alike.
 *
 * Requests without a tenant — signing in, the health probe, a Stripe webhook — pass straight
 * through. They must: authentication runs before there is an organization to bind to.
 *
 * ## Por qué el contexto envuelve la suscripción
 *
 * Ver el comentario en `switchMap`. En resumen: un interceptor de dentro que aplaza
 * `next.handle()` tras una promesa ejecutaba el manejador fuera del contexto, y entonces el
 * inquilino no viajaba. Envolver la suscripción cubre a cualquier interceptor que aplace, no
 * solo al que lo hacía hoy.
 */
/**
 * `request <METHOD> <route pattern>` — what the audit triggers record as where a change came from.
 * The route's PATTERN (`/invoices/:id/issue`), never the URL: a URL carries ids and query strings,
 * and a setting is not where a request's parameters belong. Without a pattern, the method alone.
 */
export function requestOrigin(request: unknown): string {
  const r = request as { method?: string; routeOptions?: { url?: string }; route?: { path?: string } };
  const pattern = r.routeOptions?.url ?? r.route?.path;
  return ['request', r.method ?? '', pattern ?? ''].filter(Boolean).join(' ');
}

const keyOf = (user: unknown): string | null => (user as { apiKey?: { id: string } } | undefined)?.apiKey?.id ?? null;

/** The connection a request holds, and what gives up its turn to hold one. */
interface Pinned {
  runner: QueryRunner;
  store: TenantStore;
  turnOver: () => void;
}

/** How long a transaction left open by late work may run before it is rolled back. */
const TRANSACTION_GRACE_MS = DEFAULT_TRANSACTION_GRACE_MS;

@Injectable()
export class TenantConnectionInterceptor implements NestInterceptor {
  private readonly logger = new Logger(TenantConnectionInterceptor.name);

  private readonly turns: ConnectionTurns;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly reflector: Reflector,
  ) {
    const pool = (dataSource.options as { extra?: { max?: number; connectionTimeoutMillis?: number } } | undefined)?.extra;
    this.turns = new ConnectionTurns(turnsFor(pool?.max ?? 10), pool?.connectionTimeoutMillis || 30_000);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const organizationId = request.user?.organizationId;

    // For the access log line (OBS-02), which is written from the raw request after this returns.
    const raw = (request as unknown as { raw?: Record<symbol, RequestLogContext> }).raw;
    if (raw && request.user) {
      raw[REQUEST_LOG_CONTEXT] = { organizationId: organizationId ?? null, userId: request.user.id ?? null, apiKeyId: keyOf(request.user) };
    }

    if (!organizationId) return next.handle();

    // A route that waits minutes on something other than the database opens a connection per unit
    // of work itself (see `ShortLivedConnections`). It gets no pinned one: holding a pool slot idle
    // for the whole wait is how a handful of long requests stop the API for every tenant.
    if (this.reflector.getAllAndOverride<boolean>(SHORT_LIVED_CONNECTIONS, [context.getHandler(), context.getClass()])) {
      return next.handle();
    }

    return defer(() => {
      let pinned: Pinned | undefined;
      let over = false;
      // `finalize` runs on success, error and unsubscribe alike. The cleanup — a leaked transaction
      // rolled back after a grace period, RESET verified, the connection destroyed if anything about
      // its state is unknown — is the one every unit of work ends with. The turn passes on after it,
      // so the next request finds the connection back in the pool.
      const giveBack = (held: Pinned) => {
        held.store.ended = true;
        void returnTenantConnection(held.runner, { organizationId, graceMs: TRANSACTION_GRACE_MS }).finally(held.turnOver);
      };

      return from(
        this.pin(organizationId, request, context).then((held) => {
          // Whoever asked left while it was being prepared: nobody else would give it back.
          if (over) giveBack(held);
          else pinned = held;
          return held;
        }),
      ).pipe(
        switchMap(({ store }) => {
          // El contexto se abre alrededor de la SUSCRIPCIÓN, no de la construcción.
          //
          // `runInTenantContext(store, () => next.handle())` parecía bastar y no bastaba.
          // `next.handle()` devuelve un observable; quién ejecuta el manejador es quien se
          // SUSCRIBE a él. Cuando todos los interceptores de dentro llaman a `next.handle()` en
          // el acto, la suscripción cae dentro de la llamada y el almacén está puesto. Pero un
          // interceptor que APLAZA —`from(promesa).pipe(switchMap(() => next.handle()))`, que es
          // exactamente lo que hace el de idempotencia— llama al manejador en un microtask
          // posterior, y ese microtask heredaba un contexto sin inquilino: la transacción del
          // servicio cogía una conexión limpia del pool, sin `app.current_organization`, y las
          // políticas no veían NADA. No era un error visible, era una tabla vacía.
          //
          // Rompía las 17 rutas con `@Idempotent()`, que son justo las que mueven dinero:
          // contabilizar un asiento, aprobar y pagar una factura de proveedor, emitir una
          // factura, registrar un cobro, crear una orden de compra, dar de baja un activo, el
          // cierre anual y una transferencia de tesorería.
          return new Observable<unknown>((subscriber) =>
            runInTenantContext(store, () => next.handle().subscribe(subscriber)),
          );
        }),
        finalize(() => {
          over = true;
          if (pinned) giveBack(pinned);
        }),
      );
    });
  }

  /**
   * A connection of this request's own, in its turn, stamped with the company, the person and where
   * the request comes from (`openTenantConnection`). A turn that does not come in time is a 503 with
   * `Retry-After`; a connection whose stamp failed was already discarded, and its turn is given back.
   */
  private async pin(organizationId: string, request: AuthenticatedRequest, context: ExecutionContext): Promise<Pinned> {
    const turnOver = await this.turns.take().catch((error: unknown) => {
      this.logger.warn({ event: 'database_busy', organizationId }, 'No connection came free in time; the request is refused.');
      context.switchToHttp().getResponse<{ header?: (name: string, value: string) => void }>()?.header?.('Retry-After', String(BUSY_RETRY_AFTER_SECONDS));
      throw error;
    });
    try {
      const { runner, store } = await openTenantConnection(this.dataSource, organizationId, {
        kind: 'request',
        // Read by the audit trail: every document written during this request names its author,
        // address and, for a program, the API key it came with (audit 2026-10-31, AUD-01 — 71 of 71
        // invoice audit rows had no author). The person is also stamped on the connection
        // (`app.current_user_id`), for the person-scoped policies and the audit triggers.
        actor: {
          userId: request.user?.id ?? null,
          ipAddress: (request as { ip?: string }).ip ?? null,
          apiKeyId: keyOf(request.user),
        },
        impersonatorId: request.user?.isImpersonating ? (request.user.originalUserId ?? null) : null,
        origin: requestOrigin(request),
      });
      return { runner, store, turnOver };
    } catch (error) {
      turnOver();
      throw error;
    }
  }
}
