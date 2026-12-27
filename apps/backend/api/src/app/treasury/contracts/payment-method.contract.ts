import type { PaymentSettlementKind, PaymentStatement } from '@virtex/shared/types';
import type { Queryable } from '../../common/database/queryable';
import { BadRequestError } from '../../i18n/localized.exception';

/** What a request says of a payment: the company's method by code, or only how it settles. */
export interface StatedPayment {
  paymentMethodCode?: string | null;
  paymentMethod?: PaymentSettlementKind | null;
}

/** `ach` and ` Ach ` are the same code. */
export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * How the method of that code settles in that company, retired ones included — a document keeps the
 * method it was paid with after the company stops taking it. Null where the company has none.
 */
export async function settlementKindOf(db: Queryable, organizationId: string, code: string | null | undefined): Promise<PaymentSettlementKind | null> {
  if (!code?.trim()) return null;
  const [method] = (await db.query(`SELECT "kind" FROM "payment_methods" WHERE "organization_id" = $1 AND "code" = $2`, [
    organizationId,
    normalizeCode(code),
  ])) as Array<{ kind: PaymentSettlementKind }>;
  return method?.kind ?? null;
}

/**
 * How a new document was paid, for every document that says it: an invoice, a receipt.
 *
 * With a code, how it settles is what the company's own catalogue says of that method, not what the
 * request says: «ZELLE, paid in cash» is answered «ZELLE, a transfer». A method the company does not
 * have, or has retired, is refused rather than replaced. Without one, it is what the request states
 * or, where it states nothing, `otherwise`.
 */
export async function statedPayment(
  db: Queryable,
  organizationId: string,
  stated: StatedPayment,
  otherwise: PaymentSettlementKind,
): Promise<PaymentStatement> {
  if (!stated.paymentMethodCode?.trim()) return { kind: stated.paymentMethod ?? otherwise, code: null };
  const code = normalizeCode(stated.paymentMethodCode);
  const [method] = (await db.query(
    `SELECT "kind" FROM "payment_methods" WHERE "organization_id" = $1 AND "code" = $2 AND "is_active"`,
    [organizationId, code],
  )) as Array<{ kind: PaymentSettlementKind }>;
  if (!method) throw new BadRequestError('treasury.payment_method_unknown', { code });
  return { kind: method.kind, code };
}
