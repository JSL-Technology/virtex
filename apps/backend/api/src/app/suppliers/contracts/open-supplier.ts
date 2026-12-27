import type { Queryable } from '../../common/database/queryable';
import { ConflictError } from '../../i18n/localized.exception';
import { SupplierStatus } from '../entities/supplier.entity';

/**
 * Whether a supplier can be bought from: the one answer, for what a field offers and for every
 * document that names one. A blocked supplier is neither asked, ordered from, billed nor paid
 * (audit 2026-11-07, CMP-17); a purchase order was the one that forgot to ask (audit 2026-12-27, FU-47).
 */
export const isSupplierOpen = (supplier: { status: SupplierStatus } | undefined | null): boolean => supplier?.status === SupplierStatus.ACTIVE;

/** The same inside a statement. */
export const supplierIsOpen = (alias: string): string => `${alias}."status" = '${SupplierStatus.ACTIVE}'`;

/** Refuses when any of these suppliers is blocked, saying which one and why it was. */
export async function assertSuppliersOpen(db: Queryable, organizationId: string, supplierIds: Iterable<string>): Promise<void> {
  const [blocked] = (await db.query(
    `SELECT s."name", s."blocked_reason" AS "reason" FROM "suppliers" s
      WHERE s."organization_id" = $1 AND s."id" = ANY($2::uuid[]) AND NOT ${supplierIsOpen('s')} ORDER BY s."name" LIMIT 1`,
    [organizationId, [...new Set(supplierIds)]],
  )) as Array<{ name: string; reason: string | null }>;
  if (blocked) throw new ConflictError('suppliers.blocked', { supplier: blocked.name, reason: blocked.reason ?? '' });
}
