import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TaxpayerType, VendorBillLineNatureValue, WithholdingKind } from '@virtex/shared/types';
import { Customer } from '../../customers/entities/customer.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { OrganizationSettings } from '../../organizations/entities/organization-settings.entity';
import { TenantWithholdingRegime } from '../../localization/fiscal/entities/tenant-withholding-regime.entity';
import {
  applicableWithholdingRegimes,
  knownMarket,
  marketFor,
  ownTaxRegime,
  type MarketWithholdingRegime,
  type WithholdingTable,
} from '../../markets';
import { BadRequestError } from '../../i18n/localized.exception';

/** What the server decided to withhold on a document, and why. */
export interface ResolvedWithholding {
  /** Fraction of the output tax withheld at source. */
  taxWithholdingRate: number;
  /** Fraction of the taxable base withheld on account of income tax. */
  incomeTaxWithholdingRate: number;
  /** The regime codes applied, recorded on the document so a filing can be traced to its rule. */
  regimeCodes: string[];
  /** The regimes themselves, for a screen to say which rule withholds what; empty for an override. */
  regimes: readonly MarketWithholdingRegime[];
  /**
   * Set when the rates are the caller's rather than the catalogue's, with the reason given.
   *
   * An exception is legitimate — a market this product does not model, a designation that changed
   * this morning, a rate a tenant's advisor is certain of and the table is not. It is recorded
   * rather than refused, and it is never silent.
   */
  override?: { reason: string; supersededRegimeCodes: string[] };
}

/** What the caller may state, and the justification that makes it acceptable. */
export interface WithholdingRequest {
  taxWithholdingRate?: number;
  incomeTaxWithholdingRate?: number;
  /** Why the stated rates differ from the ones the regimes produce. */
  withholdingOverrideReason?: string;
  /**
   * The document's date (`YYYY-MM-DD`). Only the regimes in force on it apply (audit 2026-11-07,
   * CMP-05). Required: withholding on a backdated document is the one in force on its date.
   */
  documentDate: string;
  /**
   * The kind of service the document states, by a code of the market's `serviceCategories`, for
   * the regimes limited to one (Dominican Norma General 02-05). None: those regimes do not apply.
   */
  serviceCategory?: string | null;
  /** The document is an electronic fiscal document, which some waivers turn on (NG 02-2026). */
  electronicDocument?: boolean;
  /**
   * What a payment abroad is for, by a code of the market's `foreignConcepts`. A purchase from a
   * supplier established abroad is withheld under the market's regimes for payments abroad only
   * when it states one.
   */
  foreignConcept?: string | null;
  /**
   * A purchase backed by the market's document for a supplier its authority does not know as a
   * taxpayer (the Dominican «comprobante de compras»): the payee is an unregistered natural person
   * by the document's own definition, with or without a tax identifier on record, and even before
   * anybody classified them.
   */
  unregisteredPayee?: boolean;
  /** The document's base in the market's currency, for a regime with a threshold. */
  baseAmountInMarketCurrency?: number;
}

/** What of a supplier decides what is withheld from it. */
export interface PurchasePayee {
  taxpayerType?: TaxpayerType | null;
  /** The tax regime of its own it is under (`MarketWithholding.partyTaxRegimes`), if any. */
  taxRegime?: string | null;
  country?: string | null;
  taxId?: string | null;
}

/**
 * Resolving withholding on the server, from the parties and the sale.
 *
 * ## What this replaces
 *
 * `taxWithholdingRate` and `incomeTaxWithholdingRate` came off the create-invoice request as any
 * fraction between 0 and 1, and nothing compared them to anything. The consumption-tax rate had
 * long been derived from the tenant's catalogue and validated against the country's scheme; the
 * withholdings — which are the amounts the buyer remits to the authority on the seller's behalf,
 * and which the seller then claims as a credit — were whatever the client sent.
 *
 * That is a filing defect in both directions. Under-withhold and the seller owes the difference
 * with penalties; over-withhold and the buyer has been charged money nobody had the authority to
 * charge. It is also unreconstructable after the fact: nothing recorded which rule, if any, the
 * figure was supposed to come from.
 *
 * ## The order of authority
 *
 * 1. A regime the tenant configured for itself. Their accountant is the authority on their
 *    filings, rates move by decree, and most of this product's markets are ones where the
 *    built-in catalogue deliberately holds nothing.
 * 2. The built-in catalogue for the tenant's country, for the markets whose regimes can be stated
 *    nationally.
 * 3. A rate stated on the request — accepted only with a reason, recorded as an override.
 *
 * A request that states a rate matching what the regimes produce is not an override; it is the
 * client agreeing with the server, and needs no justification.
 */
