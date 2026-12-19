
import { countryToday } from '../../shared/fiscal-clock';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager } from 'typeorm';
import { FiscalRegion } from '../entities/fiscal-region.entity';
import { FiscalDocumentTypeDefinition } from '../entities/fiscal-document-type-definition.entity';
import { LocalizationProvisioningPort } from '../localization-provisioning.port';
import { Organization } from '../../organizations/entities/organization.entity';
import { ChartOfAccountsService } from '../../chart-of-accounts/chart-of-accounts.service';
import { TaxesService } from '../../taxes/taxes.service';
import { AccountTemplateDto } from '../entities/coa-template.entity';
import { TaxIdRegistryRegistry } from '../drivers/tax-id-registry-lookup';
import {
  FISCAL_DOCUMENT_TYPES,
  STATUTORY_PLAN_REQUIRED,
  STRUCTURAL_CHECKS,
  allMarkets,
  fiscalIdentifierFor,
  isKnownMarket,
  baseCurrencyOf,
  knownMarket,
  payrollImplemented,
  requiresStatutoryPlanImport,
  taxSchemeFor,
  taxpayerKindAffectsValidation,
  validateTaxId,
  type MarketDefinition,
} from '../../markets';
import { TaxType } from '../../taxes/entities/tax.entity';
import {
  PublicCountryConfig,
  PublicIdentityDocumentType,
  TaxIdLookupResult,
} from '../fiscal/public-country-config';
import { IdentityDocumentService } from './identity-document.service';
import { TenantBookkeepingProvisioner } from '../../accounting/provisioning/tenant-bookkeeping.provisioner';
import { buildCountryCoaTemplate } from '../fiscal/coa-builder';
import { InternalServerError, NotFoundError } from '../../i18n/localized.exception';
import { I18nService } from '../../i18n/i18n.service';
import { currentLanguage } from '../../i18n/request-locale';
import { localizedFiscalField } from '../contracts/localized-fiscal-field.contract';


@Injectable()
export class LocalizationService extends LocalizationProvisioningPort implements OnModuleInit {
  private readonly logger = new Logger(LocalizationService.name);

  constructor(
    @InjectRepository(FiscalRegion)
    private readonly fiscalRegionRepository: Repository<FiscalRegion>,
    @InjectRepository(FiscalDocumentTypeDefinition)
    private readonly documentTypeRepository: Repository<FiscalDocumentTypeDefinition>,
    private readonly coaService: ChartOfAccountsService,
    private readonly taxesService: TaxesService,
    private readonly taxIdRegistries: TaxIdRegistryRegistry,
    private readonly bookkeeping: TenantBookkeepingProvisioner,
    private readonly i18n: I18nService,
    private readonly identityDocuments: IdentityDocumentService,
  ) {
    super();
  }

  async onModuleInit() {
    await this.seedFiscalRegions();
    await this.seedFiscalDocumentTypes();
  }

  /**
   * Populate `fiscal_document_type_definitions` from the declared catalogue.
   *
   * The table has existed since the baseline schema with nothing writing to it, while the same
   * data lived hardcoded as `enum NcfType` and persisted as a PostgreSQL enum on two tables. Now
   * the enum is gone from the schema and this is where the codes come from — so Peru's `01`/`03`
   * or Chile's `33`/`34` are rows, in this seeder or inserted by an operator, never a migration.
   *
   * Upsert by `(fiscal_region_id, code)` and never delete, for the same reason the identity
   * document seeder does not: a row somebody added for a type this file has not declared is the
   * extension mechanism working, and wiping it on the next boot would make the promise false.
   */
  private async seedFiscalDocumentTypes(): Promise<void> {
    for (const spec of FISCAL_DOCUMENT_TYPES) {
      const region = await this.findRegionByCountryCode(spec.countryCode);
      if (!region) {
        // The region seeder runs first and covers every profile, so this means the catalogue names
        // a country the product does not sell in — worth saying out loud rather than skipping.
        this.logger.warn(
          `El tipo de comprobante ${spec.countryCode}.${spec.code} no tiene región fiscal; se omite.`,
        );
        continue;
      }

      // tenant-scope-guard-allow: fiscal document types are global reference data.
      const existing = await this.documentTypeRepository.findOne({
        where: { fiscalRegionId: region.id, code: spec.code },
      });
      const row = {
        fiscalRegionId: region.id,
        code: spec.code,
        name: spec.name,
        labelKey: spec.labelKey,
        sequenceFormat: spec.sequenceFormat ?? undefined,
        expirationRequired: spec.expirationRequired,
        isElectronic: spec.isElectronic,
        side: spec.side,
        isCreditNote: spec.isCreditNote,
        requiresBuyerTaxId: spec.requiresBuyerTaxId,
        sortOrder: spec.sortOrder,
      };
      if (existing) {
        await this.documentTypeRepository.save({ ...existing, ...row });
      } else {
        await this.documentTypeRepository.save(this.documentTypeRepository.create(row));
      }
    }
  }

