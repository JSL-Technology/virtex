import type { EntityManager } from 'typeorm';
import type { PurchaseTaxRates } from '@virtex/shared/types';
import { productTaxRates } from '../inventory/contracts/product-tax-rates.contract';
import { companyCountryOf } from '../organizations/contracts/company.contract';
import { isSupplierAbroad } from '../suppliers/contracts/supplier-abroad';
import { Supplier } from '../suppliers/entities/supplier.entity';
import {
  allowedTaxFractions,
  assertAllowedTaxRate,
  documentTaxRatesOn,
  standardSalesTaxRate,
  type DocumentTaxRates,
} from '../taxes/contracts/document-tax-rates.contract';
import { isAmongRates } from '../common/money';

/** What the rate of a purchase depends on. */
export interface PurchaseTaxFacts {
  /** The day of the document, `YYYY-MM-DD`: its law decides. */
  date: string;
  supplierId?: string | null;
}

export interface PurchaseTaxQuestion extends PurchaseTaxFacts {
  lines: ReadonlyArray<{ productId?: string | null; taxRate?: number | null }>;
  /**
   * The rates were stated in an earlier document —a quotation, an agreement, the last order— and not
   * by whoever writes this one. A supplier agrees on a price; the tax is the law's, and changes with it.
   */
  carriedOver?: boolean;
}

/** The rates in force, and the one of a line that says none and whose product has none of its own. */
async function inForce(
  manager: EntityManager,
  organizationId: string,
  { date, supplierId }: PurchaseTaxFacts,
): Promise<{ rates: DocumentTaxRates; allowed: number[] | null; general: number; abroad: boolean }> {
  const country = await companyCountryOf(manager, organizationId);
  const rates = await documentTaxRatesOn(manager, organizationId, country, date);
  const supplier = supplierId ? await manager.findOne(Supplier, { where: { id: supplierId, organizationId } }) : null;
  const abroad = isSupplierAbroad(supplier, country);
  return { rates, allowed: allowedTaxFractions(rates), general: abroad ? 0 : await standardSalesTaxRate(manager, organizationId, date), abroad };
}

/** What the form of a purchase offers on its lines. */
export async function purchaseTaxRatesOffered(manager: EntityManager, organizationId: string, facts: PurchaseTaxFacts): Promise<PurchaseTaxRates> {
  const { allowed, general, abroad } = await inForce(manager, organizationId, facts);
  return { taxRates: allowed ?? [], usualTaxRate: abroad ? 0 : general || null };
}

/**
 * The consumption-tax rate of each line of an order, a quotation or an agreement.
 *
 * It was whatever the request said, and nothing when it said nothing: an order at 17 % was taken, and
 * the ones the assistant drafts or a requisition turns into were all without tax, so whoever approved
 * them approved less than the bill would come to (audit of 27-dic-2026, FU-44).
 *
 * A stated rate has to be one the law or the company has on that day, or it is refused where it is
 * typed. One carried over from an earlier document that the law has since changed gives way to the one
 * a line has when nobody states any: none from a supplier abroad, the product's own, or the general.
 */
export async function purchaseTaxRates(manager: EntityManager, organizationId: string, question: PurchaseTaxQuestion): Promise<number[]> {
  const { rates, allowed, general, abroad } = await inForce(manager, organizationId, question);
  const isStated = ({ taxRate }: { taxRate?: number | null }): boolean => {
    if (taxRate === null || taxRate === undefined) return false;
    // No tax at all is always possible: an exempt good, or a supplier who charges none.
    if (taxRate === 0 || !allowed || isAmongRates(allowed, taxRate)) return true;
    if (!question.carriedOver) assertAllowedTaxRate(taxRate, rates);
    return false;
  };
  const stated = question.lines.map(isStated);
  const asked = question.lines.flatMap((line, index) => (stated[index] || abroad ? [] : (line.productId ?? [])));
  const ofProducts = await productTaxRates(manager, organizationId, asked, general);
  return question.lines.map((line, index) =>
    stated[index] ? (line.taxRate as number) : (ofProducts.get(line.productId ?? '') ?? general),
  );
}