@Injectable()
export class WithholdingResolverService {
  private readonly logger = new Logger(WithholdingResolverService.name);

  /**
   * The withholding for a sale.
   *
   * `scope` is what the document is predominantly for. A mixed document — goods and services on
   * one invoice — is resolved as services when any line is a service, because every regime that
   * distinguishes the two withholds on services and not on goods, and applying the goods treatment
   * to a document containing services under-withholds.
   */
  async resolve(
    manager: EntityManager,
    organizationId: string,
    customer: Pick<Customer, 'id' | 'taxpayerType' | 'taxRegime' | 'country'>,
    scope: VendorBillLineNatureValue,
    request: WithholdingRequest,
  ): Promise<ResolvedWithholding> {
    const organization = await manager.getRepository(Organization).findOne({
      where: { id: organizationId },
      select: ['id', 'country', 'fiscalProfile'],
    });
    const countryCode = organization?.country ?? null;
    const none = this.outsideWithholdingMarket(countryCode, request);
    if (none) return none;

    const regimes = await this.regimesFor(
      manager,
      organizationId,
      countryCode,
      ownTaxRegime(countryCode, organization?.fiscalProfile),
      customer,
      scope,
      request.documentDate,
      request.electronicDocument ?? false,
    );
    return this.reconcile(regimes, request, organizationId, `cliente ${customer.id}`);
  }

  /**
   * The withholding on a PURCHASE, where the two roles are the other way round.
   *
   * On a sale the tenant is the payee and the customer is the payer — the customer is the one who
   * withholds. On a purchase the tenant pays, so the tenant is the payer and the supplier is the
   * payee. The regime table does not care which document it is looking at; it asks who pays and
   * who is paid, and this is the same lookup with the two arguments swapped.
   *
   * Until the supplier record carried a fiscal classification there was nothing to swap in: the
   * withholding on a vendor bill arrived as a free amount on the request, and nothing on the
   * server could compare it to anything. That is the same filing defect the sales side had, and it
   * fails in both directions — under-withhold and the tenant owes the difference with penalties;
   * over-withhold and money was taken from a supplier with no authority to take it.
   */
  async resolveForPurchase(
    manager: EntityManager,
    organizationId: string,
    supplier: PurchasePayee & { id: string },
    scope: VendorBillLineNatureValue,
    request: WithholdingRequest,
  ): Promise<ResolvedWithholding> {
    const organization = await manager.getRepository(Organization).findOne({
      where: { id: organizationId },
      select: ['id', 'country', 'fiscalProfile'],
    });
    const countryCode = organization?.country ?? null;
    const none = this.outsideWithholdingMarket(countryCode, request);
    if (none) return none;

    const regimes = await this.purchaseRegimesFor(
      manager,
      organizationId,
      countryCode,
      ownTaxRegime(countryCode, organization?.fiscalProfile),
      supplier,
      scope,
      request,
    );
    return this.reconcile(regimes, request, organizationId, `proveedor ${supplier.id}`);
  }

