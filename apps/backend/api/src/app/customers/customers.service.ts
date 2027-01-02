import { assertStoredAddress } from '../shared/addresses/stored-address';
import { Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { EntityManager, Repository } from 'typeorm';
import { Customer } from './entities/customer.entity';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { SaasService } from '../saas/saas.service';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { BadRequestError, ForbiddenError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import { assertPartyTaxRegime } from '../localization/contracts/party-tax-regime.contract';
import { PartyDocumentResolver } from '../localization/contracts/identity-document-catalogue.contract';
import { TenantCountryResolver } from '../organizations/contracts/tenant-country.resolver';
import { likeTerm } from '../common/database/search-term';
import { publishIntegrationEvent } from '../shared/integration-events/publish-integration-event';
import { publicCustomersOf, toPublicCustomer } from './public-api/public-customer.dto';
import { CursorQueryDto, cursorPage } from '../common/public-api/cursor-page';
import { assertTenantOwns } from '../shared/tenancy/tenant-ownership';
import { PaymentTerms } from '../contracts/payment-terms/payment-terms.contract';
import { assertNoDependents, countDependents, DependentCount, DependentReference } from '../common/database/dependents';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import {
  fiscalAuthorityOf,
  normalizeBuyerFiscalFields,
  type BuyerStanding,
  partyKind,
  taxpayerKindImpliedBy,
  validateBuyerFiscalFields,
  type DocumentAppliesTo,
  type TaxpayerKindValue,
} from '../markets';

/**
 * Everything that names a customer and must outlive a change of mind about the customer record.
 * Invoices and receipts are fiscal records; the rest are the commercial history around them.
 */
const CUSTOMER_DEPENDENTS: readonly DependentReference[] = [
  { table: 'invoices', column: 'customer_id', label: 'common.dependents.invoices' },
  { table: 'customer_payments', column: 'customer_id', label: 'common.dependents.customer_payments' },
  { table: 'quotes', column: 'customer_id', label: 'common.dependents.quotes' },
  { table: 'opportunities', column: 'customer_id', label: 'common.dependents.opportunities' },
  { table: 'activities', column: 'customer_id', label: 'common.dependents.activities' },
  { table: 'cases', column: 'customer_id', label: 'common.dependents.cases' },
  { table: 'projects', column: 'customer_id', label: 'common.dependents.projects' },
];

@Injectable()
export class CustomersService {
  constructor(
    @InjectTenantRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly db: TenantUnitOfWork,
    private readonly saasService: SaasService,
    private readonly identityDocuments: PartyDocumentResolver,
    private readonly tenantCountry: TenantCountryResolver,
    /** The company's payment terms: a customer may only be given an active one of its own (ARQ-11). */
    private readonly paymentTerms: PaymentTerms,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * Resolve and validate the customer's fiscal identifier.
   *
   * ## What was here before
   *
   * Nothing. `taxId` was a varchar with `@IsString() @IsOptional()` and no type beside it, in a
   * product whose entire purpose is fiscal compliance. Three consequences:
   *
   *   - a mistyped NIT, RUT or RFC was accepted and stored, and surfaced months later when the
   *     authority rejected an invoice built from it. `tax-id-validators.ts` already makes the
   *     argument for why that is worse than a rejected form, and already applies it to the tenant's
   *     own identifier at signup — just not to the tenant's customers;
   *   - with no type recorded, a Dominican RNC and a Dominican cédula in the same column could only
   *     be told apart by length, the heuristic `create-invoice.dto.ts` documents having removed from
   *     the document type for being wrong;
   *   - the label had to read "RNC / Cédula", "CNPJ / CPF", "EIN / TIN" — one input doing the work
   *     of two, named after both.
   *
   * The document's country is the CUSTOMER's, falling back to the tenant's. An exporter's customers
   * are abroad by definition, and checking a Panamanian buyer's RUC against Dominican rules would
   * reject every one of them.
   */
  /**
   * The identity-document rules a new record must pass, checked without writing — what an import
   * runs on every row before committing any (QA A-10). Throws the same refusal `create` would.
   */
  async assertImportable(dto: CreateCustomerDto, organizationId: string): Promise<void> {
    const identity = await this.resolveIdentityDocument(dto, organizationId);
    await this.assertTaxRegime(dto.taxRegime, organizationId);
    await this.checkedFiscalProfile(dto.fiscalProfile ?? {}, { kind: identity.taxpayerKind, taxId: identity.taxId }, organizationId);
    storedCustomerAddress(dto);
  }

  /**
   * What the customer answers of the fiscal data its company's authority has the company state about
   * a buyer (`MarketIdentity.buyerFiscalFields`, L-8b3b), checked against the company's market with
   * the kind of person the customer is, and kept as the market asks it. Every field is judged, the
   * required ones included: this is the whole answer, as a document will state it. Refused naming
   * each field the authority would not accept.
   */
  private async checkedFiscalProfile(
    values: Record<string, unknown>,
    buyer: BuyerStanding,
    organizationId: string,
  ): Promise<Record<string, string>> {
    const country = await this.tenantCountry.resolve(organizationId);
    const errors = validateBuyerFiscalFields(country, buyer, values);
    if (errors.length > 0) {
      throw new BadRequestError('customers.fiscal_profile_refused', {
        authority: fiscalAuthorityOf(country),
        fields: errors.map((error) => error.label).join(', '),
      });
    }
    return normalizeBuyerFiscalFields(country, buyer.kind, values);
  }

  private async assertTaxRegime(taxRegime: string | null | undefined, organizationId: string): Promise<void> {
    if (taxRegime) assertPartyTaxRegime(await this.tenantCountry.resolve(organizationId), taxRegime);
  }

  /**
   * The identity document a party's identifier is, checked and in canonical form, and the kind of
   * party it identifies: what a customer record stores, and what a document correcting its buyer
   * stores beside the number (QA-04, L-8b2). Throws the refusal the customer form shows.
   *
   * `knownKind` is the kind recorded for the same party before — the buyer of a document whose
   * number is being corrected — which answers for a document issued to both kinds when the
   * correction does not say it.
   */
  async resolveIdentityDocument(
    dto: Pick<
      Partial<CreateCustomerDto>,
      'taxId' | 'identityDocumentTypeCode' | 'identityDocumentCountry' | 'taxpayerKind' | 'taxpayerType'
    >,
    organizationId: string,
    knownKind?: TaxpayerKindValue | null,
  ): Promise<Pick<Customer, 'taxId' | 'identityDocumentTypeCode' | 'identityDocumentCountry' | 'taxpayerKind'>> {
    // No number clears the number with its document. `undefined` here was "leave the column as it
    // is" to `save`, so clearing a customer's tax id kept the number and dropped its type (L-8a).
    if (!dto.taxId?.trim()) {
      return {
        taxId: null,
        identityDocumentTypeCode: null,
        identityDocumentCountry: null,
        taxpayerKind: this.kindOf(null, dto, knownKind, null),
      };
    }

    const resolved = await this.identityDocuments.resolveParty({
      value: dto.taxId,
      typeCode: dto.identityDocumentTypeCode,
      documentCountry: dto.identityDocumentCountry,
      fallbackCountry: await this.tenantCountry.resolve(organizationId),
      // A customer may be a company or a natural person and the form does not force the question,
      // so both kinds of document are on offer and the chosen one decides.
      appliesTo: 'both',
      usedFor: 'invoicing',
    });

    if (!resolved.ok) {
      switch (resolved.reason) {
        case 'type_required':
          throw new UnprocessableEntityError('contacts.customer_form.document_type_required', {
            country: resolved.country,
          });
        case 'type_not_issued':
          throw new UnprocessableEntityError('contacts.customer_form.document_type_not_issued', {
            code: resolved.code,
            country: resolved.country,
          });
        case 'type_ambiguous':
          throw new UnprocessableEntityError('contacts.customer_form.document_type_ambiguous', {
            value: dto.taxId.trim(),
            documents: (resolved.documentLabels ?? []).join(' / '),
          });
        default:
          throw new UnprocessableEntityError('contacts.customer_form.document_invalid', {
            document: resolved.documentLabel,
          });
      }
    }

    return {
      // The canonical form, by the catalogue's rule for THIS document. The unique index compares
      // it, so `900123456-8` and `9001234568` are recognised as the same customer instead of
      // being saved twice.
      taxId: resolved.value,
      identityDocumentTypeCode: resolved.typeCode,
      identityDocumentCountry: resolved.countryCode,
      taxpayerKind: this.kindOf(resolved.appliesTo, dto, knownKind, resolved.typeCode),
    };
  }

  /**
   * Whether the party is a company or a natural person (`partyKind`): the document's when it is
   * issued to one kind, else the one stated, else the one the classification implies, else the
   * one known. A document issued to both with none of those is refused: which it is cannot be read
   * off the number, and the builders that used to read it off the classification called every
   * withholding agent a company (L-8b2).
   */
  private kindOf(
    serves: DocumentAppliesTo | null,
    dto: Pick<Partial<CreateCustomerDto>, 'taxpayerKind' | 'taxpayerType'>,
    knownKind: TaxpayerKindValue | null | undefined,
    document: string | null,
  ): TaxpayerKindValue | null {
    const verdict = partyKind({
      serves,
      stated: dto.taxpayerKind ?? null,
      implied: taxpayerKindImpliedBy(dto.taxpayerType),
      known: knownKind ?? null,
    });
    if (verdict.ok) return verdict.kind;
    switch (verdict.reason) {
      case 'kind_required':
        throw new UnprocessableEntityError('contacts.customer_form.taxpayer_kind_required', { document: document ?? '' });
      case 'contradicts_document':
        throw new UnprocessableEntityError('contacts.customer_form.taxpayer_kind_contradicts_document', {
          document: document ?? '',
        });
      default:
        throw new UnprocessableEntityError('contacts.customer_form.taxpayer_kind_contradicts_classification');
    }
  }

  /**
   * Create a customer, against the tenant's plan.
   *
   * Metered in the same transaction as the insert. Counting outside it lets a rolled-back create
   * still consume quota, and counting after it lets a burst of concurrent requests all observe the
   * same pre-increment total and all proceed.
   */
  async create(
    createCustomerDto: CreateCustomerDto,
    organizationId: string,
    access: PriceListAccess = { mayAssignPriceList: true },
  ): Promise<Customer> {
    assertMayAssignPriceList(access, createCustomerDto.priceListId ?? null, null);
    // Validated before the transaction opens: a rejected tax id should not have held a row lock
    // or consumed the plan-limit check on its way to failing.
    const identity = await this.resolveIdentityDocument(createCustomerDto, organizationId);
    await this.assertTaxRegime(createCustomerDto.taxRegime, organizationId);
    const fiscalProfile = await this.checkedFiscalProfile(
      createCustomerDto.fiscalProfile ?? {},
      { kind: identity.taxpayerKind, taxId: identity.taxId },
      organizationId,
    );
    const address = storedCustomerAddress(createCustomerDto);

    const created = await this.db.transaction(async (manager) => {
      await this.saasService.enforceLimit(manager, organizationId, SaasResource.CUSTOMERS);
      await assertTenantOwns(manager, 'price_lists', createCustomerDto.priceListId, organizationId, {
        errorKey: 'customers.price_list_not_found',
        field: 'priceListId',
      });
      if (createCustomerDto.paymentTermId) {
        await this.paymentTerms.assertAssignable(organizationId, createCustomerDto.paymentTermId, manager);
      }

      const customer = manager.create(Customer, {
        ...createCustomerDto,
        ...identity,
        ...address,
        fiscalProfile,
        organizationId,
      });
      const saved = await manager.save(customer);
      await publishIntegrationEvent(manager, organizationId, 'customer.created', async () => (await publicCustomersOf([saved], organizationId, this.paymentTerms))[0]);
      return saved;
    });
    // After the commit: a listener reacting to it must find the row.
    this.events?.emit(BUSINESS_EVENTS.CUSTOMER_CREATED, {
      organizationId,
      customerId: created.id,
      customerName: created.companyName ?? null,
      email: (created as { email?: string | null }).email ?? null,
      country: (created as { country?: string | null }).country ?? null,
    });
    return created;
  }

  /**
   * The tenant's customers, optionally narrowed to what the caller is looking for.
   *
   * ## Why the search happens here
   *
   * Every picker in the client used to fetch this endpoint whole and filter the array in the
   * browser. That works for the tenant with forty customers and fails silently for the one with
   * twenty thousand: the response is megabytes, the operator waits for all of it before the first
   * keystroke does anything, and the filter then runs over a list the browser is already
   * struggling to hold. A `WHERE` clause is the part of that job a database does in a millisecond.
   *
   * Both halves are optional and BOTH DEFAULTS ARE THE OLD BEHAVIOUR — no `search`, no `limit`,
   * same full list in the same order — so nothing that calls this today changes.
   *
   * Matched against the three things an operator actually knows: the name, the fiscal identifier
   * and the e-mail address. `ILIKE` rather than `=` because a customer is looked for by fragment;
   * the wildcards in the term itself are escaped, so a search for `100%` looks for a literal
   * `100%` instead of matching every row in the table.
   */
  findAll(
    organizationId: string,
    options: { search?: string; limit?: number } = {},
  ): Promise<Customer[]> {
    const query = this.customerRepository
      .createQueryBuilder('customer')
      .where('customer.organizationId = :organizationId', { organizationId })
      .orderBy('customer.companyName', 'ASC');

    const term = likeTerm(options.search);
    if (term) {
      query.andWhere(
        `(customer.companyName ILIKE :term
          OR customer.taxId ILIKE :term
          OR customer.email ILIKE :term)`,
        { term },
      );
    }

    if (options.limit !== undefined && options.limit > 0) {
      query.take(options.limit);
    }

    return query.getMany();
  }

  /** The same customers a page at a time, for a program that walks them all (`GET /public/customers`). */
  page(organizationId: string, query: CursorQueryDto & { search?: string }) {
    const found = this.customerRepository.createQueryBuilder('customer').where('customer.organizationId = :organizationId', { organizationId });
    const term = likeTerm(query.search);
    if (term) found.andWhere('(customer.companyName ILIKE :term OR customer.taxId ILIKE :term OR customer.email ILIKE :term)', { term });
    return cursorPage(found, query);
  }

  /**
   * `manager`: the caller's transaction, when it has one. Read on a second pooled connection, a
   * burst of such transactions as large as the pool waits for ever (load probe, 2026-12-14, P-02).
   */
  async findOne(id: string, organizationId: string, manager?: EntityManager): Promise<Customer> {
    const repository = manager ? manager.getRepository(Customer) : this.customerRepository;
    const customer = await repository.findOne({
      where: { id, organizationId },
    });
    if (!customer) {
      throw new NotFoundError('customers.customer_id_not_found', { id });
    }
    return customer;
  }

  async update(
    id: string,
    updateCustomerDto: UpdateCustomerDto,
    organizationId: string,
    access: PriceListAccess = { mayAssignPriceList: true },
  ): Promise<Customer> {
    const customer = await this.findOne(id, organizationId);
    if (updateCustomerDto.priceListId !== undefined) {
      assertMayAssignPriceList(access, updateCustomerDto.priceListId, customer.priceListId ?? null);
    }
    // Answered here, not by the deferred same-tenant trigger at COMMIT, so a foreign or unknown
    // list is a 404 on the field instead of a failed transaction.
    await assertTenantOwns(this.db.manager, 'price_lists', updateCustomerDto.priceListId, organizationId, {
      errorKey: 'customers.price_list_not_found',
      field: 'priceListId',
    });
    // Only a change is checked: a term deactivated since stays on the customers that have it until
    // someone picks another, as an inactive price list does.
    if (updateCustomerDto.paymentTermId && updateCustomerDto.paymentTermId !== customer.paymentTermId) {
      await this.paymentTerms.assertAssignable(organizationId, updateCustomerDto.paymentTermId);
    }

    // Re-validate when either half moves. Changing only the TYPE — correcting an RNC filed as a
    // cédula — has to re-check the value against the new rule, which a guard on `taxId` alone
    // would miss.
    // The kind and the classification travel with the document (L-8b2): changing either is
    // checked against the document the customer holds.
    const identityTouched =
      updateCustomerDto.taxId !== undefined ||
      updateCustomerDto.identityDocumentTypeCode !== undefined ||
      updateCustomerDto.identityDocumentCountry !== undefined ||
      updateCustomerDto.taxpayerKind !== undefined ||
      updateCustomerDto.taxpayerType !== undefined;

    await this.assertTaxRegime(updateCustomerDto.taxRegime, organizationId);
    const shownBefore = shownOf(customer);
    // What the record holds before this update: `merge` writes the update into the same entity.
    const recorded = {
      taxId: customer.taxId,
      identityDocumentTypeCode: customer.identityDocumentTypeCode,
      identityDocumentCountry: customer.identityDocumentCountry,
      taxpayerKind: customer.taxpayerKind ?? null,
      taxpayerType: customer.taxpayerType ?? null,
    };
    // The answers are replaced whole, never merged key by key: what the form sends is the answer.
    const { fiscalProfile: statedProfile, ...changes } = updateCustomerDto;
    const recordedProfile = { ...(customer.fiscalProfile ?? {}) };
    const updatedCustomer = this.customerRepository.merge(customer, changes);
    if (identityTouched) {
      // `null` in the update clears a classification; left out, the recorded one still applies.
      const taxpayerType =
        updateCustomerDto.taxpayerType === undefined ? recorded.taxpayerType : updateCustomerDto.taxpayerType;
      Object.assign(
        updatedCustomer,
        await this.resolveIdentityDocument(
          {
            taxId: updateCustomerDto.taxId ?? recorded.taxId ?? undefined,
            identityDocumentTypeCode:
              updateCustomerDto.identityDocumentTypeCode ?? recorded.identityDocumentTypeCode ?? undefined,
            identityDocumentCountry:
              updateCustomerDto.identityDocumentCountry ?? recorded.identityDocumentCountry ?? undefined,
            taxpayerKind: updateCustomerDto.taxpayerKind ?? undefined,
            taxpayerType: taxpayerType ?? undefined,
          },
          organizationId,
          // A document issued to both keeps the kind the customer stated for it unless this says another.
          recorded.taxpayerKind,
        ),
      );
    }
    // Stated, the answers are judged whole. Left out, they are judged again when the kind of person
    // changes — an answer open to one kind is not necessarily open to the other — or when the
    // customer comes to state a tax ID or stops stating one: a field required only of a buyer with
    // one binds it from then on (`FiscalFieldSpec.requiredOf`).
    const identifiedChanged = !!updatedCustomer.taxId?.trim() !== !!recorded.taxId?.trim();
    if (statedProfile !== undefined || (updatedCustomer.taxpayerKind ?? null) !== recorded.taxpayerKind || identifiedChanged) {
      updatedCustomer.fiscalProfile = await this.checkedFiscalProfile(
        statedProfile ?? recordedProfile,
        { kind: updatedCustomer.taxpayerKind, taxId: updatedCustomer.taxId },
        organizationId,
      );
    }
    // The address is judged whole, by the model of the customer's country, whenever a line of it or
    // the country moves: a Brazilian município stays in the state the address names.
    if (CUSTOMER_ADDRESS_LINES.some((line) => updateCustomerDto[line] !== undefined)) {
      Object.assign(updatedCustomer, storedCustomerAddress(updatedCustomer));
    }
    return this.db.transaction(async (manager) => {
      const saved = await manager.save(updatedCustomer);
      // Which prices they buy at, or whether they are reminded, is the company's own business.
      if (shownOf(saved) !== shownBefore) {
        await publishIntegrationEvent(manager, organizationId, 'customer.updated', async () => (await publicCustomersOf([saved], organizationId, this.paymentTerms))[0]);
      }
      return saved;
    });
  }

  /**
   * Delete a customer, and give the seat of quota back.
   *
   * `CUSTOMERS` is a LIFETIME quota, so without the release it counted "customers ever created"
   * rather than "customers that exist" — a tenant at its limit could delete every record it had
   * and still be unable to create one. Both happen in the same transaction, so a failed delete
   * cannot hand out free quota.
   */
  /**
   * What still uses this record, asked BEFORE offering to delete it (QA A-08).
   *
   * The delete already refuses when documents point here, but the reader only learned that after
   * confirming, from a generic error. Asking first lets the screen say «2 invoices and 1 receipt use
   * this record» and offer to deactivate it instead.
   */
  async dependents(id: string, organizationId: string): Promise<{ dependents: DependentCount[]; isFinalConsumer: boolean }> {
    const record = await this.findOne(id, organizationId);
    const dependents = await this.db.transaction((manager) =>
      countDependents(manager, record.id, CUSTOMER_DEPENDENTS),
    );
    return { dependents, isFinalConsumer: record.isFinalConsumer };
  }

  async remove(id: string, organizationId: string): Promise<void> {
    const customer = await this.findOne(id, organizationId);
    // The company's «Consumidor final» is what an unnamed sale is made to; without it the point of
    // sale and the consumer invoice have no buyer. It can be renamed, never deleted.
    if (customer.isFinalConsumer) {
      throw new UnprocessableEntityError('customers.final_consumer_cannot_be_deleted');
    }
    await this.db.transaction(async (manager) => {
      // A customer with documents is deactivated, never deleted (QA C-03). Deleting used to
      // cascade into its invoices — issued e-NCF included — and its receipts, orphaning their
      // journal entries and leaving receivables out of balance with the ledger. The database now
      // refuses as well (ON DELETE RESTRICT); this check is what tells the reader why.
      await assertNoDependents(manager, customer.id, CUSTOMER_DEPENDENTS, 'customers.delete_blocked');
      await manager.remove(Customer, customer);
      await publishIntegrationEvent(manager, organizationId, 'customer.deleted', () => ({ id }));
    });
  }
}

/**
 * What other programs see of a customer, to tell whether an edit changed any of it. The term by its
 * id: the days it shows follow from it, and a change of term is a change they see.
 */
function shownOf(customer: Customer): string {
  return JSON.stringify({ ...toPublicCustomer(customer, null), paymentTermId: customer.paymentTermId ?? null, updatedAt: null });
}

/** Who may change which price list a customer buys at. */
export interface PriceListAccess {
  mayAssignPriceList: boolean;
}

/**
 * A price list is a discount policy. Assigning one is `price_lists:edit`, not `customers:edit`:
 * otherwise any seller who can correct a customer's phone number could also move that customer —
 * or a friend's company — onto the wholesale prices. Sending the value the customer already has
 * is not a change, so a form that echoes it back still saves.
 */
function assertMayAssignPriceList(access: PriceListAccess, requested: string | null, current: string | null): void {
  if (access.mayAssignPriceList || (requested ?? null) === (current ?? null)) return;
  throw new ForbiddenError('customers.price_list_assignment_forbidden');
}

/** The lines of a customer's address, with the country whose model it follows. */
const CUSTOMER_ADDRESS_LINES = [
  'country',
  'address',
  'addressNumber',
  'addressComplement',
  'addressDistrict',
  'city',
  'localityCode',
  'stateOrProvince',
  'postalCode',
] as const satisfies readonly (keyof UpdateCustomerDto)[];

type CustomerAddressLines = {
  country?: string | null;
  address?: string | null;
  addressNumber?: string | null;
  addressComplement?: string | null;
  addressDistrict?: string | null;
  city?: string | null;
  localityCode?: string | null;
  stateOrProvince?: string | null;
  postalCode?: string | null;
};

/**
 * A customer's address in its stored form, by the model of the customer's OWN country
 * (`storedAddress`): a Brazilian customer of a Dominican company names its município by the IBGE's
 * code. The country in capitals, as `CHK_customers_country_iso` holds it. A customer's address may
 * be partial; a document that needs a line it lacks is refused before it is numbered.
 */
function storedCustomerAddress(lines: CustomerAddressLines): Required<CustomerAddressLines> {
  const country = lines.country?.trim().toUpperCase() || null;
  const stored = assertStoredAddress(
    country,
    {
      address: lines.address,
      number: lines.addressNumber,
      complement: lines.addressComplement,
      district: lines.addressDistrict,
      city: lines.city,
      localityCode: lines.localityCode,
      state: lines.stateOrProvince,
      postalCode: lines.postalCode,
    },
    'party',
  );
  return {
    country,
    address: stored.address,
    addressNumber: stored.number,
    addressComplement: stored.complement,
    addressDistrict: stored.district,
    city: stored.city,
    localityCode: stored.localityCode,
    stateOrProvince: stored.state,
    postalCode: stored.postalCode,
  };
}
