import { Injectable } from '@nestjs/common';
import { PaymentTerms } from '../contracts/payment-terms/payment-terms.contract';
import { Repository } from 'typeorm';
import { Supplier, SupplierStatus } from './entities/supplier.entity';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';
import { DataSource, EntityManager } from 'typeorm';
import { SaasService } from '../saas/saas.service';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { ConflictError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import { assertPartyTaxRegime } from '../localization/contracts/party-tax-regime.contract';
import { PartyDocumentResolver } from '../localization/contracts/identity-document-catalogue.contract';
import { TenantCountryResolver } from '../organizations/contracts/tenant-country.resolver';
import { likeTerm } from '../common/database/search-term';

import { assertNoDependents, countDependents, DependentCount, DependentReference } from '../common/database/dependents';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

const SUPPLIER_DEPENDENTS: readonly DependentReference[] = [
  { table: 'vendor_bills', column: 'vendor_id', label: 'common.dependents.vendor_bills' },
  { table: 'purchase_orders', column: 'supplier_id', label: 'common.dependents.purchase_orders' },
];

@Injectable()
export class SuppliersService {
  constructor(
    @InjectTenantRepository(Supplier)
    private readonly supplierRepository: Repository<Supplier>,
    private readonly db: TenantUnitOfWork,
    private readonly saasService: SaasService,
    private readonly identityDocuments: PartyDocumentResolver,
    private readonly tenantCountry: TenantCountryResolver,
    /** The company's payment terms: a supplier may only be given an active one of its own (ARQ-11). */
    private readonly paymentTerms: PaymentTerms,
  ) {}

  /**
   * Resolve and validate the supplier's fiscal identifier, and settle its country.
   *
   * Purchasing had exactly the gap sales did: a `taxId` varchar with no type beside it and no
   * validation behind it, so a mistyped RNC was stored and only surfaced when the 606 filing built
   * from it was rejected. It also carried `country` with `DEFAULT 'DO'`, which made every supplier
   * a Chilean tenant created Dominican — and "domestic or abroad" is the one question that column
   * exists to answer, so a wrong default there is a wrong filing.
   *
   * Both are settled here, from the tenant's country rather than from a constant.
   */
  /**
   * The identity-document rules a new record must pass, checked without writing — what an import
   * runs on every row before committing any (QA A-10). Throws the same refusal `create` would.
   */
  async assertImportable(dto: CreateSupplierDto, organizationId: string): Promise<void> {
    await this.resolveIdentityDocument(dto, organizationId);
    await this.assertTaxRegime(dto.taxRegime, organizationId);
  }

  private async assertTaxRegime(taxRegime: string | null | undefined, organizationId: string): Promise<void> {
    if (taxRegime) assertPartyTaxRegime(await this.tenantCountry.resolve(organizationId), taxRegime);
  }

  private async resolveIdentityDocument(
    dto: Partial<CreateSupplierDto>,
    organizationId: string,
    existing?: Supplier,
  ): Promise<Partial<Supplier>> {
    const tenantCountry = await this.tenantCountry.resolve(organizationId);
    const country = dto.country ?? existing?.country ?? tenantCountry;

    // No number clears the number with its document. Leaving `taxId` out kept whatever the form
    // sent, so clearing a supplier's tax id stored '' beside no document (L-8a).
    if (!dto.taxId?.trim()) {
      return { country, taxId: null, identityDocumentTypeCode: null, identityDocumentCountry: null };
    }

    const resolved = await this.identityDocuments.resolveParty({
      value: dto.taxId,
      typeCode: dto.identityDocumentTypeCode,
      // A supplier's document is issued where the supplier is, which for a payment abroad is not
      // where the tenant is.
      documentCountry: dto.identityDocumentCountry ?? country,
      fallbackCountry: tenantCountry,
      appliesTo: 'both',
      usedFor: 'invoicing',
    });

    if (!resolved.ok) {
      switch (resolved.reason) {
        case 'type_required':
          throw new UnprocessableEntityError('masters.supplier_form.document_type_required', {
            country: resolved.country,
          });
        case 'type_not_issued':
          throw new UnprocessableEntityError('masters.supplier_form.document_type_not_issued', {
            code: resolved.code,
            country: resolved.country,
          });
        case 'type_ambiguous':
          throw new UnprocessableEntityError('masters.supplier_form.document_type_ambiguous', {
            value: dto.taxId.trim(),
            documents: (resolved.documentLabels ?? []).join(' / '),
          });
        default:
          throw new UnprocessableEntityError('masters.supplier_form.document_invalid', {
            document: resolved.documentLabel,
          });
      }
    }

    return {
      country,
      taxId: resolved.value,
      identityDocumentTypeCode: resolved.typeCode,
      identityDocumentCountry: resolved.countryCode,
    };
  }

  /** Create a supplier, metered in the same transaction as the insert. */
  async create(
    createSupplierDto: CreateSupplierDto,
    organizationId: string,
  ): Promise<Supplier> {
    // Before the transaction: a rejected tax id should not have held a lock or consumed the
    // plan-limit check on its way to failing.
    const identity = await this.resolveIdentityDocument(createSupplierDto, organizationId);
    await this.assertTaxRegime(createSupplierDto.taxRegime, organizationId);
    await this.assertCommercialTerms(this.db.manager, organizationId, createSupplierDto);

    return this.db.transaction(async (manager) => {
      await this.assertTaxIdFree(manager, organizationId, identity.taxId ?? null, null);
      await this.saasService.enforceLimit(manager, organizationId, SaasResource.SUPPLIERS);

      const supplier = manager.create(Supplier, {
        ...createSupplierDto,
        ...identity,
        organizationId,
      });
      return manager.save(supplier);
    });
  }

  /**
   * Los proveedores del inquilino, opcionalmente acotados.
   *
   * Ambos parámetros opcionales, y omitirlos es el comportamiento de siempre. Existen para los
   * selectores de proveedor del pedido de compra y de la factura de proveedor, que se traían la
   * lista entera.
   */
  findAll(
    organizationId: string,
    options: { search?: string; limit?: number } = {},
  ): Promise<Supplier[]> {
    const query = this.supplierRepository
      .createQueryBuilder('supplier')
      .where('supplier.organizationId = :organizationId', { organizationId })
      .orderBy('supplier.name', 'ASC');

    const term = likeTerm(options.search);
    if (term) {
      query.andWhere(
        '(supplier.name ILIKE :term OR supplier.taxId ILIKE :term OR supplier.email ILIKE :term)',
        { term },
      );
    }

    if (options.limit !== undefined && options.limit > 0) {
      query.take(options.limit);
    }

    return query.getMany();
  }

  /**
   * The supplier with this tax id, compared on its characters alone (`101-01234-5` is `101012345`).
   * A bill read from a photo names its issuer by RNC, and a name is not an identity.
   */
  async findByTaxId(organizationId: string, taxId: string): Promise<Supplier | null> {
    const key = (taxId ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (!key) return null;
    return this.supplierRepository
      .createQueryBuilder('supplier')
      .where('supplier.organizationId = :organizationId', { organizationId })
      .andWhere(`upper(regexp_replace(coalesce(supplier.taxId, ''), '[^0-9A-Za-z]', '', 'g')) = :key`, { key })
      .orderBy('supplier.createdAt', 'ASC')
      .getOne();
  }

  async findOne(id: string, organizationId: string): Promise<Supplier> {
    const supplier = await this.supplierRepository.findOne({
      where: { id, organizationId },
    });
    if (!supplier) {
      throw new NotFoundError('suppliers.supplier_id_not_found', { id });
    }
    return supplier;
  }

  async update(
    id: string,
    updateSupplierDto: UpdateSupplierDto,
    organizationId: string,
  ): Promise<Supplier> {
    const supplier = await this.findOne(id, organizationId);

    // Re-validate when any of the three moves: correcting the TYPE alone has to re-check the value
    // against the new rule, and moving the supplier's COUNTRY changes which registry issued it.
    const identityTouched =
      updateSupplierDto.taxId !== undefined ||
      updateSupplierDto.identityDocumentTypeCode !== undefined ||
      updateSupplierDto.identityDocumentCountry !== undefined ||
      updateSupplierDto.country !== undefined;

    await this.assertCommercialTerms(this.db.manager, organizationId, {
      ...updateSupplierDto,
      status: updateSupplierDto.status ?? supplier.status,
      blockedReason: updateSupplierDto.blockedReason !== undefined ? updateSupplierDto.blockedReason : supplier.blockedReason,
    }, supplier);
    await this.assertTaxRegime(updateSupplierDto.taxRegime, organizationId);
    const updatedSupplier = this.supplierRepository.merge(supplier, updateSupplierDto);
    // Reactivating clears the reason: it described a block that no longer exists.
    if (updatedSupplier.status === SupplierStatus.ACTIVE) updatedSupplier.blockedReason = null;
    if (identityTouched) {
      Object.assign(
        updatedSupplier,
        await this.resolveIdentityDocument(
          {
            taxId: updateSupplierDto.taxId ?? supplier.taxId ?? undefined,
            identityDocumentTypeCode:
              updateSupplierDto.identityDocumentTypeCode ?? supplier.identityDocumentTypeCode ?? undefined,
            identityDocumentCountry:
              updateSupplierDto.identityDocumentCountry ?? supplier.identityDocumentCountry ?? undefined,
            country: updateSupplierDto.country ?? supplier.country ?? undefined,
          },
          organizationId,
          supplier,
        ),
      );
    }
    if (!identityTouched) return this.supplierRepository.save(updatedSupplier);
    // In one transaction, so the lock taken by the check holds until the row is written.
    return this.db.transaction(async (manager) => {
      await this.assertTaxIdFree(manager, organizationId, updatedSupplier.taxId ?? null, supplier.id);
      return manager.save(updatedSupplier);
    });
  }

  /**
   * The commercial terms a supplier record may carry (audit 2026-11-07, CMP-17): the default
   * expense account must be one of the tenant's postable accounts (404 otherwise, so another
   * tenant's id is not confirmed to exist), and a block must say why.
   */
  private async assertCommercialTerms(
    manager: EntityManager,
    organizationId: string,
    dto: Pick<CreateSupplierDto, 'defaultExpenseAccountId' | 'status' | 'blockedReason' | 'paymentTermId' | 'currencyCode'>,
    current: Pick<Supplier, 'paymentTermId' | 'currencyCode'> | null = null,
  ): Promise<void> {
    // An active term of the company's own (ARQ-11). Only a change is checked: a term deactivated
    // since stays on the suppliers that have it until someone picks another.
    if (dto.paymentTermId && dto.paymentTermId !== current?.paymentTermId) {
      await this.paymentTerms.assertAssignable(organizationId, dto.paymentTermId, manager);
    }
    // A currency the product knows (ARQ-11): `FK_suppliers_currency` guarantees it, this names it.
    if (dto.currencyCode && dto.currencyCode !== current?.currencyCode) {
      const [currency] = await manager.query(`SELECT 1 FROM "currency" WHERE "code" = $1`, [dto.currencyCode]);
      if (!currency) throw new NotFoundError('masters.supplier_form.currency_not_found', { code: dto.currencyCode });
    }
    if (dto.defaultExpenseAccountId) {
      const [account] = await manager.query(
        `SELECT 1 FROM "accounts" WHERE "id" = $1 AND "organization_id" = $2 AND "isPostable"`,
        [dto.defaultExpenseAccountId, organizationId],
      );
      if (!account) throw new NotFoundError('masters.supplier_form.expense_account_not_found');
    }
    if (dto.status === SupplierStatus.BLOCKED && !dto.blockedReason?.trim()) {
      throw new UnprocessableEntityError('masters.supplier_form.blocked_reason_required');
    }
  }

  /**
   * One supplier per tax id (audit 2026-11-07, CMP-03): a second record for the same RNC splits the
   * supplier's history and let its fiscal documents be recorded twice. `UQ_suppliers_org_tax_id_key`
   * is the guarantee; this names the supplier that already holds it, under a lock so two
   * concurrent creations cannot both pass.
   */
  private async assertTaxIdFree(
    manager: EntityManager,
    organizationId: string,
    taxId: string | null,
    exceptId: string | null,
  ): Promise<void> {
    const key = (taxId ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (!key) return;
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`supplier-tax-id:${organizationId}:${key}`]);
    const [existing] = await manager.query(
      `SELECT "id", "name" FROM "suppliers" WHERE "organization_id" = $1 AND "tax_id_key" = $2 AND ($3::uuid IS NULL OR "id" <> $3::uuid) LIMIT 1`,
      [organizationId, key, exceptId],
    );
    if (existing) {
      throw new ConflictError('masters.supplier_form.tax_id_already_registered', { taxId: key, supplier: existing.name });
    }
  }

  /**
   * Delete a supplier, and give the seat of quota back.
   *
   * `SUPPLIERS` is a LIFETIME quota, so without the release it counted "suppliers ever created"
   * rather than "suppliers that exist" — a tenant at its limit could delete every record it had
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
  async dependents(id: string, organizationId: string): Promise<{ dependents: DependentCount[] }> {
    const record = await this.findOne(id, organizationId);
    const dependents = await this.db.transaction((manager) =>
      countDependents(manager, record.id, SUPPLIER_DEPENDENTS),
    );
    return { dependents };
  }

  async remove(id: string, organizationId: string): Promise<void> {
    const supplier = await this.findOne(id, organizationId);
    await this.db.transaction(async (manager) => {
      // Same rule as customers (QA C-03): a supplier named on bills or orders stays.
      await assertNoDependents(manager, supplier.id, SUPPLIER_DEPENDENTS, 'suppliers.delete_blocked');
      await manager.remove(Supplier, supplier);
    });
  }
}