  /**
   * Which regimes apply when the tenant is the one paying.
   *
   * The payer is the tenant's own classification, taken from its settings and defaulting to a
   * company — the ordinary case, and the one that withholds. The payee is the supplier's, and a
   * supplier the tenant has not classified withholds nothing automatically, exactly as an
   * unclassified customer does on the sales side.
   *
   * A supplier abroad is outside the domestic regime: a payment abroad is withheld under the
   * market's regimes for payments abroad, by what the bill says it pays for (the Dominican 27 %,
   * 15 % or 30 %), and under none when the bill does not say — the rate depends on it.
   *
   * A tax regime of its own is a fact apart from the classification: what is withheld from an
   * unclassified supplier because of its regime (the whole ITBIS, from one under the Dominican RST)
   * is certain, and nothing else about it is.
   */
  private async purchaseRegimesFor(
    manager: EntityManager,
    organizationId: string,
    countryCode: string | null,
    payerTaxRegime: string | null,
    supplier: PurchasePayee,
    scope: VendorBillLineNatureValue,
    request: WithholdingRequest,
  ): Promise<MarketWithholdingRegime[]> {
    const abroad =
      supplier.taxpayerType === TaxpayerType.FOREIGN ||
      Boolean(supplier.country && countryCode && supplier.country.toUpperCase() !== countryCode.toUpperCase());
    const unregistered = !abroad && request.unregisteredPayee === true;
    const payee = abroad ? TaxpayerType.FOREIGN : (supplier.taxpayerType ?? (unregistered ? TaxpayerType.INDIVIDUAL : null));
    const payeeTaxRegime = abroad ? null : (supplier.taxRegime ?? null);
    if (!payee && !payeeTaxRegime) return [];
    if (abroad && !request.foreignConcept) return [];

    const settings = await manager.getRepository(OrganizationSettings).findOne({
      where: { organizationId },
      select: ['organizationId', 'taxpayerType'],
    });
    const payer = settings?.taxpayerType ?? TaxpayerType.COMPANY;

    const configured = await manager.getRepository(TenantWithholdingRegime).find({
      where: { organizationId, isActive: true },
    });

    const scheme: WithholdingTable | undefined = configured.length
      ? {
          configurationRequired: false,
          regimes: this.mergeWithCatalogue(configured, countryCode),
        }
      : knownMarket(countryCode)?.taxes.withholding;

    const regimes = applicableWithholdingRegimes(scheme, {
      payer,
      payee: payee ?? TaxpayerType.COMPANY,
      payerTaxRegime,
      payeeTaxRegime,
      // Whoever records a purchase with a fiscal document is a taxpayer.
      payerRegistered: true,
      scope,
      on: request.documentDate,
      serviceCategory: request.serviceCategory ?? null,
      electronic: request.electronicDocument ?? false,
      foreignConcept: abroad ? request.foreignConcept : null,
      baseAmount: request.baseAmountInMarketCurrency,
      // A supplier with a tax identifier on record is registered; one without is not (the
      // Dominican State withholds 15 % from an unregistered natural person, 5 % otherwise — CA70).
      // A cédula does not make one: the document for an unregistered supplier names them by it.
      payeeRegistered: !unregistered && Boolean(supplier.taxId?.trim()),
    });
    return payee ? regimes : regimes.filter((regime) => regime.payeeTaxRegime !== undefined);
  }

  /**
   * Nothing, in a market with no withholding at source — and a refusal for a request that states
   * some there.
   *
   * Whether a market withholds at source is its country pack's answer (`withholding.applies`). In
   * the United States it does not: backup and non-resident withholding are payment-level and filed
   * on Forms 1099 and 1042-S, never on an invoice. The forms no longer offer the fields there (QA
   * C-06); a request that still carries a rate is refused rather than recorded as an «override» of
   * a regime that does not exist. Null where the market withholds, so the caller resolves normally.
   */
  private outsideWithholdingMarket(
    countryCode: string | null,
    request: WithholdingRequest,
  ): ResolvedWithholding | null {
    // A tenant with no country is not known to be outside every regime; it resolves as before.
    if (!countryCode || marketFor(countryCode).taxes.withholding.applies) return null;
    const stated = [request.taxWithholdingRate, request.incomeTaxWithholdingRate].some(
      (rate) => (rate ?? 0) > 0,
    );
    if (stated) throw new BadRequestError('invoices.withholding_not_in_market', { country: countryCode ?? '' });
    return { taxWithholdingRate: 0, incomeTaxWithholdingRate: 0, regimeCodes: [], regimes: [] };
  }