  /** The document types a country's authority publishes, from the table rather than an enum. */
  async findFiscalDocumentTypes(countryCode: string): Promise<FiscalDocumentTypeDefinition[]> {
    const region = await this.findRegionByCountryCode(countryCode);
    if (!region) return [];
    // tenant-scope-guard-allow: fiscal document types are global reference data.
    return this.documentTypeRepository.find({
      where: { fiscalRegionId: region.id },
      order: { sortOrder: 'ASC', code: 'ASC' },
    });
  }

  /**
   * `loadStrategies()` used to live here, registering a `DbDrivenFiscalStrategy` for every region
   * without a dedicated class. That strategy read `fiscal_regions.identity_document_config` for a
   * regex and, finding none, answered `validateTaxId` with `return true` — the same permissive
   * fallback the `GENERIC` strategy had been removed for. It also owned the only reads of that
   * column, so deleting it is what made the column removable.
   *
   * Nothing is lost. The only thing left to reach per market is its REGISTRY, in `lookupTaxId`,
   * and a market with no registry driver already takes the `!strategy` branch there, which returns
   * exactly what the deleted strategy's `getTaxIdDetails()` — a hardcoded `null` — produced.
   * Validation was never its job: that is `tax-id-validators.ts` for fiscal identifiers and
   * `IdentityDocumentService` for identity documents, both of which refuse a country they have no
   * rule for instead of accepting anything.
   */

  /**
   * `getStrategy(countryCode)` used to live here, returning the 'GENERIC' strategy for any country
   * it did not recognise — and that strategy's `validateTaxId` was `return true`. It was the
   * fallback the DTO validator, the registration factory and the tax-id lookup all reached, so an
   * unsupported country validated everything and nothing. It has no callers left: validation goes
   * through `tax-id-validators.ts`, which returns false for a country it has no algorithm for.
   *
   * What survives serves one purpose: reaching a market's registry in `lookupTaxId`, through
   * `TaxIdRegistryRegistry`, by exact country code and with no fallback. The map this service kept
   * by hand — and the two injected classes that answered `null` for the United States and for
   * «generic» — are gone: a driver declares the market it serves and the module collects it.
   */

  async findAllFiscalRegions(): Promise<FiscalRegion[]> {
    return this.fiscalRegionRepository.find({ order: { name: 'ASC' } });
  }

  async findById(id: string): Promise<FiscalRegion | null> {
    // tenant-scope-guard-allow: `fiscal_regions` es catálogo global de regiones fiscales.
    return this.fiscalRegionRepository.findOneBy({ id });
  }

  async findRegionByCountryCode(
    countryCode: string,
  ): Promise<FiscalRegion | null> {
    return this.fiscalRegionRepository.findOne({ where: { countryCode } });
  }

