import { Injectable, OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';
import { DataTransferContext, DataTransferDataset } from '../contracts/data-transfer/data-transfer.contract';
import { DataTransferRegistry } from '../contracts/data-transfer/data-transfer.registry';
import { partyTemplateExample } from '../contracts/data-transfer/party-template-example';
import { PERMISSIONS } from '../shared/permissions';
import { CustomersService } from './customers.service';
import { ImportCustomerDto } from './dto/import-customer.dto';
import { Customer } from './entities/customer.entity';
import { PaymentTerms } from '../contracts/payment-terms/payment-terms.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { DataTransferColumn } from '../contracts/data-transfer/data-transfer.contract';
import { buyerFiscalFieldsFor } from '../markets';

/**
 * Customers, for export and import (QA A-10). Imported rows go through `CreateCustomerDto` and
 * `CustomersService.create`, so they meet the form's rules: tax-id check digit and document type,
 * the plan's customer limit, and per-tenant uniqueness of the tax id.
 *
 * The column keys are the same public contract DataSheets already uses (`nombre`, `tax_id`,
 * `correo`…), so a sheet downloaded from one opens in the other.
 */
@Injectable()
export class CustomersDataTransferProvider implements DataTransferDataset<ImportCustomerDto>, OnModuleInit {
  readonly id = 'customers';
  readonly labelKey = 'data_transfer.datasets.customers';
  readonly viewPermission = PERMISSIONS.CUSTOMERS_VIEW;
  readonly columns = [
    // The identifier, its document code and the country come from the company's own market
    // (`templateExample`); what is left here is a neutral placeholder, not another market's data.
    { key: 'nombre', property: 'companyName', required: true, example: 'Comercial Ejemplo SRL' },
    { key: 'tax_id', property: 'taxId' },
    { key: 'tipo_documento', property: 'identityDocumentTypeCode' },
    { key: 'pais_documento', property: 'identityDocumentCountry' },
    { key: 'tipo_contribuyente', property: 'taxpayerType', example: 'COMPANY' },
    // Company or natural person (L-8b2): asked of a document issued to both kinds when the
    // classification does not say it, as the form asks it.
    { key: 'clase_persona', property: 'taxpayerKind', example: 'company' },
    { key: 'regimen_tributario', property: 'taxRegime' },
    { key: 'contacto', property: 'contactPerson', example: 'Ana Pérez' },
    { key: 'correo', property: 'email', example: 'compras@ejemplo.test' },
    { key: 'telefono', property: 'phone' },
    { key: 'direccion', property: 'address', example: 'Calle Principal 100' },
    // The parts of the street line and the locality's code, where the customer's country states
    // them (`storedAddress`): Brazil's número, complemento, bairro and IBGE município.
    { key: 'numero', property: 'addressNumber' },
    { key: 'complemento', property: 'addressComplement' },
    { key: 'barrio', property: 'addressDistrict' },
    { key: 'ciudad', property: 'city' },
    { key: 'codigo_localidad', property: 'localityCode' },
    { key: 'provincia', property: 'stateOrProvince' },
    { key: 'codigo_postal', property: 'postalCode' },
    { key: 'pais', property: 'country', required: true },
    // The payment term by its code (ARQ-11). `dias_credito` is still read, so a sheet exported
    // before terms existed imports as it did: the company's single-installment term of those days.
    { key: 'condicion_pago', property: 'paymentTermCode', example: 'NET30' },
    { key: 'dias_credito', property: 'creditDays' },
  ] as const;

  /**
   * What the company's authority has it state about a buyer (`MarketIdentity.buyerFiscalFields`,
   * L-8b3b): one column per field, keyed by the field — `fiscal_condicion_iva` for AFIP's receiver
   * VAT condition — and carried in the customer's `fiscalProfile`. A field every buyer answers is a
   * required column; one asked of a kind of person only is checked row by row by the service.
   */
  marketColumns(country: string): readonly DataTransferColumn[] {
    return buyerFiscalFieldsFor(country).map((field) => ({
      key: `fiscal_${field.key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`,
      property: `fiscalProfile.${field.key}`,
      required: field.required && !field.appliesTo,
      example: field.example ?? field.options?.[0]?.code,
    }));
  }

  readonly import = {
    createPermission: PERMISSIONS.CUSTOMERS_CREATE,
    dto: ImportCustomerDto,
    uniqueBy: 'tax_id',
    exists: async (value: string, context: DataTransferContext) =>
      (await this.customers.count({ where: { organizationId: context.organizationId, taxId: value } })) > 0,
    check: async (dto: ImportCustomerDto, context: DataTransferContext) => {
      await this.resolveTerm(dto, context.organizationId);
      await this.service.assertImportable(dto, context.organizationId);
    },
    create: async (dto: ImportCustomerDto, context: DataTransferContext) => {
      const paymentTermId = await this.resolveTerm(dto, context.organizationId);
      const { paymentTermCode: _code, creditDays: _days, ...customer } = dto;
      await this.service.create({ ...customer, paymentTermId }, context.organizationId);
    },
    templateExample: async (context: DataTransferContext) => partyTemplateExample(context.country),
  };

  constructor(
    private readonly registry: DataTransferRegistry,
    private readonly service: CustomersService,
    private readonly db: TenantUnitOfWork,
    @InjectTenantRepository(Customer) private readonly customers: Repository<Customer>,
    private readonly paymentTerms: PaymentTerms,
  ) {}

  onModuleInit(): void {
    this.registry.register(this as DataTransferDataset);
  }

  async exportPage(organizationId: string, take: number, skip: number) {
    const [rows, total] = await this.customers.findAndCount({
      where: { organizationId },
      order: { companyName: 'ASC', id: 'ASC' },
      take,
      skip,
    });
    const terms = await this.paymentTerms.describe(
      organizationId,
      rows.map((row) => row.paymentTermId ?? '').filter(Boolean),
    );
    return {
      rows: rows.map((row) => {
        const term = row.paymentTermId ? terms.get(row.paymentTermId) : undefined;
        return { ...row, paymentTermCode: term?.code ?? null, creditDays: term?.creditDays ?? null };
      }) as unknown as Array<Record<string, unknown>>,
      total,
    };
  }

  /**
   * The term a row names, as an id: by code, else by days. Null when the row names none — the
   * company default then applies, as on the form. A code or a number of days the company has no
   * active term for refuses the row; so does a row whose code and days disagree.
   */
  private async resolveTerm(dto: ImportCustomerDto, organizationId: string): Promise<string | null> {
    const byCode = dto.paymentTermCode
      ? await this.paymentTerms.activeTermIdByCode(organizationId, dto.paymentTermCode)
      : null;
    if (dto.paymentTermCode && !byCode) {
      throw new BadRequestError('payment_terms.import_code_unknown', { code: dto.paymentTermCode });
    }
    const days = dto.creditDays === undefined || dto.creditDays === null ? null : Number(dto.creditDays);
    if (days === null) return byCode;
    if (byCode) {
      // Both stated: they have to be the same term, or the row says two things.
      const stated = (await this.paymentTerms.describe(organizationId, [byCode])).get(byCode);
      if (stated?.creditDays !== days) {
        throw new BadRequestError('payment_terms.import_code_contradicts_days', { code: dto.paymentTermCode, days });
      }
      return byCode;
    }
    const byDays = await this.paymentTerms.singleInstallmentTermOf(organizationId, days);
    if (!byDays) throw new BadRequestError('payment_terms.import_days_without_term', { days });
    return byDays;
  }
}