  /**
   * Compare what the regimes produce with what the caller stated, and decide which stands.
   *
   * Extracted from `resolve` so the purchase side cannot drift from the sales side: the rule —
   * agreement is not an override, disagreement needs a reason, and an override is recorded rather
   * than refused — is the same rule, and two copies of it would eventually be two rules.
   */
  private reconcile(
    regimes: MarketWithholdingRegime[],
    request: WithholdingRequest,
    organizationId: string,
    party: string,
  ): ResolvedWithholding {
    const fromRegimes = this.ratesOf(regimes);

    const stated = {
      taxWithholdingRate: request.taxWithholdingRate,
      incomeTaxWithholdingRate: request.incomeTaxWithholdingRate,
    };
    const statesSomething =
      stated.taxWithholdingRate !== undefined || stated.incomeTaxWithholdingRate !== undefined;
    if (!statesSomething) return fromRegimes;

    const effective = {
      taxWithholdingRate: stated.taxWithholdingRate ?? fromRegimes.taxWithholdingRate,
      incomeTaxWithholdingRate:
        stated.incomeTaxWithholdingRate ?? fromRegimes.incomeTaxWithholdingRate,
    };

    // Six decimals, because that is the precision the column and the DTO carry. Comparing the
    // floats directly would call 0.30000000000000004 a disagreement.
    const agrees =
      this.sameRate(effective.taxWithholdingRate, fromRegimes.taxWithholdingRate) &&
      this.sameRate(effective.incomeTaxWithholdingRate, fromRegimes.incomeTaxWithholdingRate);
    if (agrees) return fromRegimes;

    if (!request.withholdingOverrideReason?.trim()) {
      throw new BadRequestError('invoices.withholding_stated_stated_not_what_applicable', {
        stated: `${effective.taxWithholdingRate} / ${effective.incomeTaxWithholdingRate}`,
        resolved: `${fromRegimes.taxWithholdingRate} / ${fromRegimes.incomeTaxWithholdingRate}`,
        regimes: fromRegimes.regimeCodes.join(', ') || '—',
      });
    }

    this.logger.warn(
      `Retención fuera de régimen en organización ${organizationId}, ${party}: ` +
        `${effective.taxWithholdingRate}/${effective.incomeTaxWithholdingRate} en lugar de ` +
        `${fromRegimes.taxWithholdingRate}/${fromRegimes.incomeTaxWithholdingRate}. ` +
        `Razón: ${request.withholdingOverrideReason.trim()}`,
    );

    return {
      ...effective,
      regimeCodes: [],
      regimes: [],
      override: {
        reason: request.withholdingOverrideReason.trim(),
        supersededRegimeCodes: fromRegimes.regimeCodes,
      },
    };
  }