  /**
   * Bring `fiscal_regions` into agreement with the country profiles.
   *
   * This used to be a hardcoded array of six countries living inside this method, while the signup
   * form offered eight and `libs/api/country` listed three others again. A country present in the
   * form but absent here produced no fiscal region id, so the tenant was created with no chart of
   * accounts, no taxes and no fiscal identity — and the signup still returned success.
   *
   * The market packages (`markets/<cc>/`) are now the single authority; this method projects them onto the table.
   * It runs on every boot and is idempotent, so opening a market is a code change that deploys
   * itself rather than a manual insert somebody has to remember in every environment.
   */
  private async seedFiscalRegions() {
    for (const market of allMarkets()) {
      const row = this.regionRowFor(market);
      const existing = await this.fiscalRegionRepository.findOne({
        where: { countryCode: market.code },
      });

      if (existing) {
        await this.fiscalRegionRepository.save({ ...existing, ...row });
      } else {
        this.logger.log(`Sembrando región fiscal ${market.profile.name} (${market.code})`);
        await this.fiscalRegionRepository.save(
          this.fiscalRegionRepository.create(row),
        );
      }
    }

  }

  /**
   * Project a market onto the columns of `fiscal_regions`.
   *
   * It used to also build an `identity_document_config` here, deriving each entry's code from its
   * human label with `label.replace(/[^A-Za-z]/g, '').toUpperCase()`. That produced `RNCCDULA` for
   * the Dominican Republic and `CDULAJURDICA` for Costa Rica — identifiers nobody chose, that no
   * authority publishes, and that changed whenever somebody edited a label. Document types now
   * live in `identity_document_types` with codes DECLARED in `IDENTITY_DOCUMENT_TYPES`.
   */
  private regionRowFor(market: MarketDefinition): Partial<FiscalRegion> {
    const { profile } = market;
    return {
      countryCode: market.code,
      name: profile.name,
      baseCurrency: profile.currency,
      fiscalAuthorityName: profile.fiscalAuthority,
      provinceLabel: profile.address.divisionLabel,
      postalCodeRegex: profile.address.postalCodePattern ?? null,
      requiresElectronicInvoicing: market.einvoicing.required,
      electronicInvoicingDriver: market.einvoicing.regime,
      requiredFiscalReports: [...market.returns.obligations],
      dateFormat: profile.formats.date,
      thousandSeparator: profile.formats.thousandSeparator,
      decimalSeparator: profile.formats.decimalSeparator,
    } as Partial<FiscalRegion>;
  }

