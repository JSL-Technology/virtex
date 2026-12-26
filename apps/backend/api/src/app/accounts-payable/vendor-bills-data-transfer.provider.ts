import { Injectable, OnModuleInit } from '@nestjs/common';
import { AccountDeterminationRegistry } from '../contracts/accounting/account-determination.contract';
import { AccountRole } from '../contracts/accounting/account-role.contract';
import { supplierInvoiceKey } from './supplier-invoice-key';
import { Repository } from 'typeorm';
import {
  DataTransferContext,
  DataTransferDataset,
  DataTransferFileProblem,
} from '../contracts/data-transfer/data-transfer.contract';
import { DataTransferRegistry } from '../contracts/data-transfer/data-transfer.registry';
import { PERMISSIONS } from '../shared/permissions';
import { BadRequestError } from '../i18n/localized.exception';
import { roundAmount, toCents } from '../common/money';
import { exampleDocumentNumber, purchaseCaptureProfile } from '../markets';
import { SuppliersService } from '../suppliers/suppliers.service';
import { AccountsPayableService } from './accounts-payable.service';
import { CreateVendorBillDto } from './dto/create-vendor-bill.dto';
import { VendorBillImportRowDto } from './dto/vendor-bill-import-row.dto';
import { VendorBill } from './entities/vendor-bill.entity';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** What a tax id and a document number are compared on: no spaces, no dashes, upper case. */
const normalize = (value: string | undefined | null) => (value ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

/**
 * Supplier bills, one row each, for export and import.
 *
 * Importing is how the payables a company already owes arrive from its previous system (and how
 * a batch of paper bills is keyed in a spreadsheet). Each row becomes a one-line bill and goes
 * through `AccountsPayableService.create`, so it meets the form's rules — the supplier must exist
 * (found by tax id), the document number must be well formed by its market's rule and not already
 * recorded for that supplier, the withholding follows from who the supplier is — and every bill
 * lands as a DRAFT, to be reviewed
 * and approved like any other before it reaches the ledger.
 *
 * For bills dated before the company started using the product, the expense account to give is
 * the opening-balance equity account: the expense is already in the books it came from, and the
 * payable it leaves is what the opening trial balance did not carry (see the opening-balances
 * dataset, which refuses the payables control account for exactly that reason).
 */
@Injectable()
export class VendorBillsDataTransferProvider implements DataTransferDataset<VendorBillImportRowDto>, OnModuleInit {
  readonly id = 'vendor_bills';
  readonly labelKey = 'data_transfer.datasets.vendor_bills';
  readonly hintKey = 'data_transfer.hints.vendor_bills';
  readonly viewPermission = PERMISSIONS.ACCOUNTS_PAYABLE_VIEW;
  readonly columns = [
    // `numero_fiscal` was one authority's name for it, in a file every market imports. The example
    // is the market's own (`templateExample`), so nothing here shows another country's shape.
    { key: 'numero_fiscal', property: 'supplierFiscalNumber' },
    { key: 'numero_proveedor', property: 'supplierInvoiceNumber', example: 'FAC-000123' },
    { key: 'proveedor', property: 'vendorName' },
    { key: 'tax_id_proveedor', property: 'vendorTaxId', required: true, example: '131-12345-7' },
    { key: 'fecha', property: 'date', required: true, example: '2026-01-15' },
    { key: 'vencimiento', property: 'dueDate', required: true, example: '2026-02-14' },
    { key: 'moneda', property: 'currencyCode', example: 'DOP' },
    { key: 'concepto', property: 'description', required: true, example: 'Servicio de mantenimiento enero' },
    { key: 'cuenta_gasto', property: 'expenseAccountCode', required: true, example: '6105' },
    { key: 'subtotal', property: 'subtotal', required: true, example: '10000.00' },
    { key: 'impuesto', property: 'taxAmount', example: '1800.00' },
    { key: 'total', property: 'total', example: '11800.00' },
    { key: 'saldo', property: 'balance' },
    { key: 'estado', property: 'status' },
  ] as const;

  readonly import = {
    createPermission: PERMISSIONS.ACCOUNTS_PAYABLE_CREATE,
    dto: VendorBillImportRowDto,
    check: async (row: VendorBillImportRowDto, context: DataTransferContext) => {
      await this.service.assertImportable(await this.toBill(row, context.organizationId), context.organizationId);
    },
    checkFile: async (rows: readonly VendorBillImportRowDto[]) => this.duplicatesInFile(rows),
    create: async (row: VendorBillImportRowDto, context: DataTransferContext) => {
      await this.service.create(await this.toBill(row, context.organizationId), context.organizationId, context.userId);
    },
    templateExample: async (context: DataTransferContext) => this.marketExample(context.organizationId),
  };

  constructor(
    private readonly registry: DataTransferRegistry,
    private readonly service: AccountsPayableService,
    private readonly suppliers: SuppliersService,
    private readonly db: TenantUnitOfWork,
    @InjectTenantRepository(VendorBill) private readonly bills: Repository<VendorBill>,
    /** The payables control account, by the rule the bills post with (ARQ-02). */
    private readonly accountDetermination: AccountDeterminationRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this as DataTransferDataset);
  }

  async exportPage(organizationId: string, take: number, skip: number) {
    const [bills, total] = await this.bills.findAndCount({
      where: { organizationId },
      relations: { vendor: true, lines: true },
      order: { date: 'DESC', id: 'ASC' },
      take,
      skip,
    });
    const accountIds = [...new Set(bills.flatMap((bill) => bill.lines ?? []).map((line) => line.expenseAccountId).filter(Boolean))];
    const codes = new Map<string, string>(
      accountIds.length
        ? (
            await this.db.query(`SELECT id, code FROM accounts WHERE organization_id = $1 AND id = ANY($2)`, [
              organizationId,
              accountIds,
            ])
          ).map((row: { id: string; code: string }) => [row.id, row.code])
        : [],
    );
    const rows = bills.map((bill) => {
      const lines = bill.lines ?? [];
      const firstAccount = lines.find((line) => line.expenseAccountId)?.expenseAccountId;
      return {
        ...bill,
        vendorName: bill.vendor?.name ?? null,
        vendorTaxId: bill.vendor?.taxId ?? null,
        description: lines.map((line) => line.product).filter(Boolean).join('; ') || null,
        expenseAccountCode: firstAccount ? (codes.get(firstAccount) ?? null) : null,
        subtotal: roundAmount(lines.reduce((sum, line) => sum + Number(line.total ?? 0), 0)),
      };
    });
    return { rows: rows as unknown as Array<Record<string, unknown>>, total };
  }

  /** The row as the bill the form would have sent. */
  private async toBill(row: VendorBillImportRowDto, organizationId: string): Promise<CreateVendorBillDto> {
    const taxAmount = row.taxAmount ?? 0;
    if (row.total !== undefined && toCents(row.total) !== toCents(row.subtotal) + toCents(taxAmount)) {
      throw new BadRequestError('data_transfer.vendor_bills.total_mismatch', {
        total: row.total,
        expected: roundAmount(row.subtotal + taxAmount),
      });
    }
    if (row.dueDate < row.date) throw new BadRequestError('data_transfer.vendor_bills.due_before_date');

    const supplier = await this.suppliers.findByTaxId(organizationId, row.vendorTaxId);
    if (!supplier) {
      throw new BadRequestError('data_transfer.vendor_bills.unknown_supplier', { taxId: row.vendorTaxId });
    }
    const payables = await this.accountDetermination.accountFor(this.db.manager, organizationId, AccountRole.ACCOUNTS_PAYABLE);
    const [account] = await this.db.query(
      `SELECT a.id, a."isPostable" AS "isPostable", a."isActive" AS "isActive", a.is_blocked_for_posting AS "blocked",
              (a.id IS NOT DISTINCT FROM $3::uuid) AS "isPayables"
         FROM accounts a
        WHERE a.organization_id = $1 AND a.code = $2`,
      [organizationId, row.expenseAccountCode, payables],
    );
    if (!account) {
      throw new BadRequestError('data_transfer.vendor_bills.unknown_account', { code: row.expenseAccountCode });
    }
    if (!account.isPostable || !account.isActive || account.blocked || account.isPayables) {
      throw new BadRequestError('data_transfer.vendor_bills.account_not_usable', { code: row.expenseAccountCode });
    }

    return Object.assign(new CreateVendorBillDto(), {
      vendorId: supplier.id,
      supplierFiscalNumber: row.supplierFiscalNumber,
      // The payables of another system: whatever document backs one was issued there.
      issuedElsewhere: true,
      supplierInvoiceNumber: row.supplierInvoiceNumber?.trim() || undefined,
      date: row.date,
      dueDate: row.dueDate,
      currencyCode: row.currencyCode?.toUpperCase(),
      taxAmount,
      lines: [
        {
          product: row.description,
          quantity: 1,
          unitPrice: row.subtotal,
          total: row.subtotal,
          expenseAccountId: account.id as string,
        },
      ],
    });
  }

  /**
   * The sample row of the template, in the shapes of the company's own market: its supplier
   * identifier, the document number its authority issues, its currency. The samples were constants
   * — a Dominican RNC and a Dominican comprobante — in a file a Mexican or Chilean company imports.
   */
  private async marketExample(organizationId: string): Promise<Record<string, string>> {
    const [organization] = await this.db.query<Array<{ country: string | null; base_currency: string | null }>>(
      `SELECT "country", "base_currency" FROM "organizations" WHERE "id" = $1`,
      [organizationId],
    );
    const profile = purchaseCaptureProfile(organization?.country ?? null);
    const example: Record<string, string> = {};
    // The identifier the market's own documents print, with the example its rule declares.
    const identifier = profile.issuerIdentifiers.find((entry) => entry.example);
    if (identifier?.example) example['vendorTaxId'] = identifier.example;
    if (organization?.base_currency) example['currencyCode'] = organization.base_currency;
    // A market whose numbers the product does not check has no shape to show: the column is left
    // empty rather than filled with another market's.
    const document = exampleDocumentNumber(profile.countryCode);
    example['supplierFiscalNumber'] = document ?? '';
    return example;
  }

  /** The same supplier's same document twice in one file: the second would be refused at commit. */
  private async duplicatesInFile(rows: readonly VendorBillImportRowDto[]): Promise<DataTransferFileProblem[]> {
    const seen = new Map<string, number>();
    const problems: DataTransferFileProblem[] = [];
    rows.forEach((row, index) => {
      // The fiscal identifier and the supplier's own number each identify one document.
      const ids: Array<{ column: 'numero_fiscal' | 'numero_proveedor'; key: string | null; value?: string }> = [
        { column: 'numero_fiscal', key: normalize(row.supplierFiscalNumber) || null, value: row.supplierFiscalNumber },
        { column: 'numero_proveedor', key: supplierInvoiceKey(row.supplierInvoiceNumber), value: row.supplierInvoiceNumber },
      ];
      for (const id of ids) {
        if (!id.key) continue;
        const key = `${id.column}:${normalize(row.vendorTaxId)}:${id.key}`;
        const first = seen.get(key);
        if (first === undefined) seen.set(key, index);
        else problems.push({ index, column: id.column, key: 'data_transfer.duplicate_in_file', params: { value: id.value, first: first + 2 } });
      }
    });
    return problems;
  }
}
