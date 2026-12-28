import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata, UseInterceptors, applyDecorators } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuditedRecord } from '@virtex/shared/types';
import { Observable, concatMap, from, map } from 'rxjs';
import { AccessAuditPort } from './access-audit.contract';

const AUDIT_ACCESS_KEY = 'virtex:audit-access';

export interface AuditAccessOptions {
  /** What was looked at, as the audit trail names it: `general_ledger`, `report_606`, `payroll`. */
  entity: AuditedRecord;
  /** `READ` for looking at it in the product; `EXPORT` for taking a copy away. */
  action: 'READ' | 'EXPORT';
  /**
   * Which route or query parameters identify the thing accessed — a period, a ledger, an account.
   *
   * Recorded on the row, because "somebody read a report" is not an audit trail; "somebody read
   * the general ledger of the consolidated ledger for December" is.
   */
  identifiers?: string[];
}

interface AccessRequest {
  user?: { id?: string; organizationId?: string };
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  ip?: string;
  method?: string;
  url?: string;
}

/**
 * The other half of an audit trail: who looked.
 *
 * An accounting product shipped with an audit of every change to financial data and none at all of
 * access to it. Who opened the general ledger, who exported the 607 for a period they do not work
 * on, who pulled the customer list the week before resigning — none of it left a trace. For a tenant
 * under external audit, or subject to SOX, an access log is not a feature request.
 *
 * The row is written after the handler succeeds. A request that was refused — by the permission
 * guard, by the tenant scope — did not access anything, and recording it as an access would make
 * the log's central claim false.
 */
@Injectable()
export class AuditAccessInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AccessAuditPort,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<AuditAccessOptions | undefined>(AUDIT_ACCESS_KEY, context.getHandler());
    if (!options) return next.handle();
    const request = context.switchToHttp().getRequest<AccessRequest>();

    // The row is written INSIDE the stream and awaited before the value goes out. It used to be
    // fired from `tap` with `void`: the response completed, TenantConnectionInterceptor reset and
    // released the request's pinned connection, and the save — which opens a transaction — landed
    // on that connection in between. The connection went back to the pool mid-transaction, kept
    // its locks, and every later request that touched the same rows waited forever (see QA C-01).
    return next.handle().pipe(concatMap((value) => from(this.record(options, request)).pipe(map(() => value))));
  }

  private async record(options: AuditAccessOptions, request: AccessRequest): Promise<void> {
    const userId = request.user?.id;
    if (!userId) return;
    // What was accessed, not merely that something was. A row saying "read a report" answers no
    // question anybody would ask this table.
    const identifiers: Record<string, unknown> = {};
    for (const key of options.identifiers ?? []) {
      const value = request.params?.[key] ?? request.query?.[key];
      if (value !== undefined) identifiers[key] = value;
    }
    await this.audit.recordAccess({
      userId,
      organizationId: request.user?.organizationId ?? null,
      entity: options.entity,
      action: options.action,
      via: `${request.method ?? 'GET'} ${request.url ?? ''}`.trim(),
      identifiers,
      ipAddress: request.ip,
    });
  }
}

/**
 * Record that somebody read or exported financial data.
 *
 * Applied by hand, per endpoint, and deliberately so. An interceptor that logged every GET would
 * produce a table nobody can read and a table nobody reads is not a control — the point is that a
 * compliance officer can ask "who pulled the general ledger last quarter" and get an answer, which
 * requires the answer not to be buried under a million list refreshes.
 *
 * It brings its interceptor with it: as two decorators, one could be written without the other, and
 * the endpoint looked audited and was not. `AuditModule` is global and answers the port.
 */
export const AuditAccess = (options: AuditAccessOptions) =>
  applyDecorators(SetMetadata(AUDIT_ACCESS_KEY, options), UseInterceptors(AuditAccessInterceptor));