  /**
   * The configuration the signup form needs to render one country's fiscal fields.
   *
   * Unlike the strategy-derived config it replaces, an unknown country is an error rather than a
   * silent fall-through to a "generic" profile that accepted any string as a tax id. If a country
   * is not modelled, the honest answer is that it cannot be registered yet.
   */
  async getPublicCountryConfig(countryCode: string): Promise<PublicCountryConfig> {
    const market = knownMarket(countryCode);
    if (!market) {
      throw new NotFoundError('localization.country_country_code_not_available_registration', { countryCode });
    }
    const { profile } = market;

    const region = await this.findRegionByCountryCode(market.code);
    if (!region) {
      // Seeding runs at boot from the same list, so this means the boot seed failed. Surfacing it
      // is better than handing the form a config whose fiscalRegionId is missing — that is exactly
      // how tenants used to end up with no chart of accounts.
      this.logger.error(
        `No existe fiscal_region para ${market.code} pese a estar en el catálogo de mercados`,
      );
      throw new NotFoundError('localization.tax_configuration_country_code_not_available', { countryCode: market.code });
    }

    // Every human-readable label goes out in the language of the request. The signup form used to
    // render these raw, so a Spanish-speaking founder registering in the United States met
    // 'State' and 'ZIP code', and an English-speaking one registering in the Dominican Republic
    // met 'Tipo de ingreso' and a paragraph about the authority. A label the market declares a key
    // for is generic vocabulary and goes out translated; one it does not is the authority's own
    // term (RNC, CUIT, Ubigeo) and goes out verbatim.
    const t = (label: string, key: string | undefined): string =>
      key ? this.i18n.translate(key, currentLanguage()) : label;

    const identityDocumentTypes: PublicIdentityDocumentType[] = (
      await this.identityDocuments.listForCountry(market.code)
    ).map((row) => ({
      code: row.code,
      countryCode: row.countryCode,
      labelKey: row.labelKey,
      labelVerbatim: row.labelVerbatim,
      example: row.example,
      pattern: row.pattern,
      requirement: row.requirement,
      appliesTo: row.appliesTo,
      isDefault: row.isDefault,
    }));

    // The document a natural person files under, where the country issues one distinct from the
    // company identifier. `appliesTo: 'both'` entries are excluded on purpose: a Chilean RUT is
    // not a "second" document, it is the same one, and offering it as such is what made the
    // signup form ask a Chilean sole trader the same question twice.
    const individualEntry =
      identityDocumentTypes.find((entry) => entry.appliesTo === 'individual' && entry.isDefault) ??
      identityDocumentTypes.find(
        (entry) => entry.appliesTo === 'individual' && entry.countryCode === market.code,
      ) ??
      null;

    // The tenant's own fiscal identifier — RNC, RFC, RUC — is a catalogue row now, not a literal on
    // the profile (C-01). Its label, example, shape and whether it carries a check digit are read
    // from that row, so there is one place that says a Dominican RNC is nine digits, and the signup
    // form and the customer form read the same catalogue.
    const fiscalId = fiscalIdentifierFor(market.code);

    return {
      countryCode: market.code,
      name: profile.name,
      currency: profile.currency,
      locale: profile.locale,
      phoneCode: `+${profile.callingCode}`,
      fiscalAuthority: profile.fiscalAuthority,
      taxIdLabel: fiscalId
        ? (fiscalId.labelVerbatim ?? this.i18n.translate(fiscalId.labelKey, currentLanguage()))
        : 'ID',
      taxIdExample: fiscalId?.example ?? '',
      taxIdPattern: fiscalId?.pattern ?? '',
      // A named check is a check DIGIT only when it is one; the EIN's issuer-prefix test is not
      // (QA A-12), and the form must not claim otherwise.
      taxIdHasCheckDigit: fiscalId?.checksum ? !STRUCTURAL_CHECKS.has(fiscalId.checksum) : false,
      identityDocumentTypes,
      // Derived from the catalogue rather than from the profile's own optional field, which was
      // populated in two of nineteen markets. A country that issues a distinct document to natural
      // persons now says so once, in the catalogue, and this stays consistent with it by
      // construction instead of by somebody remembering to fill in both.
      individualDocument: individualEntry
        ? {
            code: individualEntry.code,
            label: individualEntry.labelVerbatim ?? this.i18n.translate(individualEntry.labelKey, currentLanguage()),
            pattern: individualEntry.pattern,
          }
        : null,
      address: {
        divisions: profile.address.divisions ? [...profile.address.divisions] : undefined,
        postalCodePattern: profile.address.postalCodePattern,
        postalCodeRequired: profile.address.postalCodeRequired,
        divisionLabel: t(profile.address.divisionLabel, profile.address.divisionLabelKey),
        postalCodeLabel: t(profile.address.postalCodeLabel, profile.address.postalCodeLabelKey),
      },
      electronicInvoicing: { required: market.einvoicing.required, regime: market.einvoicing.regime },
      marketStatus: profile.marketStatus,
      payrollAvailable: payrollImplemented(market.code),
      taxpayerKindRequired: taxpayerKindAffectsValidation(market.code),
      fiscalFields: market.identity.fiscalFields.map((field) =>
        localizedFiscalField(field, (key) => this.i18n.translate(key, currentLanguage())),
      ),
      dateFormat: profile.formats.date,
      thousandSeparator: profile.formats.thousandSeparator,
      decimalSeparator: profile.formats.decimalSeparator,
      fiscalRegionId: region.id,
    };
  }

  /** Every country the product can actually onboard, for the signup country selector. */
  getSupportedCountries(): Array<{ countryCode: string; name: string; currency: string; callingCode: string }> {
    return allMarkets().map((market) => ({
      countryCode: market.code,
      name: market.profile.name,
      currency: market.profile.currency,
      callingCode: market.profile.callingCode,
    }));
  }

  /**
   * Arithmetic validation of a fiscal identifier. Total, synchronous, and never network-bound.
   *
   * This is the check registration must not be able to skip. It is deliberately separate from
   * {@link lookupTaxId}: a check digit is verifiable offline and always available, whereas a
   * registry lookup depends on a third party being up.
   */
  isValidTaxId(countryCode: string, taxId: string): boolean {
    return validateTaxId(countryCode, taxId);
  }

