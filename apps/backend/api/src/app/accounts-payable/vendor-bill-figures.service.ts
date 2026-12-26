import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { roundAmount, roundToCurrency, sumAmounts, sumInCurrency, toCents } from '../common/money';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { WithholdingResolution, type ResolvedWithholding } from '../contracts/withholding/withholding.contract';
import { TaxCalculation } from '../contracts/tax-calculation/tax-calculation.contract';
import {
  checkReceivedDocument,
  creditsPurchaseTax,
  isForUnregisteredSupplier,
  marketFor,
  selfIssuedDocumentFor,
  taxSchemeFor,
  withAnswersFromWithholding,
  withholdingServiceCategoryOf,
  type MarketWithholdingRegime,
} from '../markets';
import type { Supplier } from '../suppliers/entities/supplier.entity';
import { VendorBillLineNature } from './entities/vendor-bill-line.entity';

/** A line, as far as the bill's figures depend on it. */
export interface BillFigureLine {
  quantity: number;
  unitPrice: number;
  productId?: string | null;
  nature?: VendorBillLineNature | null;
  taxRate?: number | null;
  /** The catalogue tax the line names, whose rate it then takes (ARQ-05). */
  taxId?: string | null;
}

/** What a bill's figures follow from: the facts, and what whoever entered it stated of them. */
export interface BillFacts<Line extends BillFigureLine = BillFigureLine> {
  country: string | null;
  /** The bill's date, `YYYY-MM-DD`: the rates and regimes are the ones in force on it. */
  date: string;
  currencyCode: string;
  baseCurrency: string;
  /** Null while the form has none yet: nothing is then withheld. */
  supplier: Pick<Supplier, 'id' | 'taxpayerType' | 'taxRegime' | 'country' | 'taxId'> | null;
  /** The document the company issues itself for the purchase, by its authority's code. */
  selfIssuedDocumentType: string | null;
  supplierFiscalNumber: string | null;
  fiscalAttributes: Readonly<Record<string, string>>;
  lines: readonly Line[];
  exciseAmount: number;
  otherTaxes: number;
  serviceCharge: number;
  /** The tax printed on the supplier's document, when it was stated apart from the lines. */
  statedTaxAmount?: number;
  taxOverrideReason?: string | null;
  /** The part of the tax that is cost, and the part under the proportionality rule, as stated. */
  statedTaxToCost?: number;
  statedTaxProportional?: number;
  statedTaxWithheld?: number;
  statedIncomeTaxWithheld?: number;
  withholdingOverrideReason?: string | null;
  statedGoodsAmount?: number;
  statedServicesAmount?: number;
}

/** Why a figure cannot be recorded as stated: the refusal, and the figure it is about. */
export interface BillFigureProblem {
  field: 'taxRate' | 'taxAmount' | 'taxToCost' | 'withholding' | 'baseSplit';
  error: BadRequestError;
}

/** What the law asks to know about the purchase before its withholding can be resolved. */
export type OpenWithholdingQuestion = 'SUPPLIER_NOT_CLASSIFIED' | 'FOREIGN_CONCEPT_NOT_STATED';

export interface BillFigures<Line extends BillFigureLine = BillFigureLine> {
  lines: Array<Line & { total: number; taxRate?: number; nature: VendorBillLineNature }>;
  subtotal: number;
  goodsAmount: number;
  servicesAmount: number;
  taxAmount: number;
  /** The tax the lines' rates produce; null when no line states one. */
  computedTaxAmount: number | null;
  /** The part of the tax that is cost, and the part under the proportionality rule; the rest is a credit. */
  taxToCost: number;
  taxProportional: number;
  /** False for a company whose own tax regime credits none of it: it is all cost, whatever is stated. */
  creditsPurchaseTax: boolean;
  exciseAmount: number;
  otherTaxes: number;
  serviceCharge: number;
  taxWithheld: number;
  incomeTaxWithheld: number;
  /** What the regimes produce, whatever was stated. */
  resolved: { taxWithheld: number; incomeTaxWithheld: number; regimes: readonly MarketWithholdingRegime[] };
  /** The regimes the bill's withholding follows; none when it was stated as an exception. */
  regimeCodes: string[];
  withholdingOverrideReason: string | null;
  /** What the bill states for its authority, with what its withholding settles filled in where nobody said it. */
  fiscalAttributes: Record<string, string>;
  openQuestion: OpenWithholdingQuestion | null;
  /** The rates a line may state on the date; empty where nothing constrains them. */
  allowedTaxRates: number[];
  /** The rate a line of this purchase carries unless somebody says otherwise; null where the market has no national one. */
  usualTaxRate: number | null;
  total: number;
  problems: BillFigureProblem[];
}

