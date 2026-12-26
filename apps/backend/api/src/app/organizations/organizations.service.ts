import { actAsTenantWithin, stampTenantOnTransaction } from '../shared/tenancy/tenant-job';
import { provisionTenantRoles } from '../roles/tenant-roles.provisioning';
import { Injectable } from '@nestjs/common';
import { Repository, EntityManager } from 'typeorm';
import { Organization } from './entities/organization.entity';
import { OrganizationSubsidiary } from './entities/organization-subsidiary.entity';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { CreateSubsidiaryDto, LinkSubsidiaryDto, UpdateSubsidiaryDto } from './dto/create-subsidiary.dto';
import {
  FiscalRegionDirectory,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
} from '../contracts/tenant-provisioning/tenant-provisioning.contract';
import { SaasService } from '../saas/saas.service';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { MembershipService } from './services/membership.service';
import {
  TaxpayerKind,
  canonicalizeTaxId,
  fiscalAuthorityOf,
  fiscalFieldsFor,
  fiscalIdentifierLabel,
  knownMarket,
  normalizeFiscalFields,
  storedDivision,
  validateFiscalFields,
  validateTaxId,
} from '../markets';
import {
  nextFreeSlug,
  slugifyOrganizationName,
} from '../shared/tenancy/organization-slug';
import { organizationTimeZone } from '../shared/fiscal-clock';
import { BadRequestError, ConflictError, InternalServerError, NotFoundError } from '../i18n/localized.exception';
import { PlanChangeReason } from '../saas/plan-change';
import { ControlPlaneService } from '../control-plane/control-plane.service';
import { SubscriptionsService } from '../control-plane/subscriptions/subscriptions.service';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectTenantRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    @InjectTenantRepository(OrganizationSubsidiary)
    private readonly subsidiaryRepository: Repository<OrganizationSubsidiary>,
    private readonly saasService: SaasService,
    /** Each owner's share of setting a company up (ARQ-01): Identity runs it without knowing who answers. */
    private readonly provisioning: TenantProvisioningRegistry,
    private readonly fiscalRegions: FiscalRegionDirectory,
    private readonly membershipService: MembershipService,
    private readonly controlPlane: ControlPlaneService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  async findOne(id: string): Promise<Organization> {
    // tenant-scope-guard-allow: la propia empresa, por su id. `organizations` ES el registro de
    // inquilinos; acotarlo por inquilino es circular.
    const organization = await this.organizationRepository.findOneBy({ id });
    if (!organization) {
      throw new NotFoundError('organizations.organization_with_id_not_found', { id });
    }
    return organization;
  }

  /**
   * Edit the tenant's own profile, re-validating its fiscal identity when it moves.
   *
   * The `taxId` on this row is the emisor of every electronic comprobante the product signs, and
   * `ecf-validator.service.ts` and the six regime builders read it from here. The old
   * implementation was a bare `Object.assign` with no check, so any string could overwrite it after
   * registration — the same hole the audit found in customers and suppliers, surviving in the
   * tenant. Registration (`profile-registration.strategy.ts`) and subsidiary creation
   * (`createSubsidiary` below) both validate the identifier arithmetically with the taxpayer kind;
   * this is the third door into the same column and now applies the same rule.
   */
  async update(id: string, updateOrganizationDto: UpdateOrganizationDto): Promise<Organization> {
    const organization = await this.findOne(id);

    const previousCountry = (organization.country ?? '').trim().toUpperCase();
    const nextCountry =
      updateOrganizationDto.country !== undefined
        ? (updateOrganizationDto.country ?? '').trim().toUpperCase()
        : previousCountry;

    // A provisioned tenant's country is fixed. Its fiscal region, chart of accounts, taxes and
    // document sequences were all created for one jurisdiction, and letting a profile edit change
    // it would leave every one of them pointing at the wrong country while future comprobantes kept
    // numbering under the old regime. Setting a country that was never recorded — legacy rows
    // carried null — is a correction and stays allowed.
    if (previousCountry && nextCountry !== previousCountry && organization.fiscalRegionId) {
      throw new BadRequestError('organizations.country_cannot_change_after_provisioning', {
        current: previousCountry,
      });
    }

    // The tax id and the country decide validity together — an RNC is not a RUT — so a change to
    // either re-runs the check. A change to neither leaves a stored identifier untouched, so an
    // edit to the logo or the phone does not force the tenant to re-confirm it.
    const identityTouched =
      updateOrganizationDto.taxId !== undefined || updateOrganizationDto.country !== undefined;

    const previousState = organization.state ?? null;
    const { fiscalProfile, ...changes } = updateOrganizationDto;
    Object.assign(organization, changes);

    // The division of the address in the one form signup stores (`storedDivision`): where the
    // market codes its divisions, one of those codes and nothing else. A name used to get through
    // here, and the e-CF read it back by comparing it without accents (L-7). The country decides
    // which divisions exist, so a change to either re-runs the check, as for the tax id.
    if (updateOrganizationDto.state !== undefined || updateOrganizationDto.country !== undefined) {
      const country = (organization.country ?? '').trim().toUpperCase();
      const market = knownMarket(country);
      if (market) {
        const state = storedDivision(country, organization.state);
        if (state === null) {
          throw new BadRequestError('organizations.state_not_division_of_country', {
            value: organization.state ?? '',
            name: market.profile.name,
          });
        }
        organization.state = state;
      }
    }

    if (identityTouched) {
      const country = (organization.country ?? '').trim().toUpperCase();
      const market = knownMarket(country);
      if (!market) {
        throw new BadRequestError('organizations.country_country_not_available_yet', {
          country: organization.country ?? '',
        });
      }
      if (!organization.taxId?.trim()) {
        throw new BadRequestError('organizations.label_required_name', {
          label: fiscalIdentifierLabel(country),
          name: market.profile.name,
        });
      }
      // The taxpayer kind selects the scheme, exactly as at registration: a US nine-digit value is
      // a valid EIN under one prefix rule and an SSN under another, and only the kind decides which.
      const kind =
        organization.taxpayerKind === TaxpayerKind.COMPANY
          ? TaxpayerKind.COMPANY
          : organization.taxpayerKind === TaxpayerKind.INDIVIDUAL
            ? TaxpayerKind.INDIVIDUAL
            : undefined;
      if (!validateTaxId(country, organization.taxId, kind)) {
        throw new BadRequestError('organizations.label_not_valid_name', {
          label: fiscalIdentifierLabel(country),
          name: market.profile.name,
        });
      }
      // Store the canonical form and mark it verified, exactly as the other two doors do. The unique
      // index on (tax_id, fiscal_region_id) compares the canonical value, so `900123456-8` and
      // `9001234568` are the same tenant rather than two.
      organization.taxId = canonicalizeTaxId(country, organization.taxId);
      organization.taxIdVerifiedAt = new Date();
    }

    if (fiscalProfile !== undefined) {
      organization.fiscalProfile = this.checkedFiscalProfile(organization, fiscalProfile);
    } else if ((organization.state ?? null) !== previousState) {
      this.checkPlacesWithinDivision(organization);
    }

    return this.organizationRepository.save(organization);
  }

  /**
   * The company's answers to what its authority requires, as they will be stored: checked against
   * the market's schema exactly as at registration — the same validator, the same kind of taxpayer
   * — and kept to the keys the market asks for.
   */
  private checkedFiscalProfile(organization: Organization, values: Record<string, unknown>): Record<string, string> {
    const country = (organization.country ?? '').trim().toUpperCase();
    const kind =
      organization.taxpayerKind === TaxpayerKind.COMPANY || organization.taxpayerKind === TaxpayerKind.INDIVIDUAL
        ? organization.taxpayerKind
        : undefined;
    const errors = validateFiscalFields(country, kind, values, { division: organization.state });
    if (errors.length > 0) {
      throw new BadRequestError('organizations.fiscal_profile_refused', {
        authority: fiscalAuthorityOf(country),
        fields: errors.map((error) => error.label).join(', '),
      });
    }
    return normalizeFiscalFields(country, kind, values);
  }

  /**
   * Some answers are places within the division of the address (a Dominican municipality within its
   * province). Moving the address without answering again re-checks those, as a new answer would be:
   * a municipality left behind in the old province would be declared in the new one. The other
   * answers do not depend on where the company is, and are not re-judged by a move.
   */
  private checkPlacesWithinDivision(organization: Organization): void {
    const country = (organization.country ?? '').trim().toUpperCase();
    const kind =
      organization.taxpayerKind === TaxpayerKind.COMPANY || organization.taxpayerKind === TaxpayerKind.INDIVIDUAL
        ? organization.taxpayerKind
        : undefined;
    const places = new Set(
      fiscalFieldsFor(country, kind)
        .filter((field) => field.options?.some((option) => option.division !== undefined))
        .map((field) => field.key),
    );
    const errors = validateFiscalFields(country, kind, organization.fiscalProfile ?? {}, { division: organization.state }).filter((error) =>
      places.has(error.key),
    );
    if (errors.length > 0) {
      throw new BadRequestError('organizations.fiscal_profile_refused', {
        authority: fiscalAuthorityOf(country),
        fields: errors.map((error) => error.label).join(', '),
      });
    }
  }

  async getSubsidiaries(organizationId: string): Promise<OrganizationSubsidiary[]> {
    return this.subsidiaryRepository.find({
      where: { parentOrganizationId: organizationId },
      relations: ['subsidiary'],
    });
  }

  /**
   * Records what consolidation needs about a subsidiary: ownership, acquisition date and cost, the
   * parent's investment account, and the date control ended.
   *
   * None of it could be set after creation, so every consolidation warned that pre-acquisition
   * equity could not be separated and no goodwill could be computed. The investment account must
   * be one of the PARENT's postable accounts, because consolidation eliminates it from the parent's
   * books; and control cannot end before it began.
   */
  async updateSubsidiary(
    parentOrganizationId: string,
    subsidiaryOrganizationId: string,
    dto: UpdateSubsidiaryDto,
  ): Promise<OrganizationSubsidiary> {
    const link = await this.subsidiaryRepository.findOne({
      where: { parentOrganizationId, subsidiaryOrganizationId },
      relations: ['subsidiary'],
    });
    if (!link) throw new NotFoundError('organizations.subsidiary_not_found');

    if (dto.investmentAccountId) {
      // Raw, because the chart of accounts belongs to accounting; its column is camel-cased.
      const rows: { isPostable: boolean }[] = await this.subsidiaryRepository.manager.query(
        `SELECT "isPostable" FROM "accounts" WHERE "id" = $1 AND "organization_id" = $2`,
        [dto.investmentAccountId, parentOrganizationId],
      );
      if (!rows.length) throw new BadRequestError('organizations.subsidiary_investment_account_not_parent');
      if (!rows[0].isPostable) throw new BadRequestError('organizations.subsidiary_investment_account_not_postable');
    }

    if (dto.ownership !== undefined) link.ownership = dto.ownership;
    if (dto.acquisitionDate !== undefined) link.acquisitionDate = dto.acquisitionDate;
    if (dto.acquisitionCost !== undefined) link.acquisitionCost = dto.acquisitionCost;
    if (dto.investmentAccountId !== undefined) link.investmentAccountId = dto.investmentAccountId;
    if (dto.controlEndedOn !== undefined) link.controlEndedOn = dto.controlEndedOn;

    if (link.acquisitionDate && link.controlEndedOn && link.controlEndedOn < link.acquisitionDate) {
      throw new BadRequestError('organizations.subsidiary_control_ends_before_acquisition');
    }
    return this.subsidiaryRepository.save(link);
  }

  /**
   * Put an existing organization under this one (FINB-35): an acquisition of a company that
   * already keeps its books here.
   *
   * Refused unless the person administers BOTH companies — linking moves another tenant's books
   * into this group's statements — and unless the structure stays a tree: not the parent itself,
   * not one of its ancestors (a cycle would make every consolidation recurse), and not a company
   * another parent controls today. The plan's subsidiary quota applies, as when creating one.
   *
   * A group's companies share one customer and one tenant (ADR-0005), so the company linked joins
   * the parent's, with the companies it controls — which, when it belonged to another customer, the
   * person must administer the contract of (`ControlPlaneService.joinGroup`).
   */
  async linkSubsidiary(
    parentOrganizationId: string,
    dto: LinkSubsidiaryDto,
    actorUserId: string,
  ): Promise<OrganizationSubsidiary> {
    const targetId = dto.organizationId;
    if (targetId === parentOrganizationId) throw new BadRequestError('organizations.subsidiary_cannot_be_itself');

    const { link, stale } = await this.organizationRepository.manager.transaction(async (manager) => {
      const target = await manager.findOne(Organization, { where: { id: targetId }, select: ['id', 'legalName'] });
      if (!target) throw new NotFoundError('organizations.subsidiary_not_found');

      // Administrator of the company being linked, not just a member of it.
      const [authority] = await manager.query(
        `SELECT EXISTS (
           SELECT 1 FROM user_organizations uo
             JOIN user_roles ur ON ur.user_id = uo.user_id
             JOIN roles r ON r.id = ur.role_id AND r.organization_id = uo.organization_id
            WHERE uo.user_id = $1 AND uo.organization_id = $2 AND uo.suspended_at IS NULL
              AND (r.name = 'ADMINISTRATOR' OR '*' = ANY(string_to_array(coalesce(r.permissions, ''), ',')))
         ) AS ok`,
        [actorUserId, targetId],
      );
      // Not found rather than forbidden: whether a company exists is not something to confirm.
      if (!authority?.ok) throw new NotFoundError('organizations.subsidiary_not_found');

      // Serialise structure changes so two links cannot together close a cycle.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('organization_subsidiaries'))`);

      const [ancestor] = await manager.query(
        `WITH RECURSIVE up(id) AS (
           SELECT parent_organization_id FROM organization_subsidiaries WHERE subsidiary_organization_id = $1
           UNION
           SELECT s.parent_organization_id FROM organization_subsidiaries s JOIN up ON s.subsidiary_organization_id = up.id
         ) SELECT EXISTS (SELECT 1 FROM up WHERE id = $2) AS cycle`,
        [parentOrganizationId, targetId],
      );
      if (ancestor?.cycle) throw new BadRequestError('organizations.subsidiary_would_create_cycle');

      // Read AS the company being linked: its links live in its own tenant, which is not the
      // parent's when it belongs to another customer, and the policy shows a link only inside the
      // tenant of the company asking (AUDIT-008). The person administers it (checked above). The
      // unique index on one active parent holds the rule even if a check ever misses a row.
      const [controlled]: Array<{ parent_organization_id: string }> = await actAsTenantWithin(manager, targetId, () =>
        manager.query(
          `SELECT parent_organization_id FROM organization_subsidiaries
            WHERE subsidiary_organization_id = $1 AND control_ended_on IS NULL`,
          [targetId],
        ),
      );
      if (controlled?.parent_organization_id === parentOrganizationId) {
        throw new ConflictError('organizations.subsidiary_already_linked');
      }
      if (controlled) throw new ConflictError('organizations.subsidiary_controlled_by_another_parent');

      if (dto.investmentAccountId) {
        const rows: { isPostable: boolean }[] = await manager.query(
          `SELECT "isPostable" FROM "accounts" WHERE "id" = $1 AND "organization_id" = $2`,
          [dto.investmentAccountId, parentOrganizationId],
        );
        if (!rows.length) throw new BadRequestError('organizations.subsidiary_investment_account_not_parent');
        if (!rows[0].isPostable) throw new BadRequestError('organizations.subsidiary_investment_account_not_postable');
      }

      await this.saasService.enforceLimit(manager, parentOrganizationId, SaasResource.SUBSIDIARIES);

      const moved = await this.controlPlane.joinGroup(manager, parentOrganizationId, targetId, actorUserId);

      // The person who linked it must be able to act in it from the parent too. Written AS the
      // company linked, whose membership it is: a company grants memberships in itself only
      // (AUDIT-008), and the person administers this one (checked above).
      await actAsTenantWithin(manager, targetId, () => this.membershipService.grant(actorUserId, targetId, manager));

      const saved = await manager.save(
        manager.create(OrganizationSubsidiary, {
          parentOrganizationId,
          subsidiaryOrganizationId: targetId,
          ownership: dto.ownership,
          acquisitionDate: dto.acquisitionDate ?? null,
          acquisitionCost: dto.acquisitionCost ?? null,
          investmentAccountId: dto.investmentAccountId ?? null,
        }),
      );
      return { link: saved, stale: moved };
    });
    // A company that now works under its new parent's subscription has its new plan from the next
    // request on: invalidated after the commit, or a concurrent read would cache the old one again.
    for (const organizationId of stale) await this.saasService.clearOrganizationCache(organizationId);
    return link;
  }

  /**
   * Create a subsidiary that is a usable tenant from the moment it exists.
   *
   * It previously created an `Organization` carrying a legal name, a tax id and a country and
   * nothing else — no fiscal region, no chart of accounts, no taxes, no plan, no subscription
   * status and no membership. With entitlement enforced globally, that tenant refused every
   * request it ever received; and with no `user_organizations` row, nobody could switch into it
   * to find out. It was a write-only record.
   *
   * A subsidiary is a second set of books under the same commercial relationship, so:
   *   - its fiscal identity is validated and canonicalised exactly like a signup's,
   *   - it receives the country's chart of accounts and taxes in the same transaction,
   *   - it works under the parent's subscription — it is not billed separately, and working under
   *     it is what stops `ProductAccessGuard` from refusing every request,
   *   - the person who created it becomes a member, so they can actually switch to it,
   *   - it receives the default roles and its creator is its first administrator, so once switched
   *     in they can actually work in it.
   */
  async createSubsidiary(
    parentOrganizationId: string,
    createSubsidiaryDto: CreateSubsidiaryDto,
    createdByUserId: string,
  ): Promise<OrganizationSubsidiary> {
    const country = createSubsidiaryDto.country?.toUpperCase() ?? '';
    const market = knownMarket(country);
    if (!market) {
      throw new BadRequestError('organizations.country_country_not_available_yet', { country: createSubsidiaryDto.country });
    }
    if (!validateTaxId(country, createSubsidiaryDto.taxId)) {
      throw new BadRequestError('organizations.label_not_valid_name', { label: fiscalIdentifierLabel(country), name: market.profile.name });
    }

    const taxId = canonicalizeTaxId(country, createSubsidiaryDto.taxId);
    const fiscalRegionId = await this.fiscalRegions.regionIdFor(country);
    if (!fiscalRegionId) {
      throw new InternalServerError('organizations.tax_configuration_country_not_available_right');
    }

    return this.organizationRepository.manager.transaction(async (manager) => {
      // Group consolidation is an enterprise capability, and every subsidiary is a second set of
      // books. Unmetered, a starter plan could carry an unlimited group structure.
      await this.saasService.enforceLimit(
        manager,
        parentOrganizationId,
        SaasResource.SUBSIDIARIES,
      );

      const parent = await manager.findOne(Organization, {
        where: { id: parentOrganizationId },
      });
      if (!parent) {
        throw new NotFoundError('organizations.parent_organization_not_found');
      }

      // In the group's tenant, under the same customer: a subsidiary is a company of the group, not
      // a customer of its own (ADR-0005). The parent's tenant must be taking companies.
      const tenantId = await this.controlPlane.tenantForNewMemberOf(manager, parentOrganizationId);

      // Same rule the signup applies: one fiscal identity per market.
      const duplicate = await manager.findOne(Organization, {
        where: { taxId, fiscalRegionId },
      });
      if (duplicate) {
        throw new ConflictError('organizations.organization_already_registered_with_label', { label: fiscalIdentifierLabel(country) });
      }

      const savedOrg = await this.create(
        {
          legalName: createSubsidiaryDto.legalName,
          taxId,
          country,
          fiscalRegionId,
          taxIdVerifiedAt: new Date(),
          timezone: parent.timezone,
          tenantId,
        },
        manager,
      );

      // What the subsidiary needs is written as the subsidiary, in the parent's transaction; the
      // link after it, as the parent, which is the only one that may write it.
      await actAsTenantWithin(manager, savedOrg.id, async () => {
        // Billed through the parent: it works under every subscription the parent works under, with
        // the plan's history recorded for it. One contract, not a copy of it to keep in step.
        await this.subscriptions.enableUnder(manager, savedOrg.id, parentOrganizationId, {
          reason: PlanChangeReason.BILLED_THROUGH_PARENT,
          changedBy: createdByUserId,
        });

        // Chart of accounts and taxes, in the same transaction that created the books they belong
        // to. A subsidiary without them is exactly the empty tenant a signup used to produce.
        await this.provisionFiscalPackage(savedOrg, manager);

        // Without this the creator cannot switch into the tenant they just created:
        // `resolveOrganizationContext` validates the target against `user_organizations`.
        await this.membershipService.grant(createdByUserId, savedOrg.id, manager);

        // And without roles, switching in is all they could do: a subsidiary used to be created
        // with none, so its owner held no permission inside it. The same default roles a signup
        // gets, and its creator — the parent's owner, past a step-up — as the first administrator.
        await provisionTenantRoles(manager, savedOrg.id, createdByUserId);
      });

      const subsidiary = manager.create(OrganizationSubsidiary, {
        parentOrganizationId: parentOrganizationId,
        subsidiaryOrganizationId: savedOrg.id,
        ownership: createSubsidiaryDto.ownership,
      });

      return manager.save(subsidiary);
    });
  }

  /**
   * Create an organization together with the account-code structure its chart of accounts needs.
   *
   * The structure is the `STRUCTURE` phase of `contracts/tenant-provisioning`: the chart of accounts
   * answers it with the country's code structure (`AccountStructureProvisioning`), derived from the
   * country rather than from a fixed default no template could satisfy.
   */
  async create(
    createOrganizationDto: Partial<Organization>,
    manager?: EntityManager,
  ): Promise<Organization> {
    // The column defaulted to 'UTC' and nothing ever wrote it, so every tenant in every market
    // looked like it kept books in UTC — and every fiscal timestamp was produced accordingly. Santo
    // Domingo is four hours behind it: a sale made at 20:30 was dated the following day. The zone
    // is part of creating the tenant, not something an operator has to remember to set.
    const attributes: Partial<Organization> = {
      ...createOrganizationDto,
      timezone:
        createOrganizationDto.timezone && createOrganizationDto.timezone !== 'UTC'
          ? createOrganizationDto.timezone
          : organizationTimeZone({ country: createOrganizationDto.country ?? null }),
    };

    const save = async (m: EntityManager): Promise<Organization> => {
      // El identificador de la URL se asigna AQUÍ, que es el único sitio que crea empresas. La
      // columna es NOT NULL, así que un camino que lo olvidara fallaría en la base en vez de
      // crear una empresa sin enlace — y eso es exactamente lo que pasó al añadir la columna: el
      // alta de desarrollo se rompió al instante, que es la forma correcta de fallar.
      const org = m.create(Organization, {
        ...attributes,
        slug: attributes.slug ?? (await this.nextSlug(m, attributes)),
      });
      const savedOrg = await m.save(org);
      // Los segmentos del catálogo se escriben COMO la empresa que acaba de crearse: son filas de
      // un inquilino que no existía cuando la petición empezó, y sin su contexto las políticas
      // las rechazan («new row violates row-level security policy»).
      //
      // Solo mientras se escriben: después la transacción vuelve a actuar como actuaba. Antes se
      // quedaba actuando como la empresa nueva para siempre, y quien la había abierto seguía como
      // otra sin saberlo. Al crear una filial, la transacción de la matriz pasaba a ser la de la
      // filial, y el enlace entre ambas, que solo escribe la matriz, se rechazaba. La transacción
      // la reclama para la empresa nueva quien la posee: el alta (`actAsCreatedTenant`).
      await actAsTenantWithin(m, savedOrg.id, () =>
        this.provisioning.provision(TenantProvisioningPhase.STRUCTURE, provisionedTenant(savedOrg), m),
      );
      return savedOrg;
    };

    // What a company needs to operate is not set up here, after the fact: the fiscal package
    // (`provisionFiscalPackage`) runs every owner's step on the caller's transaction, so a company
    // either has its books, taxes and terms or is not created.
    return manager ? save(manager) : this.organizationRepository.manager.transaction(save);
  }

  /**
   * Make a company able to operate: its taxes, its chart of accounts and its books — the
   * `FISCAL_PACKAGE` phase of `contracts/tenant-provisioning`, each step from the module that owns
   * it (ARQ-01). Applied for the region the company was registered under, which is authoritative
   * over any country typed elsewhere.
   *
   * On `manager` when the caller has a transaction (the signup, a subsidiary): a company is either
   * able to keep books or is not created. Without one, in a transaction of its own that acts as the
   * company, so its rows pass the isolation policies.
   */
  async provisionFiscalPackage(organization: Organization, manager?: EntityManager): Promise<void> {
    if (!organization.fiscalRegionId) {
      throw new InternalServerError('localization.organization_id_has_no_tax_region', { id: organization.id });
    }
    const run = async (m: EntityManager): Promise<void> => {
      const countryCode = await this.fiscalRegions.countryOf(organization.fiscalRegionId as string, m);
      if (!countryCode) {
        throw new NotFoundError('localization.tax_region_fiscal_region_id_not', { fiscalRegionId: organization.fiscalRegionId });
      }
      await this.provisioning.provision(
        TenantProvisioningPhase.FISCAL_PACKAGE,
        { id: organization.id, countryCode: countryCode.toUpperCase(), fiscalRegionId: organization.fiscalRegionId },
        m,
      );
    };
    if (manager) return run(manager);
    return this.organizationRepository.manager.transaction(async (m) => {
      await stampTenantOnTransaction(m, organization.id);
      await run(m);
    });
  }

  /**
   * El primer slug libre para una empresa nueva.
   *
   * Se piden de una vez los que EMPIEZAN por la base en vez de comprobar candidato a candidato:
   * dos empresas con el mismo nombre son lo normal —un grupo con varias sociedades «Comercial …»—
   * y una consulta por candidato haría N viajes justo en el caso que más se repite.
   *
   * La unicidad la garantiza el índice, no esta consulta: entre leer y escribir puede colarse otra
   * alta. Si eso pasa, el índice rechaza el INSERT y el alta falla con un conflicto, que es la
   * respuesta correcta y no un slug duplicado.
   */
  private async nextSlug(m: EntityManager, attributes: Partial<Organization>): Promise<string> {
    const name = attributes.commercialName || attributes.legalName || 'empresa';
    const base = slugifyOrganizationName(name);
    const rows: Array<{ slug: string }> = await m.query(
      `SELECT "slug" FROM "organizations" WHERE "slug" = $1 OR "slug" LIKE $1 || '-%'`,
      [base],
    );
    return nextFreeSlug(name, new Set(rows.map((r) => r.slug)));
  }

  async findByTaxId(taxId: string): Promise<Organization | null> {
    return this.organizationRepository.findOneBy({ taxId });
  }

  /**
   * Implementa `OrganizationLookupPort`: el id de la empresa cuyo slug —o uuid— es `ref`.
   *
   * Lo llama `ActiveTenantGuard` en cada petición que nombra su empresa, así que solo pide la
   * columna `id`: no hace falta hidratar la entidad entera para traducir un identificador.
   *
   * Devuelve null en vez de lanzar porque quien llama no debe poder distinguir «no existe» de
   * «no tienes acceso»; esa distinción revelaría qué empresas hay en el producto.
   */
  async findIdByRef(ref: string): Promise<string | null> {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const where = UUID.test(ref) ? { id: ref } : { slug: ref };
    const found = await this.organizationRepository.findOne({ where, select: { id: true } });
    return found?.id ?? null;
  }
}

/** What a provisioning step is told about a company it sets up. */
function provisionedTenant(organization: Organization) {
  return {
    id: organization.id,
    countryCode: (organization.country ?? '').toUpperCase(),
    fiscalRegionId: organization.fiscalRegionId ?? null,
  };
}
