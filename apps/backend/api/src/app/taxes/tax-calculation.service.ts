import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  ComputedDocument,
  DocumentTaxInput,
  PurchaseTaxLineInput,
  PurchaseTaxResult,
  RatesInForce,
  SaleLineInput,
  TaxCalculation,
  TaxTreatment,
} from '../contracts/tax-calculation/tax-calculation.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { statutoryTaxRatesOn } from '../localization/contracts/statutory-tax-rates.contract';
import { organizationMarket } from '../organizations/contracts/market.contract';
import { Tax, TaxType } from './entities/tax.entity';
import { computeDocument } from './contracts/tax-engine';

const EPSILON = 1e-9;

/**
 * The tax engine, bound to the company's catalogue and its country's table (ARQ-05).
 *
 * Sales and purchases go through the same `computeDocument`: per line rounded to the currency's
 * minor units, totals as sums of rounded parts, every rate checked against what is in force on the
 * document's date. Before, a purchase multiplied the rate the request carried.
 */
@Injectable()
export class TaxCalculationService implements TaxCalculation {
  async ratesOn(manager: EntityManager, organizationId: string, date: string): Promise<RatesInForce> {
    const { country } = await organizationMarket(manager, organizationId);
    return {
      countryCode: country,
      tenantTaxRates: (await this.catalogueOn(manager, organizationId, date)).map((tax) => Number(tax.rate) / 100),
      statutoryTaxRates: await statutoryTaxRatesOn(manager, country, date),
      taxDate: date,
    };
  }

  computeDocument(input: DocumentTaxInput): ComputedDocument {
    return computeDocument(input);
  }

  async computeSale(
    manager: EntityManager,
    organizationId: string,
    sale: { date: string; currencyCode: string; lines: readonly SaleLineInput[]; alreadyCharged?: boolean },
  ): Promise<ComputedDocument> {
    // A sale already made is recorded at the rates it was charged: no table of rates constrains it.
    const constraint: Pick<DocumentTaxInput, 'countryCode' | 'tenantTaxRates' | 'statutoryTaxRates' | 'taxDate'> = sale.alreadyCharged
      ? { countryCode: null, tenantTaxRates: [], statutoryTaxRates: null, taxDate: sale.date }
      : withExemption(await this.ratesOn(manager, organizationId, sale.date));
    return computeDocument({
      ...constraint,
      currencyCode: sale.currencyCode,
      lines: sale.lines.map((line) => ({
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate,
        taxTreatment: line.taxRate > 0 ? TaxTreatment.TAXED : TaxTreatment.EXEMPT,
        isService: line.isService,
      })),
    });
  }

  async computePurchase(
    manager: EntityManager,
    organizationId: string,
    document: { date: string; currencyCode: string; lines: readonly PurchaseTaxLineInput[] },
  ): Promise<PurchaseTaxResult> {
    const { country } = await organizationMarket(manager, organizationId);
    const catalogue = await this.catalogueOn(manager, organizationId, document.date);
    const byId = new Map(catalogue.map((tax) => [tax.id, tax]));
    const rates: RatesInForce = {
      countryCode: country,
      tenantTaxRates: catalogue.map((tax) => Number(tax.rate) / 100),
      statutoryTaxRates: await statutoryTaxRatesOn(manager, country, document.date),
      taxDate: document.date,
    };

    const resolved = document.lines.map((line, index) => {
      if (line.taxId) {
        const tax = byId.get(line.taxId);
        // Not the company's, not a percentage, or not in force on the document's date.
        if (!tax) throw new BadRequestError('taxes.line_tax_not_applicable', { line: index + 1, date: document.date });
        const rate = Number(tax.rate) / 100;
        if (line.taxRate !== undefined && line.taxRate !== null && Math.abs(line.taxRate - rate) > EPSILON) {
          throw new BadRequestError('taxes.line_rate_differs_from_tax', {
            line: index + 1,
            rate: `${(line.taxRate * 100).toFixed(2)}%`,
            expected: `${(rate * 100).toFixed(2)}%`,
          });
        }
        return { taxId: tax.id, rate };
      }
      const rate = line.taxRate ?? 0;
      // A bare rate names its tax when exactly one of the company's taxes in force carries it — the
      // rule the migration linked the old lines by. Two taxes at the same rate stay unnamed: which
      // one the buyer meant is theirs to say, and the line shows in `purchase_tax_rate_exceptions`.
      const matching = rate > 0 ? catalogue.filter((tax) => Math.abs(Number(tax.rate) / 100 - rate) <= EPSILON) : [];
      return { taxId: matching.length === 1 ? matching[0].id : null, rate };
    });

    // A purchase line at no rate is outside the tax, and is never refused for it: a supplier that
    // is not registered, or an exempt good, invoices without tax in every market.
    const computed = computeDocument({
      ...withExemption(rates),
      currencyCode: document.currencyCode,
      lines: document.lines.map((line, index) => ({
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxTreatment: resolved[index].rate > 0 ? TaxTreatment.TAXED : TaxTreatment.EXEMPT,
        taxRate: resolved[index].rate,
        isService: false,
      })),
    });

    return {
      lines: computed.lines.map((line, index) => ({
        amount: line.subtotal,
        taxRate: resolved[index].rate,
        taxId: resolved[index].taxId,
        taxAmount: line.taxAmount,
      })),
      subtotal: computed.subtotal,
      taxTotal: computed.tax,
      total: computed.total,
    };
  }

  /** The company's percentage taxes in force on `date` (a fixed amount is not a rate, FAC-TX-01). */
  private async catalogueOn(manager: EntityManager, organizationId: string, date: string): Promise<Tax[]> {
    const query = manager
      .getRepository(Tax)
      .createQueryBuilder('tax')
      .where('tax.organizationId = :organizationId', { organizationId })
      .andWhere('tax.type = :type', { type: TaxType.PERCENTAGE })
      .andWhere('(tax.effectiveFrom IS NULL OR tax.effectiveFrom <= :date)', { date })
      .andWhere('(tax.effectiveTo IS NULL OR tax.effectiveTo >= :date)', { date });
    const taxes = await query.getMany();
    return taxes.filter((tax) => Number.isFinite(Number(tax.rate)) && Number(tax.rate) >= 0 && Number(tax.rate) <= 100);
  }
}

/**
 * The rates in force, and no rate at all: a line outside the tax — an unregistered supplier, an
 * exempt good, a service the market does not tax — is never refused for it, in any market.
 */
function withExemption(rates: RatesInForce): Pick<DocumentTaxInput, 'countryCode' | 'tenantTaxRates' | 'statutoryTaxRates' | 'taxDate'> {
  return {
    countryCode: rates.countryCode,
    tenantTaxRates: [0, ...rates.tenantTaxRates],
    statutoryTaxRates: rates.statutoryTaxRates === null ? null : [0, ...rates.statutoryTaxRates],
    taxDate: rates.taxDate,
  };
}
