import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Repository } from 'typeorm';
import { Observable, from, of, switchMap, throwError } from 'rxjs';
import { catchError, concatMap } from 'rxjs/operators';
import { createHash } from 'crypto';
import { IDEMPOTENT_KEY } from './idempotency.constants';
import { IdempotencyRecord } from './idempotency-record.entity';
import { BadRequestError, ConflictError } from '../../i18n/localized.exception';
import { AuthenticatedRequest } from '@virtex/shared/util-auth';
import { InjectTenantRepository } from '../tenancy/tenant-unit-of-work';

/**
 * Makes a retry safe by remembering the first attempt.
 *
 * ## The order of operations is the design
 *
 * The record is inserted BEFORE the handler runs, and the unique index on
 * `(organization_id, key)` is what arbitrates. Two requests carrying the same key race to insert;
 * one wins and proceeds, the other gets a unique violation and learns that its twin is already
 * running. Deciding this in application code instead — read, then branch, then write — leaves the
 * window between the read and the write open, which is precisely the window a double click lands in.
 *
 * ## The three answers
 *
 * | Situation | Answer |
 * |---|---|
 * | No record | Execute, store the response, return it |
 * | Record completed, same body | Return the stored response. The effect happened once |
 * | Record in progress, or same key with a different body | 409. Never execute |
 *
 * A replayed response is the ORIGINAL response, including its status code. The client cannot tell a
 * retry from the first call, which is the point: it does not have to.
 */
/**
 * How long an «in progress» claim must be idle before a resumable handler may take it over: longer
 * than any request (the HTTP server's own timeout is shorter), so a live attempt is never stolen.
 */
export const STALE_CLAIM_MS = 120_000;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    @InjectTenantRepository(IdempotencyRecord)
    private readonly records: Repository<IdempotencyRecord>,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest & {
      headers: Record<string, string | undefined>;
      body: unknown;
      method: string;
      route?: { path?: string };
      url: string;
    }>();

    const key = request.headers['idempotency-key'];
    const organizationId = request.user?.organizationId;

    if (!organizationId) {
      // Nothing to scope the key to. The permission layer has already refused anonymous callers on
      // these routes; this only guards against a future route that forgets to.
      throw new BadRequestError('common.idempotency_requires_session');
    }

    if (!key || key.trim().length === 0) {
      // Refusing is the safe answer. Executing a transition that the client cannot retry means the
      // retry it will eventually make becomes a second posting.
      throw new BadRequestError('common.idempotency_key_required');
    }

    const endpoint = `${request.method} ${request.route?.path ?? request.url.split('?')[0]}`;
    const requestHash = createHash('sha256')
      .update(JSON.stringify(request.body ?? {}))
      .digest('hex');

    const handler = context.getHandler?.();
    const meta = (handler ? Reflect.getMetadata(IDEMPOTENT_KEY, handler) : undefined) as boolean | { resumable?: boolean } | undefined;
    const resumable = typeof meta === 'object' && meta !== null && meta.resumable === true;

    return from(this.claim(organizationId, key.trim(), endpoint, requestHash, resumable)).pipe(
      switchMap((claim) => {
        if (claim.replay) {
          const response = context.switchToHttp().getResponse<{ status: (code: number) => void }>();
          if (claim.record.responseStatus) response.status(claim.record.responseStatus);
          return of(claim.record.responseBody);
        }

        return next.handle().pipe(
          // A failed attempt must not lock the key: the caller is entitled to fix the cause and try
          // the same logical operation again. Only a COMPLETED attempt is remembered — and the key
          // is released before the error reaches the caller, who may retry at once.
          catchError((error: unknown) =>
            from(
              this.records.delete({ id: claim.record.id }).catch((e) => {
                this.logger.error(`Could not release idempotency key after failure: ${e}`);
              }),
            ).pipe(switchMap(() => throwError(() => error))),
          ),
          // The attempt is recorded as completed BEFORE the response leaves, on the request's own
          // connection. It used to be an async `tap` nobody awaited: the update ran after the
          // response, once the tenant connection had been released, and under row-level security
          // it matched no row — the key stayed «in progress» and every retry of a request that HAD
          // succeeded was refused with 409, on the routes that move money. A failure to record is
          // logged and the result still returned: the operation committed, and releasing the key
          // would let a retry perform it twice.
          concatMap(async (body) => {
            const response = context.switchToHttp().getResponse<{ statusCode?: number }>();
            await this.records
              .update(
                { id: claim.record.id },
                {
                  status: 'completed',
                  responseStatus: response.statusCode ?? 200,
                  responseBody: body ?? null,
                  completedAt: new Date(),
                },
              )
              .catch((e) => this.logger.error(`Could not record the completion of idempotency key ${claim.record.id}: ${e}`));
            return body;
          }),
        );
      }),
    );
  }

  /**
   * Take ownership of the key, or report who already has it.
   *
   * The insert is the lock. `ON CONFLICT DO NOTHING` returns nothing when somebody else holds the
   * key, and the row is then read to decide between "replay this" and "refuse this".
   */
  private async claim(
    organizationId: string,
    key: string,
    endpoint: string,
    requestHash: string,
    resumable = false,
  ): Promise<{ replay: boolean; record: IdempotencyRecord }> {
    const inserted = await this.records
      .createQueryBuilder()
      .insert()
      .into(IdempotencyRecord)
      .values({ organizationId, key, endpoint, requestHash, status: 'in_progress' })
      .orIgnore()
      .returning('*')
      .execute();

    const claimed = inserted.raw?.[0] as IdempotencyRecord | undefined;
    if (claimed) return { replay: false, record: claimed };

    const existing = await this.records.findOne({ where: { organizationId, key } });
    if (!existing) {
      // The holder failed and released the key between our insert and this read. Refusing is the
      // conservative answer: the caller retries and wins the next race cleanly.
      throw new ConflictError('common.idempotency_key_in_progress');
    }

    if (existing.requestHash !== requestHash || existing.endpoint !== endpoint) {
      // Same name, different request. Neither executing nor replaying is right, so neither happens.
      throw new ConflictError('common.idempotency_key_reused');
    }

    if (existing.status === 'in_progress') {
      // A claim older than any request can last was left by an attempt that died after (or before)
      // its effect (P-01). Where the handler finds its own earlier effect by the key, the claim is
      // taken over — compare-and-set on its start, so only one retry wins — and the handler answers
      // with what the first attempt produced. Anywhere else, refusing stays the only safe answer.
      if (resumable && Date.now() - new Date(existing.createdAt).getTime() > STALE_CLAIM_MS) {
        const taken = await this.records
          .createQueryBuilder()
          .update(IdempotencyRecord)
          .set({ createdAt: () => 'now()' } as never)
          .where(`id = :id AND organization_id = :organizationId AND status = :status AND created_at < now() - (:stale * interval '1 millisecond')`, {
            id: existing.id,
            organizationId: existing.organizationId,
            status: 'in_progress',
            stale: STALE_CLAIM_MS,
          })
          .returning('*')
          .execute();
        const record = (taken.raw as IdempotencyRecord[] | undefined)?.[0];
        if (record) {
          this.logger.warn({ event: 'idempotency_claim_taken_over', endpoint, recordId: existing.id }, 'stale in-progress idempotency claim taken over');
          return { replay: false, record };
        }
      }
      throw new ConflictError('common.idempotency_key_in_progress');
    }

    return { replay: true, record: existing };
  }
}
