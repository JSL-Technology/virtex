import { IsEmail, IsNotEmpty, IsNumber, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import * as ExcelJS from 'exceljs';
import { DataTransferDataset } from '../contracts/data-transfer/data-transfer.contract';
import { DataTransferRegistry } from '../contracts/data-transfer/data-transfer.registry';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { BadRequestError } from '../i18n/localized.exception';
import { I18nService } from '../i18n/i18n.service';
import { AuthenticatedUser } from '../security/principal';
import { DataTransferService } from './data-transfer.service';
import { DataTransferRun, DataTransferStatus } from './entities/data-transfer-run.entity';
import { inspectedFile } from '../common/uploads/testing/inspected-file';

class ContactDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  name: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  code?: string;
}

class BuyerDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsObject()
  fiscalProfile?: Record<string, string>;
}

class BalanceDto {
  @IsString()
  @IsNotEmpty()
  account: string;

  @IsNumber()
  amount: number;
}

/**
 * Export and import (QA A-10): the screens were a mock with a hard-coded history and buttons on a
 * timer. These pin what the real thing promises.
 */
describeWithDb('data transfer', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let organizationId: string;
  let service: DataTransferService;
  let stored: ContactDto[];
  const existing = new Set(['TAKEN']);

  const user = (permissions: string[]): AuthenticatedUser => ({
    id: '11111111-1111-4111-8111-111111111111',
    email: 'ana@example.test',
    firstName: 'Ana',
    lastName: 'Pérez',
    organizationId,
    roles: [],
    permissions,
  });
  const admin = () => user(['contacts:view', 'contacts:create']);

  const dataset: DataTransferDataset<ContactDto> = {
    id: 'contacts',
    labelKey: 'data_transfer.datasets.contacts',
    viewPermission: 'contacts:view',
    columns: [
      { key: 'nombre', property: 'name', required: true, example: 'Ana' },
      { key: 'correo', property: 'email', example: 'ana@example.test' },
      { key: 'codigo', property: 'code', example: 'C-1' },
    ],
    exportPage: async (_org, take, skip) => ({
      rows: [
        { name: '=HYPERLINK("http://evil")', email: 'x@example.test', code: '-500' },
        { name: 'Comas, "y" comillas', email: null, code: 'C-2' },
      ].slice(skip, skip + take),
      total: 2,
    }),
    import: {
      createPermission: 'contacts:create',
      dto: ContactDto,
      uniqueBy: 'codigo',
      exists: async (value) => existing.has(value.toUpperCase()),
      check: async (dto) => {
        if (dto.name === 'Prohibido') throw new BadRequestError('contacts.name_not_allowed');
      },
      create: async (dto) => {
        stored.push(dto);
      },
    },
  };

  /** Rows that only mean something together: they must add up to zero, and land all at once. */
  let posted: BalanceDto[][];
  let refuseCommit = false;
  const balances: DataTransferDataset<BalanceDto> = {
    id: 'balances',
    labelKey: 'data_transfer.datasets.balances',
    viewPermission: 'balances:view',
    columns: [
      { key: 'cuenta', property: 'account', required: true },
      { key: 'importe', property: 'amount', required: true },
    ],
    exportPage: async () => ({ rows: [], total: 0 }),
    import: {
      createPermission: 'balances:create',
      dto: BalanceDto,
      checkFile: async (dtos) => {
        const sum = dtos.reduce((total, dto) => total + dto.amount, 0);
        const problems = dtos
          .map((dto, index) => ({ dto, index }))
          .filter(({ dto }) => dto.account === 'X')
          .map(({ index }) => ({ index, column: 'cuenta', key: 'balances.unknown_account' }));
        return sum === 0 ? problems : [...problems, { key: 'balances.unbalanced', params: { sum } }];
      },
      createAll: async (dtos) => {
        if (refuseCommit) throw new BadRequestError('balances.period_closed');
        posted.push([...dtos]);
      },
    },
  };
  const ledgerUser = () => user(['balances:view', 'balances:create']);

  /**
   * Columns the company's market adds (L-8b3b): a buyer's answer to its authority, carried in one
   * entry of an object property. Each market names its own; the company's is the one read.
   */
  let buyers: BuyerDto[];
  let askedOf: string[];
  const buyersDataset: DataTransferDataset<BuyerDto> = {
    id: 'buyers',
    labelKey: 'data_transfer.datasets.buyers',
    viewPermission: 'buyers:view',
    columns: [{ key: 'nombre', property: 'name', required: true }],
    marketColumns: (country) => {
      askedOf.push(country);
      return [
        { key: 'fiscal_condicion', property: 'fiscalProfile.condition', required: true, example: `${country}-1` },
        { key: 'fiscal_giro', property: 'fiscalProfile.activity' },
      ];
    },
    exportPage: async () => ({ rows: [{ name: 'Ana', fiscalProfile: { condition: '5', activity: 'Comercio' } }, { name: 'Luis', fiscalProfile: {} }], total: 2 }),
    import: {
      createPermission: 'buyers:create',
      dto: BuyerDto,
      create: async (dto) => {
        buyers.push(dto);
      },
    },
  };
  const buyerUser = () => user(['buyers:view', 'buyers:create']);

  /** A CSV as the import routes hand it over: inspected, typed by its bytes. */
  const csvFile = (text: string) => inspectedFile('dataImport', 'contactos.csv', text);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'Transferencia');
    const registry = new DataTransferRegistry();
    registry.register(dataset as DataTransferDataset);
    registry.register(balances as DataTransferDataset);
    registry.register(buyersDataset as DataTransferDataset);
    service = new DataTransferService(registry, db.uow.getRepository(DataTransferRun), new I18nService());
  });

  beforeEach(() => {
    stored = [];
    posted = [];
    buyers = [];
    askedOf = [];
    refuseCommit = false;
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  afterAll(() => db?.close());

  it('imports nothing when any row fails, and names every problem by line and column', () =>
    db.asTenant(organizationId, async () => {
      const report = await service.import(
        admin(),
        'contacts',
        await csvFile('nombre,correo,codigo\nAna,ana@example.test,C-1\n,no-es-correo,C-2\nLuis,,c-1\nMara,,taken\nProhibido,,C-9\n'),
        'commit',
      );

      expect(report.status).toBe(DataTransferStatus.FAILED);
      expect(report.importedRows).toBe(0);
      expect(stored).toEqual([]);
      const at = (row: number, column?: string) =>
        report.problems.filter((p) => p.row === row && (column === undefined || p.column === column));
      expect(at(3, 'nombre').length).toBeGreaterThan(0);
      expect(at(3, 'correo').length).toBeGreaterThan(0);
      expect(at(4, 'codigo')[0]).toMatchObject({ key: 'data_transfer.duplicate_in_file', params: { first: 2 } });
      expect(at(5, 'codigo')[0]).toMatchObject({ key: 'data_transfer.already_exists' });
      expect(at(6)[0]).toMatchObject({ key: 'contacts.name_not_allowed' });
      expect(report.failedRows).toBe(5 - 1);
    }));

  it('validates without writing, then commits the same file', () =>
    db.asTenant(organizationId, async () => {
      const file = await csvFile('nombre;correo;codigo\nAna;ana@example.test;C-1\nLuis;luis@example.test;C-2\n');

      const checked = await service.import(admin(), 'contacts', file, 'validate');
      expect(checked).toMatchObject({ status: DataTransferStatus.VALIDATED, totalRows: 2, importedRows: 0 });
      expect(stored).toEqual([]);

      const committed = await service.import(admin(), 'contacts', file, 'commit');
      expect(committed).toMatchObject({ status: DataTransferStatus.COMPLETED, importedRows: 2 });
      expect(stored.map((dto) => dto.name)).toEqual(['Ana', 'Luis']);
    }));

  it('refuses a file with unknown or missing columns before reading any row', () =>
    db.asTenant(organizationId, async () => {
      const report = await service.import(admin(), 'contacts', await csvFile('correo,telefono\na@example.test,1\n'), 'commit');
      expect(report.problems.map((p) => p.key)).toEqual(
        expect.arrayContaining(['data_transfer.unknown_columns', 'data_transfer.missing_columns']),
      );
    }));

  it('imports a file not made from the template, under the mapping the person confirmed', () =>
    db.asTenant(organizationId, async () => {
      const file = await csvFile('Nombre del contacto,E-mail,Notas\nAna,ana@example.test,vip\n');
      const report = await service.import(admin(), 'contacts', file, 'commit', {
        'Nombre del contacto': 'nombre',
        'E-mail': 'correo',
        Notas: null,
      });
      expect(report).toMatchObject({ status: DataTransferStatus.COMPLETED, importedRows: 1 });
      expect(stored).toEqual([expect.objectContaining({ name: 'Ana', email: 'ana@example.test' })]);

      const twice = await service.import(admin(), 'contacts', file, 'validate', { 'Nombre del contacto': 'nombre', 'E-mail': 'nombre' });
      expect(twice.problems[0]).toMatchObject({ key: 'data_transfer.mapping_duplicate_key' });
    }));

  it('proposes a mapping from the headers, and asks the assistant only for what they leave open', () =>
    db.asTenant(organizationId, async () => {
      const extract = jest.fn(async (request: { validate: (raw: unknown) => unknown }) => ({
        // The model is held to the real headers and keys: the invented ones are dropped.
        value: request.validate({ mapping: [{ header: 'mail del cliente', key: 'correo' }, { header: 'inventado', key: 'codigo' }, { header: 'notas', key: 'salario' }] }),
        requestId: 'r',
        model: 'm',
    }));
    const registry = new DataTransferRegistry();
    registry.register(dataset as DataTransferDataset);
    const withAi = new DataTransferService(registry, db.uow.getRepository(DataTransferRun), new I18nService(), {
      available: () => true,
      extract,
      compose: jest.fn(),
    } as never);

    const proposal = await withAi.proposeMapping(admin(), 'contacts', await csvFile('NOMBRE,Mail del cliente,Notas\nAna,ana@example.test,vip\n'));

    expect(proposal.mapping).toEqual({ nombre: 'nombre', 'mail del cliente': 'correo', notas: null });
    expect(proposal).toMatchObject({ source: 'ai', missing: [] });
    expect(stored).toEqual([]);
    await expect(withAi.proposeMapping(user(['contacts:view']), 'contacts', await csvFile('a\n1\n'))).rejects.toMatchObject({
      messageKey: 'data_transfer.not_allowed_to_import',
    });
    }));

  it('reads an Excel file the same way', () =>
    db.asTenant(organizationId, async () => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Hoja');
      sheet.addRow(['nombre', 'codigo']);
      sheet.addRow(['Rosa', 'X-1']);
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
      const report = await service.import(
        admin(),
        'contacts',
        await inspectedFile('dataImport', 'contactos.xlsx', buffer),
        'commit',
      );
      expect(report.status).toBe(DataTransferStatus.COMPLETED);
      expect(stored).toEqual([expect.objectContaining({ name: 'Rosa', code: 'X-1' })]);
    }));

  it('exports a CSV a spreadsheet cannot be tricked by', () =>
    db.asTenant(organizationId, async () => {
      const file = await service.export(admin(), 'contacts', 'csv');
      const text = file.body.toString('utf-8');

      // The product's one dialect (QA R3-B10): `sep=` and the reader's delimiter — a semicolon for
      // a Spanish reader, whose Excel put a comma-separated file in column A.
      expect(text.startsWith('\uFEFFsep=;\r\nnombre;correo;codigo\r\n')).toBe(true);
      // A formula is text; a negative number stays a number.
      expect(text).toContain(`'=HYPERLINK(""http://evil"")`);
      expect(text).toContain(';-500\r\n');
      expect(text).toContain('"Comas, ""y"" comillas";;C-2');
    }));

  it('reads back its own export: the `sep=` line names the delimiter and is not a row', () =>
    db.asTenant(organizationId, async () => {
      const report = await service.import(
        ledgerUser(),
        'balances',
        await csvFile('sep=;\ncuenta;importe\nA;100\nB;-100\n'),
        'validate',
      );
      expect(report.problems.filter((problem) => problem.key === 'data_transfer.file_unreadable')).toEqual([]);
      expect(report.totalRows).toBe(2);
    }));

  it('checks the file as a whole, and names the row a file-level problem is about', () =>
    db.asTenant(organizationId, async () => {
      const report = await service.import(ledgerUser(), 'balances', await csvFile('cuenta,importe\nA,100\nX,-40\n'), 'commit');

      expect(report.status).toBe(DataTransferStatus.FAILED);
      expect(posted).toEqual([]);
      expect(report.problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ row: 3, column: 'cuenta', key: 'balances.unknown_account' }),
          expect.objectContaining({ row: 0, key: 'balances.unbalanced', params: { sum: 60 } }),
        ]),
      );
      expect(report.failedRows).toBe(1);
    }));

  it('commits rows that belong together in one call, or not at all', () =>
    db.asTenant(organizationId, async () => {
      const file = await csvFile('cuenta,importe\nA,100\nB,-100\n');

      expect(await service.import(ledgerUser(), 'balances', file, 'validate')).toMatchObject({ status: DataTransferStatus.VALIDATED });
      expect(posted).toEqual([]);

      const committed = await service.import(ledgerUser(), 'balances', file, 'commit');
      expect(committed).toMatchObject({ status: DataTransferStatus.COMPLETED, importedRows: 2 });
      expect(posted).toHaveLength(1);
      expect(posted[0].map((dto) => [dto.account, dto.amount])).toEqual([['A', 100], ['B', -100]]);

      refuseCommit = true;
      const refused = await service.import(ledgerUser(), 'balances', file, 'commit');
      expect(refused).toMatchObject({ status: DataTransferStatus.FAILED, importedRows: 0 });
      expect(refused.problems).toEqual([expect.objectContaining({ row: 0, key: 'balances.period_closed' })]);
    }));

  it('requires the permissions a person would need by hand', () =>
    db.asTenant(organizationId, async () => {
      await expect(service.export(user([]), 'contacts', 'csv')).rejects.toMatchObject({
        messageKey: 'data_transfer.not_allowed_to_export',
      });
      await expect(service.import(user(['contacts:view']), 'contacts', await csvFile('nombre\nAna\n'), 'commit')).rejects.toMatchObject(
        { messageKey: 'data_transfer.not_allowed_to_import' },
      );
      expect(await service.datasets(user(['contacts:view']))).toEqual([
        expect.objectContaining({ id: 'contacts', importable: false }),
      ]);
    }));

  it('carries the columns the company’s market adds, into and out of one entry of the record', () =>
    db.asTenant(organizationId, async () => {
      const [country] = (await db.admin.query(`SELECT country FROM organizations WHERE id = $1`, [organizationId])) as { country: string }[];
      expect((await service.datasets(buyerUser()))[0].columns).toEqual([
        { key: 'nombre', required: true },
        { key: 'fiscal_condicion', required: true },
        { key: 'fiscal_giro', required: false },
      ]);
      expect(askedOf).toEqual([country.country]);

      const template = (await service.template(buyerUser(), 'buyers')).body.toString('utf-8');
      expect(template).toMatch(/nombre[;,]fiscal_condicion[;,]fiscal_giro/);
      expect(template).toContain(`${country.country}-1`);

      const exported = (await service.export(buyerUser(), 'buyers', 'csv')).body.toString('utf-8');
      expect(exported).toMatch(/Ana[;,]5[;,]Comercio/);

      const imported = await service.import(buyerUser(), 'buyers', await csvFile('nombre,fiscal_condicion,fiscal_giro\nAna,1,\nLuis,5,Servicios\n'), 'commit');
      expect(imported).toMatchObject({ status: DataTransferStatus.COMPLETED, importedRows: 2 });
      expect(buyers.map((dto) => [dto.name, dto.fiscalProfile])).toEqual([
        ['Ana', { condition: '1' }],
        ['Luis', { condition: '5', activity: 'Servicios' }],
      ]);

      // A required market column is as required as a fixed one: the file is refused whole.
      const missing = await service.import(buyerUser(), 'buyers', await csvFile('nombre\nAna\n'), 'commit');
      expect(missing.problems).toEqual([expect.objectContaining({ key: 'data_transfer.missing_columns', params: { columns: 'fiscal_condicion' } })]);
    }));

  it('refuses a dataset whose market repeats a fixed column, instead of letting one cell win', () =>
    db.asTenant(organizationId, async () => {
      const registry = new DataTransferRegistry();
      registry.register({ ...buyersDataset, marketColumns: () => [{ key: 'nombre', property: 'fiscalProfile.name' }] } as DataTransferDataset);
      const broken = new DataTransferService(registry, db.uow.getRepository(DataTransferRun), new I18nService());
      await expect(broken.datasets(buyerUser())).rejects.toThrow('declares the column nombre twice');
    }));

  it('keeps a real history: who, what and how it went', () =>
    db.asTenant(organizationId, async () => {
      await service.export(admin(), 'contacts', 'xlsx');
      const runs = await service.recentRuns(admin());
      expect(runs[0]).toMatchObject({ kind: 'EXPORT', dataset: 'contacts', format: 'xlsx', userName: 'Ana Pérez', totalRows: 2 });
      expect(runs.some((run) => run.kind === 'IMPORT' && run.status === DataTransferStatus.FAILED)).toBe(true);
    }));
});