/**
 * Every figure of a supplier bill, computed in one place: its lines, its tax, what it withholds and
 * its total.
 *
 * Recording a bill computed them and correcting a draft did not — it kept whatever the request
 * said, zero included, so an edit could erase a withholding the law requires with no reason given.
 * And the form had no way to know them beforehand: it sent zeros, the server read those as a stated
 * exception and refused the bill, and the person was left to work out the withholding by hand
 * (QA-10, QA-11). Now the bill, its correction and the form's preview all read this.
 *
 * It refuses nothing by itself: what cannot be recorded as stated comes back in `problems`, which
 * the recording throws and the preview shows.
 */
@Injectable()
export class VendorBillFiguresService {
  private readonly logger = new Logger(VendorBillFiguresService.name);

  constructor(
    /**
     * What is withheld from a supplier follows from who they are, not from what the request says.
     * The same resolver the sales side uses, with payer and payee the other way round.
     */
    private readonly withholding: WithholdingResolution,
    private readonly exchangeRates: ExchangeRates,
    /** The rates in force and the arithmetic of every document's tax: the one engine (ARQ-05). */
    private readonly taxes: TaxCalculation,
  ) {}

  async compute<Line extends BillFigureLine>(manager: EntityManager, organizationId: string, facts: BillFacts<Line>): Promise<BillFigures<Line>> {
    const problems: BillFigureProblem[] = [];
    const ownDocument = selfIssuedDocumentFor(facts.country, facts.selfIssuedDocumentType);
    // A document that carries no tax declares its lines exempt: that is their rate, stated or not.
    const exempt = ownDocument?.carriesConsumptionTax === false;

    // Line totals are recomputed, never trusted. The client used to supply `total` per line and for
    // the document, and both were stored verbatim — so the books recorded whatever the caller said
    // the arithmetic was.
    const kinds = await this.productKinds(manager, organizationId, facts.lines);
    const lines = facts.lines.map((line) => ({
      ...line,
      nature: line.nature ?? natureOf(line, kinds),
      taxRate: line.taxRate ?? (exempt ? 0 : undefined),
      taxId: line.taxId ?? null,
      // In the bill's currency's minor units (ARQ-05): a yen bill has none, a dinar bill three.
      total: roundToCurrency(line.quantity * line.unitPrice, facts.currencyCode),
    }));
    const subtotal = sumInCurrency(lines.map((line) => line.total), facts.currencyCode);

    const allowedTaxRates = await this.taxRatesOn(manager, organizationId, facts.date);
    const tax = await this.taxOf(manager, organizationId, facts, lines, subtotal, allowedTaxRates, problems);
    const { goodsAmount, servicesAmount } = this.baseSplit(facts, lines, subtotal, problems);

    const base = { tax: tax.amount, services: servicesAmount, goods: goodsAmount, subtotal };
    const withholding = await this.withholdingOf(manager, organizationId, facts, base, problems);
    const applied = withholding.resolved.regimes.filter((regime) => (regime.kind === 'VAT' ? withholding.taxWithheld : withholding.incomeTaxWithheld) > 0);

    return {
      lines,
      subtotal,
      goodsAmount,
      servicesAmount,
      taxAmount: tax.amount,
      computedTaxAmount: tax.computed,
      ...(await this.taxCostOf(manager, organizationId, facts, tax.amount, problems)),
      exciseAmount: facts.exciseAmount,
      otherTaxes: facts.otherTaxes,
      serviceCharge: facts.serviceCharge,
      ...withholding,
      fiscalAttributes: withAnswersFromWithholding(facts.country, facts.fiscalAttributes, applied.map((regime) => regime.code)),
      allowedTaxRates,
      usualTaxRate: this.usualTaxRate(facts, exempt, allowedTaxRates),
      total: sumInCurrency([subtotal, tax.amount, facts.exciseAmount, facts.otherTaxes, facts.serviceCharge], facts.currencyCode),
      problems,
    };
  }