  /**
   * What the tenant's country and its own configuration say applies here.
   *
   * A customer with no fiscal classification withholds nothing automatically: the classification
   * is assigned by the tax authority and recorded by the tenant, and guessing it from the tax id's
   * shape or the company name is how a product invents a filing.
   */
  private async regimesFor(
    manager: EntityManager,
    organizationId: string,
    countryCode: string | null,
    payeeTaxRegime: string | null,
    customer: Pick<Customer, 'taxpayerType' | 'taxRegime' | 'country'>,
    scope: VendorBillLineNatureValue,
    on: string,
    electronic = false,
  ): Promise<MarketWithholdingRegime[]> {
    const payer = customer.taxpayerType ?? null;
    if (!payer) return [];

    // A buyer abroad is outside the domestic withholding regime; an export is not withheld at
    // source by the importer's authority, and this product does not model the importer's.
    if (payer === TaxpayerType.FOREIGN) return [];

    const configured = await manager.getRepository(TenantWithholdingRegime).find({
      where: { organizationId, isActive: true },
    });

    // The payee is the tenant itself, and which classification it is matters: a negocio de único
    // dueño, a persona natural con RUC or a monotributista is a natural person for withholding
    // purposes, and their corporate customers withhold from them at rates that do not apply
    // between companies. Assuming a company would under-withhold on every invoice they issue.
    const settings = await manager.getRepository(OrganizationSettings).findOne({
      where: { organizationId },
      select: ['organizationId', 'taxpayerType'],
    });
    const payee = settings?.taxpayerType ?? TaxpayerType.COMPANY;

    const scheme: WithholdingTable | undefined = configured.length
      ? {
          configurationRequired: false,
          regimes: this.mergeWithCatalogue(configured, countryCode),
        }
      : knownMarket(countryCode)?.taxes.withholding;

    // The tenant is registered by definition (it issues fiscal documents under its own tax id).
    return applicableWithholdingRegimes(scheme, {
      payer,
      payee,
      payerTaxRegime: customer.taxRegime ?? null,
      payeeTaxRegime,
      // A natural person may be buying for themselves, and nothing on the record says they are a
      // taxpayer: what only taxpayers withhold is not assumed of them. One who does withhold is
      // stated on the document, with its reason.
      payerRegistered: payer !== TaxpayerType.INDIVIDUAL,
      scope,
      on,
      electronic,
      payeeRegistered: true,
    });
  }

  /**
   * The tenant's own regimes, plus the built-in ones they have not replaced.
   *
   * "Replaced" means same kind, same payer set and same scope: a tenant that configures its own
   * VAT withholding for government payers has decided what that case is, and leaving the built-in
   * rule beside it would make which one applies depend on array order.
   */
  private mergeWithCatalogue(
    configured: TenantWithholdingRegime[],
    countryCode: string | null,
  ): MarketWithholdingRegime[] {
    const own: MarketWithholdingRegime[] = configured.map((row) => ({
      code: row.code,
      kind: row.kind,
      rate: Number(row.rate),
      payers: row.payers,
      payees: row.payees?.length ? row.payees : undefined,
      scope: row.scope,
      label: row.label,
      legalBasis: row.legalBasis,
      effectiveFrom: row.effectiveFrom ?? null,
      effectiveTo: row.effectiveTo ?? null,
    }));

    const builtIn = knownMarket(countryCode)?.taxes.withholding;
    if (!builtIn || builtIn.configurationRequired) return own;

    const replaced = new Set(own.map((regime) => this.slotOf(regime)));
    return [...own, ...builtIn.regimes.filter((regime) => !replaced.has(this.slotOf(regime)))];
  }

  private slotOf(regime: MarketWithholdingRegime): string {
    // The kind of service is part of the slot: a tenant's own 30 % on professional services does
    // not replace the built-in 100 % on security, nor a general rule of theirs a specific one.
    // A payment abroad's concept and threshold too: a tenant's domestic rule is not the rule for a
    // payment abroad.
    //
    // The payee's registration is NOT part of it: a tenant's regime cannot state one, so its rule is
    // for every payee, and replaces the built-in rules of that slot for the registered and the
    // unregistered alike — a tenant's own State rate replaces the built-in 5 % (PR #199 review).
    // Its tax regime is: a tenant's rule for whoever it pays says nothing of who is under one.
    return `${regime.kind}|${[...regime.payers].sort().join(',')}|${regime.scope}|${regime.serviceCategory ?? '*'}|${regime.foreignConcept ?? '-'}|${regime.minimumBaseAmount ?? '-'}|${regime.payeeTaxRegime ?? '-'}`;
  }

  private ratesOf(regimes: MarketWithholdingRegime[]): ResolvedWithholding {
    const of = (kind: WithholdingKind) =>
      regimes.find((regime) => regime.kind === kind)?.rate ?? 0;

    return {
      taxWithholdingRate: of('VAT'),
      incomeTaxWithholdingRate: of('INCOME'),
      regimeCodes: regimes.map((regime) => regime.code),
      regimes,
    };
  }

  private sameRate(a: number, b: number): boolean {
    return Math.round(a * 1_000_000) === Math.round(b * 1_000_000);
  }
}