  isSupportedCountry(countryCode: string): boolean {
    return isKnownMarket(countryCode);
  }

  /**
   * Resolve a tax id against the country's registry, to pre-fill the legal name at signup.
   *
   * The identifier is validated arithmetically FIRST. That ordering is the point: the endpoint is
   * public, it reaches somebody else's government API, and forwarding unvalidated input to it is
   * how a platform spends a third party's rate limit and its own standing with them. A wrong check
   * digit cannot be a registered taxpayer, so it never needs to leave this process.
   *
   * A registry that is unreachable returns `valid: true, found: false` — not an error. The check
   * digit is authoritative for accepting the identifier; the lookup only saves typing.
   */
  async lookupTaxId(countryCode: string, taxId: string): Promise<TaxIdLookupResult> {
    const market = knownMarket(countryCode);
    if (!market) {
      throw new NotFoundError('localization.country_country_code_not_available_registration', { countryCode });
    }

    if (!validateTaxId(market.code, taxId)) {
      return {
        countryCode: market.code,
        taxId,
        valid: false,
        found: false,
        legalName: null,
        status: null,
      };
    }

    const strategy = this.taxIdRegistries.forCountry(market.code);
    if (!strategy) {
      return {
        countryCode: market.code,
        taxId,
        valid: true,
        found: false,
        legalName: null,
        status: null,
      };
    }

    try {
      const details = await strategy.getTaxIdDetails(taxId);
      if (!details?.legalName) {
        return {
          countryCode: market.code,
          taxId,
          valid: true,
          found: false,
          legalName: null,
          status: null,
        };
      }

      return {
        countryCode: market.code,
        taxId,
        valid: true,
        found: true,
        legalName: details.legalName,
        status: details.status ?? null,
      };
    } catch (error) {
      this.logger.warn(
        `Consulta al registro fiscal de ${market.code} falló: ${(error as Error).message}`,
      );
      return {
        countryCode: market.code,
        taxId,
        valid: true,
        found: false,
        legalName: null,
        status: null,
      };
    }
  }

  /**
   * Give a newly created tenant its chart of accounts and its default taxes.
   *
   * Three things were wrong here and all three were silent:
   *
   *   1. An organization with no `fiscalRegionId` logged a warning and returned, leaving a tenant
   *      with an empty ledger. Registration now always resolves a region, so this is a hard error.
   *   2. Every country except Panama got `usGaapCoaTemplate` — fifteen accounts, in English, with
   *      no account for the local VAT. A Dominican tenant had nowhere to post ITBIS.
   *   3. The Dominican default tax was created with `type: 'VAT'`, and `taxes.type` is an enum
   *      accepting only `Porcentaje` and `Fijo`. The insert raised
   *      `invalid input value for enum taxes_type_enum: "VAT"` and rolled back the transaction the
   *      registration ran in.
   */
  async applyFiscalPackage(organization: Organization, manager?: EntityManager) {
    if (!organization.fiscalRegionId) {
      throw new InternalServerError('localization.organization_id_has_no_tax_region', { id: organization.id });
    }

    const regionRepo = manager
      ? manager.getRepository(FiscalRegion)
      : this.fiscalRegionRepository;
    const region = await regionRepo.findOne({
      where: { id: organization.fiscalRegionId },
    });

    if (!region) {
      throw new NotFoundError('localization.tax_region_fiscal_region_id_not', { fiscalRegionId: organization.fiscalRegionId });
    }

    this.logger.log(
      `Aplicando paquete fiscal de ${region.name} a la organización ${organization.id}`,
    );

    await this.applyCountryTaxes(region.countryCode, organization.id, manager);
    await this.applyCountryCoa(region.countryCode, organization.id, manager);

    // A chart of accounts and a tax list are not enough to record a transaction. The tenant also
    // needs its accounting settings, a ledger, journals, document sequences and open periods —
    // none of which existed for any tenant, which is why the first invoice always failed. The
    // provisioner runs in this same transaction, so a tenant is either able to keep books or is
    // not created at all.
    const baseCurrency = baseCurrencyOf(region.countryCode);
    await this.bookkeeping.provision(
      organization,
      baseCurrency,
      manager ?? this.fiscalRegionRepository.manager,
    );
  }