  // ── Consumption tax ───────────────────────────────────────────────────────

  /** The rates a purchase line may state on a date: the national table's, and the company's own taxes in force. */
  private async taxRatesOn(manager: EntityManager, organizationId: string, date: string): Promise<number[]> {
    // As the tax engine reads them for every document (ARQ-05): the national table and the
    // company's catalogue on the bill's date.
    const rates = await this.taxes.ratesOn(manager, organizationId, date);
    return [...new Set([...(rates.statutoryTaxRates ?? []), ...rates.tenantTaxRates])].sort((a, b) => b - a);
  }

  /**
   * The rate a new line starts with: the market's general one, the first of its scheme. None on a
   * document that is exempt by definition, nor on a purchase from a supplier abroad, who does not
   * charge the market's tax. Whoever enters the bill changes it line by line.
   */
  private usualTaxRate(facts: BillFacts, exempt: boolean, allowed: readonly number[]): number | null {
    if (allowed.length === 0) return null;
    if (exempt || isAbroad(facts)) return 0;
    const general = taxSchemeFor(facts.country)?.taxes[0]?.rate;
    const rate = general === undefined ? allowed[0] : Number(general) / 100;
    return isAmong(allowed, rate) ? rate : allowed[0];
  }

  /**
   * The consumption tax on a purchase, computed — not taken from the request (audit 2026-11-07,
   * CMP-02; pattern SP-04).
   *
   * A bill of 1,000 with `taxAmount: 900` was accepted and 900 of ITBIS went to the deductible
   * credit and the 606. Now each line may state its rate, which must be a rate in force on the
   * bill's date (the national table or the tenant's own catalogue); the tax is the sum of the lines.
   * The figure the supplier printed may differ by rounding — a cent per line — and is kept, since
   * it is the legal document. A larger difference needs a reason, recorded on the bill.
   *
   * With no rate on any line (a bill captured as totals), the stated tax cannot exceed the subtotal
   * at the highest rate in force without a reason: that is the ceiling of any honest mix of rates.
   */
  private async taxOf(
    manager: EntityManager,
    organizationId: string,
    facts: BillFacts,
    lines: Array<{ total: number; taxRate?: number; taxId?: string | null }>,
    subtotal: number,
    allowed: readonly number[],
    problems: BillFigureProblem[],
  ): Promise<{ amount: number; computed: number | null }> {
    const reason = facts.taxOverrideReason?.trim();
    const tolerance = roundAmount(Math.max(1, lines.length) * 0.01);
    const stated = facts.statedTaxAmount;

    // A line rated by a catalogue tax it names, or by a rate it states.
    const rated = lines.filter((line) => line.taxId || (line.taxRate !== undefined && line.taxRate !== null));
    if (rated.length > 0) {
      const refused =
        allowed.length === 0 ? undefined : rated.find((line) => !line.taxId && !isAmong(allowed, line.taxRate as number))?.taxRate;
      let computed: number;
      if (refused !== undefined) {
        problems.push({
          field: 'taxRate',
          error: new BadRequestError('accounts_payable.line_tax_rate_not_in_force', {
            rate: percent(refused),
            date: facts.date,
            allowed: allowed.map(percent).join(', '),
          }),
        });
        // What the stated rates would come to, so the form still shows a figure beside the refusal.
        computed = sumInCurrency(
          rated.map((line) => roundToCurrency(line.total * (line.taxRate ?? 0), facts.currencyCode)),
          facts.currencyCode,
        );
      } else {
        // Priced by the engine (ARQ-05): each line's tax rounded to the bill's currency, the total
        // their sum. A line that names a catalogue tax takes its rate from it, and records both.
        const priced = await this.taxes.computePurchase(manager, organizationId, {
          date: facts.date,
          currencyCode: facts.currencyCode,
          lines: rated.map((line) => ({ quantity: 1, unitPrice: line.total, taxId: line.taxId, taxRate: line.taxRate })),
        });
        rated.forEach((line, index) => {
          line.taxId = priced.lines[index].taxId;
          line.taxRate = priced.lines[index].taxRate;
        });
        computed = priced.taxTotal;
      }
      if (stated === undefined) return { amount: computed, computed };
      if (Math.abs(stated - computed) > tolerance && !reason) {
        problems.push({ field: 'taxAmount', error: new BadRequestError('accounts_payable.tax_amount_differs_from_lines', { stated, computed }) });
      }
      return { amount: stated, computed };
    }

    const amount = stated ?? 0;
    if (amount !== 0 && allowed.length > 0 && !reason) {
      const ceiling = roundAmount(subtotal * Math.max(...allowed));
      if (amount > ceiling + tolerance) {
        problems.push({
          field: 'taxAmount',
          error: new BadRequestError('accounts_payable.tax_amount_exceeds_highest_rate', {
            stated: amount,
            ceiling,
            rate: percent(Math.max(...allowed)),
          }),
        });
      }
    }
    return { amount, computed: null };
  }

