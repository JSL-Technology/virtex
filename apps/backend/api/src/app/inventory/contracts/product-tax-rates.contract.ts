import { In, type EntityManager } from 'typeorm';
import { Product } from '../entities/product.entity';
import { effectiveProductTaxRate } from './sellable-product.contract';

/**
 * The rate each of these products is taxed at when a document does not say another, given the
 * company's standard one on the document's date. A product that is not the company's is not in the answer.
 */
export async function productTaxRates(
  manager: EntityManager,
  organizationId: string,
  productIds: Iterable<string>,
  standardRate: number,
): Promise<Map<string, number>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const products = await manager.find(Product, {
    select: { id: true, taxTreatment: true, taxRate: true },
    where: { id: In(ids), organizationId },
  });
  return new Map(products.map((product) => [product.id, effectiveProductTaxRate(product, standardRate)]));
}
