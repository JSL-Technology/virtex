import { EntityManager, In } from 'typeorm';
import { Supplier } from '../suppliers/entities/supplier.entity';

/**
 * The names of the suppliers a purchasing document mentions, read in one query with the document.
 *
 * The page that shows a request for quotation used to ask for each invited supplier on its own, by
 * `GET /suppliers/:id`: as many reads as suppliers, and none allowed to whoever may see purchases
 * but not the suppliers' file —who read a document of dashes—. A document says who it is with.
 */
export async function supplierNames(manager: EntityManager, organizationId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return new Map();
  const suppliers = await manager.find(Supplier, { where: { id: In(wanted), organizationId }, select: ['id', 'name'] });
  return new Map(suppliers.map(({ id, name }) => [id, name]));
}