  /**
   * The part of the tax that is no credit: what whoever enters the bill says, which cannot be more
   * than the tax there is, and all of it for a company whose own tax regime credits none (one under
   * the Dominican RST: Decreto 265-19, art. 9, lit. b).
   *
   * Stated for such a company it is not a mistake to refuse: the law leaves one answer, and it is
   * recorded. Left to the form, its purchases built up a credit no return would ever take.
   */
  private async taxCostOf(
    manager: EntityManager,
    organizationId: string,
    facts: BillFacts,
    taxAmount: number,
    problems: BillFigureProblem[],
  ): Promise<Pick<BillFigures, 'taxToCost' | 'taxProportional' | 'creditsPurchaseTax'>> {
    const [organization]: Array<{ fiscal_profile: Record<string, unknown> | null }> = await manager.query(
      `SELECT "fiscal_profile" FROM "organizations" WHERE "id" = $1`,
      [organizationId],
    );
    if (!creditsPurchaseTax(facts.country, organization?.fiscal_profile)) {
      return { taxToCost: taxAmount, taxProportional: 0, creditsPurchaseTax: false };
    }

    const taxToCost = facts.statedTaxToCost ?? 0;
    const taxProportional = facts.statedTaxProportional ?? 0;
    if (toCents(taxToCost) + toCents(taxProportional) > toCents(taxAmount)) {
      problems.push({
        field: 'taxToCost',
        error: new BadRequestError('accounts_payable.tax_to_cost_exceeds_tax', { cost: roundAmount(taxToCost + taxProportional), taxAmount }),
      });
    }
    return { taxToCost, taxProportional, creditsPurchaseTax: true };
  }

  // ── Goods and services ────────────────────────────────────────────────────