  /**
   * Seed the country's consumption taxes.
   *
   * `computation` is what goes into `taxes.type` — the column is an enum of Porcentaje/Fijo. The
   * regime (VAT, sales tax) is descriptive and deliberately not written there; conflating the two
   * is what produced the enum error this replaces.
   */
  private async applyCountryTaxes(
    countryCode: string,
    organizationId: string,
    manager?: EntityManager,
  ) {
    const scheme = taxSchemeFor(countryCode);

    if (!scheme) {
      throw new InternalServerError('localization.no_tax_scheme_defined_country_code', { countryCode });
    }

    if (scheme.configurationRequired) {
      // Not an error: these are the markets whose tax base is sub-national or regime-dependent, so
      // there is no correct national rate to seed. The tenant configures it during onboarding.
      this.logger.log(
        `${countryCode} requiere configuración de impuestos por parte del contribuyente: ${scheme.configurationNote}`,
      );
      return;
    }

    // Each seeded rate is dated from the statutory period it mirrors (audit 2026-11-07, LOC-06), so
    // the tenant's catalogue never validates a document dated before the rate existed. The table
    // and the scheme agree on the current rates — `statutory-tax-rates.spec.ts` asserts it. Today is
    // the country's: a rate that changes on the 1st is the new one from that country's midnight.
    const today = countryToday(countryCode);
    const statutory: Array<{ rate: string; effective_from: string; effective_to: string | null }> = await (
      manager ?? this.taxesService.manager
    ).query(
      `SELECT "rate", to_char("effective_from", 'YYYY-MM-DD') AS effective_from,
              to_char("effective_to", 'YYYY-MM-DD') AS effective_to
         FROM "statutory_tax_rates"
        WHERE "country_code" = $1 AND "effective_from" <= $2::date AND ("effective_to" IS NULL OR "effective_to" >= $2::date)`,
      [countryCode.toUpperCase(), today],
    );
    for (const tax of scheme.taxes) {
      const period = statutory.find((row) => Number(row.rate) === tax.rate);
      await this.taxesService.create(
        {
          name: tax.name,
          rate: tax.rate,
          type: tax.computation === 'FIXED' ? TaxType.FIXED : TaxType.PERCENTAGE,
          countryCode,
          effectiveFrom: period?.effective_from,
          effectiveTo: period?.effective_to ?? undefined,
        },
        organizationId,
        manager,
      );
    }
  }

  private async applyCountryCoa(
    countryCode: string,
    organizationId: string,
    manager?: EntityManager,
  ) {
    if (requiresStatutoryPlanImport(countryCode)) {
      this.logger.log(
        `${countryCode}: ${STATUTORY_PLAN_REQUIRED[countryCode]} Se aplica el plan base NIIF entretanto.`,
      );
    }

    const accounts = buildCountryCoaTemplate(countryCode);
    const created = new Map<string, string>();
    for (const account of accounts) {
      await this.createAccountFromTemplate(account, organizationId, null, manager, created);
    }
  }


  private async createAccountFromTemplate(
    accountDto: AccountTemplateDto,
    organizationId: string,
    parentId: string | null,
    manager: EntityManager | undefined,
    created: Map<string, string>,
  ) {
    const { children, restatementAccountCode, ...createAccountDto } = accountDto;
    // An account whose inflation restatement goes to one of its own (capital → «Ajuste de capital»)
    // names it: the template lists the target first, so it exists by now. Created through the same
    // rules as the account form.
    const inflationAdjustmentAccountId = restatementAccountCode ? created.get(restatementAccountCode) : undefined;

    const createdAccount = await this.coaService.create(
      {
        ...createAccountDto,
        ...(inflationAdjustmentAccountId ? { inflationAdjustmentAccountId } : {}),
        parentId,
      },
      organizationId,
      manager,
    );
    created.set(createdAccount.code, createdAccount.id);

    if (children && children.length > 0) {
      for (const child of children) {
        await this.createAccountFromTemplate(
          child,
          organizationId,
          createdAccount.id,
          manager,
          created,
        );
      }
    }
  }
}