  private async productKinds(manager: EntityManager, organizationId: string, lines: readonly BillFigureLine[]): Promise<Map<string, string>> {
    const productIds = [...new Set(lines.map((line) => line.productId).filter((id): id is string => !!id))];
    if (productIds.length === 0) return new Map();
    const rows: Array<{ id: string; kind: string }> = await manager.query(
      `SELECT id, kind FROM products WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
      [organizationId, productIds],
    );
    if (rows.length !== productIds.length) throw new BadRequestError('common.referenced_record_not_found');
    return new Map(rows.map((row) => [row.id, row.kind]));
  }

  /**
   * The goods and services bases of a bill, which the 606 reports apart and the withholding regimes
   * treat apart (AP-02).
   *
   * Each line is classified — stated on the line, else its catalogue product's kind, else a service
   * (a free expense line is rent, fees, utilities far more often than merchandise, and
   * under-withholding is the error a withholding agent answers for) — and the nature is stored on
   * it. A split stated for the whole document is still accepted, from an integration that knows
   * better, but it has to add up to the subtotal.
   */
  private baseSplit(
    facts: BillFacts,
    lines: ReadonlyArray<{ nature: VendorBillLineNature; total: number }>,
    subtotal: number,
    problems: BillFigureProblem[],
  ): { goodsAmount: number; servicesAmount: number } {
    const of = (nature: VendorBillLineNature) => sumAmounts(lines.filter((line) => line.nature === nature).map((line) => line.total));
    if (facts.statedGoodsAmount === undefined && facts.statedServicesAmount === undefined) {
      return { goodsAmount: of(VendorBillLineNature.GOODS), servicesAmount: of(VendorBillLineNature.SERVICES) };
    }
    const goodsAmount = facts.statedGoodsAmount ?? roundAmount(subtotal - (facts.statedServicesAmount as number));
    const servicesAmount = facts.statedServicesAmount ?? roundAmount(subtotal - (facts.statedGoodsAmount as number));
    if (goodsAmount < 0 || servicesAmount < 0 || toCents(goodsAmount) + toCents(servicesAmount) !== toCents(subtotal)) {
      problems.push({
        field: 'baseSplit',
        error: new BadRequestError('accounts_payable.base_split_does_not_add_up', { goods: goodsAmount, services: servicesAmount, subtotal }),
      });
    }
    return { goodsAmount, servicesAmount };
  }

  // ── Withholding ───────────────────────────────────────────────────────────

  /**
   * What the company withholds from this supplier.
   *
   * It used to be taken verbatim from the request: any amount at all, with nothing on the server
   * able to check it. Withholding is not a commercial term — its rate follows from the payer's
   * status, the payee's status and what is bought — so it is resolved from the supplier's fiscal
   * classification, exactly as the sales side resolves it from the customer's.
   *
   * A bill may still state its own figures; it then has to say why, and the reason is recorded.
   * That is the escape hatch for a market this product does not model and for a designation that
   * changed this morning. Figures that come to the same money are not an exception: they are
   * compared in cents, since a rate worked back from a rounded amount never matches exactly.
   */
  private async withholdingOf(
    manager: EntityManager,
    organizationId: string,
    facts: BillFacts,
    base: { tax: number; services: number; goods: number; subtotal: number },
    problems: BillFigureProblem[],
  ): Promise<Pick<BillFigures, 'taxWithheld' | 'incomeTaxWithheld' | 'resolved' | 'regimeCodes' | 'withholdingOverrideReason' | 'openQuestion'>> {
    const statedTax = facts.statedTaxWithheld;
    const statedIncome = facts.statedIncomeTaxWithheld;
    if (!marketFor(facts.country).taxes.withholding.applies && facts.country) {
      if ((statedTax ?? 0) > 0 || (statedIncome ?? 0) > 0) {
        problems.push({ field: 'withholding', error: new BadRequestError('invoices.withholding_not_in_market', { country: facts.country }) });
      }
      return {
        taxWithheld: 0,
        incomeTaxWithheld: 0,
        resolved: { taxWithheld: 0, incomeTaxWithheld: 0, regimes: [] },
        regimeCodes: [],
        withholdingOverrideReason: null,
        openQuestion: null,
      };
    }

    // Services when the document contains any: every regime that distinguishes the two withholds on
    // services and not on goods, so treating a mixed bill as goods under-withholds.
    const scope: 'SERVICES' | 'GOODS' = base.services > 0 ? 'SERVICES' : 'GOODS';
    const number = checkReceivedDocument(facts.country, facts.supplierFiscalNumber);
    const documentType = facts.selfIssuedDocumentType ?? number.type;
    const unregisteredPayee = isForUnregisteredSupplier(facts.country, documentType);
    const rates: ResolvedWithholding | null = facts.supplier
      ? await this.withholding.resolveForPurchase(manager, organizationId, facts.supplier, scope, {
          documentDate: facts.date,
          // The kind of service, where a withholding depends on it (the ITBIS of NG 02-05; the
          // income tax on rent and on technical services), and whether the SUPPLIER invoiced
          // electronically: only an issuer the DGII authorised can issue an e-CF, which lifts the
          // 02-05 withholding between companies (NG 02-2026). A document of the company's own says
          // nothing about the supplier.
          serviceCategory: withholdingServiceCategoryOf(facts.country, facts.fiscalAttributes),
          electronicDocument: number.electronic && !selfIssuedDocumentFor(facts.country, documentType),
          unregisteredPayee,
          // A payment abroad is withheld by what it pays for, and the Dominican 30 % by its size in
          // the market's currency (Ley 30-26, art. 20): the books' currency is the market's.
          foreignConcept: facts.fiscalAttributes['foreignWithholdingConcept'] ?? null,
          baseAmountInMarketCurrency: await this.inBaseCurrency(manager, facts, base.subtotal),
        })
      : null;

    const resolved = {
      ...withheldAmounts(rates ?? { taxWithholdingRate: 0, incomeTaxWithholdingRate: 0 }, scope, base),
      regimes: rates?.regimes ?? [],
    };
    const amounts = { taxWithheld: statedTax ?? resolved.taxWithheld, incomeTaxWithheld: statedIncome ?? resolved.incomeTaxWithheld };
    const openQuestion = this.openQuestion(facts, unregisteredPayee);
    const agrees =
      toCents(amounts.taxWithheld) === toCents(resolved.taxWithheld) && toCents(amounts.incomeTaxWithheld) === toCents(resolved.incomeTaxWithheld);
    if (agrees) {
      return { ...amounts, resolved, regimeCodes: resolved.regimes.map((regime) => regime.code), withholdingOverrideReason: null, openQuestion };
    }

    const reason = facts.withholdingOverrideReason?.trim();
    if (!reason) {
      problems.push({
        field: 'withholding',
        error: new BadRequestError('accounts_payable.withholding_differs_from_regime', {
          taxWithheld: amounts.taxWithheld,
          incomeTaxWithheld: amounts.incomeTaxWithheld,
          expectedTaxWithheld: resolved.taxWithheld,
          expectedIncomeTaxWithheld: resolved.incomeTaxWithheld,
        }),
      });
    } else {
      this.logger.warn({
        event: 'vendor_bill_withholding_override',
        organizationId,
        supplierId: facts.supplier?.id ?? null,
        stated: amounts,
        resolved: { taxWithheld: resolved.taxWithheld, incomeTaxWithheld: resolved.incomeTaxWithheld },
        supersededRegimes: resolved.regimes.map((regime) => regime.code),
      });
    }
    return { ...amounts, resolved, regimeCodes: [], withholdingOverrideReason: reason ?? null, openQuestion };
  }

  /** Why nothing may have been withheld: the regimes turn on something nobody has said yet. */
  private openQuestion(facts: BillFacts, unregisteredPayee: boolean): OpenWithholdingQuestion | null {
    if (!facts.supplier) return null;
    if (isAbroad(facts)) {
      const asks = (marketFor(facts.country).taxes.withholding.foreignConcepts ?? []).length > 0;
      return asks && !facts.fiscalAttributes['foreignWithholdingConcept'] ? 'FOREIGN_CONCEPT_NOT_STATED' : null;
    }
    return facts.supplier.taxpayerType || unregisteredPayee ? null : 'SUPPLIER_NOT_CLASSIFIED';
  }

  private async inBaseCurrency(manager: EntityManager, facts: BillFacts, amount: number): Promise<number> {
    return (await this.exchangeRates.convertAmount(amount, facts.currencyCode, facts.baseCurrency, facts.date, manager)).amount;
  }
}

/** Refuse a bill whose figures cannot be recorded as stated, with the first reason why. */
export function assertRecordable(figures: Pick<BillFigures, 'problems'>): void {
  const [problem] = figures.problems;
  if (problem) throw problem.error;
}

function natureOf(line: BillFigureLine, kinds: ReadonlyMap<string, string>): VendorBillLineNature {
  if (!line.productId) return VendorBillLineNature.SERVICES;
  return kinds.get(line.productId) === 'SERVICE' ? VendorBillLineNature.SERVICES : VendorBillLineNature.GOODS;
}

function isAbroad(facts: Pick<BillFacts, 'country' | 'supplier'>): boolean {
  const established = facts.supplier?.country?.trim().toUpperCase();
  return facts.supplier?.taxpayerType === 'FOREIGN' || Boolean(established && facts.country && established !== facts.country.toUpperCase());
}

const isAmong = (rates: readonly number[], rate: number): boolean => rates.some((allowed) => Math.abs(allowed - rate) < 1e-9);
const percent = (rate: number): string => `${roundAmount(rate * 100)}%`;

/**
 * What a purchase withholds, from the resolved rates. VAT withholding is a share of the tax on the
 * document; income-tax withholding is a share of the taxable base, which for a purchase is what
 * was actually bought — the services when there are any, otherwise the goods.
 */
function withheldAmounts(
  resolved: Pick<ResolvedWithholding, 'taxWithholdingRate' | 'incomeTaxWithholdingRate'>,
  scope: 'SERVICES' | 'GOODS',
  base: { tax: number; services: number; goods: number; subtotal: number },
): { taxWithheld: number; incomeTaxWithheld: number } {
  return {
    taxWithheld: roundAmount(base.tax * resolved.taxWithholdingRate),
    incomeTaxWithheld: roundAmount(
      (scope === 'SERVICES' ? base.services : base.goods || base.subtotal) * resolved.incomeTaxWithholdingRate,
    ),
  };
}
