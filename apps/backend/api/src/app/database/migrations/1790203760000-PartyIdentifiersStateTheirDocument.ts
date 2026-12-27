import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A party's identifier says which document it is, and that document is one the catalogue declares (L-8a).
 *
 * ## What was there
 *
 * `customers`, `suppliers` and `employees` each held an identifier beside two optional columns, the
 * catalogue's code and the issuing country, with one check that kept those two together:
 *
 *     CK_customers_identity_document_pair
 *       (identity_document_type_code IS NULL AND identity_document_country IS NULL)
 *       OR (identity_document_type_code IS NOT NULL AND identity_document_country IS NOT NULL)
 *
 * Nothing tied them to the number. A customer could hold `131246790` and no document, or a cédula
 * and no number, and the code pointed at nothing, so a code no country issues was stored as readily
 * as a real one. Every reader then decided for itself what an untyped number was: the buyer kind's
 * default document, a guess from its letters, `CPF`.
 *
 * ## What it is now
 *
 * - `CK_<table>_identity_document`: a number and the document it is, or neither. A blank number is
 *   no number.
 * - `FK_<table>_identity_document_type`: the document is one the catalogue declares, by its natural
 *   key `identity_document_types (country_code, code)`. Nothing deletes from that catalogue: the boot
 *   upserts it (`IdentityDocumentService.seed`), and a document is retired by `valid_until`.
 *
 * `1789005200000` left the key out for two reasons, and neither holds. «TypeORM emits no constraint
 * for a composite relation that references non-primary columns»: TypeORM 0.3.31 does, and
 * `check:schema-drift` reports the entity's `@ManyToOne` as this very constraint when the migration
 * is missing. «A counterparty can be established in a country the catalogue does not cover»: the
 * resolver stores the catalogue entry's own country, `XX` for a passport or a foreign tax id, so no
 * write it lets through falls outside the catalogue.
 *
 * ## The data
 *
 * A blank number becomes NULL, which is how the application already reads it
 * (`blankToNullTransformer`). A number with no document, or a document with no number, is not typed
 * here: which document a number is, the catalogue's validators decide, and they live in the
 * application, while a migration writes its own era's schema and does not run live code. The
 * migration stops, changing nothing, and names each row. Whoever owns the data types it through the
 * application and runs this again.
 *
 * ## Recovery
 *
 * `down` drops the foreign keys and the checks and restores the pair checks. It changes no data:
 * the blanks that became NULL stay NULL, which the application reads the same way, and the
 * catalogue rows stay, as the boot would write them anyway.
 */
/**
 * The identity-document catalogue as this migration found it declared (`IDENTITY_DOCUMENT_TYPES`),
 * frozen: country, code, label key, label, example, pattern, checksum, canonical form, applies to,
 * requirement, used for, default, issuing authority, order. The foreign keys need the rows before
 * any boot writes them, and CI runs the suites on a database fresh from its migrations. A row that
 * already exists is the boot's to keep in step (`IdentityDocumentService.seed`); it is left as is.
 */
type CatalogueRow = [
  string,
  string,
  string,
  string | null,
  string | null,
  string,
  string | null,
  string,
  string,
  string,
  string[],
  boolean,
  string | null,
  number,
];
const CATALOGUE: readonly CatalogueRow[] = [
  [
    'DO',
    'CEDULA',
    'identity_document.do.cedula',
    'Cédula',
    '001-1234567-3',
    '^\\d{3}-?\\d{7}-?\\d$|^\\d{11}$',
    'do_cedula_luhn10',
    'digits',
    'individual',
    'required',
    ['payroll', 'invoicing', 'registration'],
    true,
    'JCE',
    10,
  ],
  [
    'DO',
    'RNC',
    'identity_document.do.rnc',
    'RNC',
    '131-12345-7',
    '^\\d{3}-?\\d{5}-?\\d$|^\\d{9}$',
    'do_rnc_mod11',
    'digits',
    'company',
    'required',
    ['invoicing', 'registration'],
    true,
    'DGII',
    20,
  ],
  [
    'US',
    'SSN',
    'identity_document.us.ssn',
    'SSN / ITIN',
    '123-45-6789',
    '^\\d{3}-?\\d{2}-?\\d{4}$',
    'us_ssn_itin',
    'digits',
    'individual',
    'required',
    ['payroll', 'invoicing', 'registration'],
    true,
    'SSA / IRS',
    10,
  ],
  [
    'US',
    'EIN',
    'identity_document.us.ein',
    'EIN',
    '12-3456789',
    '^\\d{2}-?\\d{7}$',
    'us_ein_prefix',
    'digits',
    'company',
    'required',
    ['invoicing', 'registration'],
    true,
    'IRS',
    20,
  ],
  [
    'MX',
    'CURP',
    'identity_document.mx.curp',
    'CURP',
    'DEMS010203HDFLRL09',
    '^[A-Z][AEIOUX][A-Z]{2}\\d{6}[HM][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z\\d]\\d$',
    null,
    'alphanumeric',
    'individual',
    'required',
    ['payroll'],
    true,
    'RENAPO',
    10,
  ],
  [
    'MX',
    'RFC',
    'identity_document.mx.rfc',
    'RFC',
    'DEM010203AB5',
    '^[A-ZÑ&]{3,4}\\d{6}[A-Z\\d]{3}$',
    'mx_rfc',
    'alphanumeric',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SAT',
    20,
  ],
  [
    'CO',
    'CC',
    'identity_document.co.cc',
    'Cédula de ciudadanía',
    '1020304050',
    '^\\d{6,10}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll', 'invoicing'],
    true,
    'Registraduría Nacional',
    10,
  ],
  [
    'CO',
    'NIT',
    'identity_document.co.nit',
    'NIT',
    '900123456-8',
    '^\\d{9,10}-?\\d$',
    'co_nit_mod11',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'DIAN',
    20,
  ],
  [
    'CL',
    'RUN',
    'identity_document.cl.run',
    'RUN',
    '12.345.678-5',
    '^\\d{1,2}\\.?\\d{3}\\.?\\d{3}-?[0-9Kk]$',
    'cl_rut_mod11',
    'alphanumeric',
    'individual',
    'required',
    ['payroll'],
    true,
    'Registro Civil',
    10,
  ],
  [
    'CL',
    'RUT',
    'identity_document.cl.rut',
    'RUT',
    '76.086.428-5',
    '^\\d{1,2}\\.?\\d{3}\\.?\\d{3}-?[0-9Kk]$',
    'cl_rut_mod11',
    'alphanumeric',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SII',
    20,
  ],
  [
    'PE',
    'DNI',
    'identity_document.pe.dni',
    'DNI',
    '12345678',
    '^\\d{8}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'RENIEC',
    10,
  ],
  [
    'PE',
    'RUC',
    'identity_document.pe.ruc',
    'RUC',
    '20123456786',
    '^(10|15|17|20)\\d{9}$',
    'pe_ruc_mod11',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SUNAT',
    20,
  ],
  [
    'AR',
    'DNI',
    'identity_document.ar.dni',
    'DNI',
    '12345678',
    '^\\d{7,8}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'RENAPER',
    10,
  ],
  [
    'AR',
    'CUIT',
    'identity_document.ar.cuit',
    'CUIT / CUIL',
    '30-71234567-1',
    '^\\d{2}-?\\d{8}-?\\d$',
    'ar_cuit_mod11',
    'digits',
    'both',
    'required',
    ['payroll', 'invoicing', 'registration'],
    false,
    'AFIP',
    20,
  ],
  [
    'BR',
    'CPF',
    'identity_document.br.cpf',
    'CPF',
    '123.456.789-09',
    '^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$',
    'br_cpf',
    'digits',
    'individual',
    'required',
    ['payroll', 'invoicing', 'registration'],
    true,
    'Receita Federal',
    10,
  ],
  [
    'BR',
    'CNPJ',
    'identity_document.br.cnpj',
    'CNPJ',
    '11.222.333/0001-81',
    '^\\d{2}\\.?\\d{3}\\.?\\d{3}/?\\d{4}-?\\d{2}$',
    'br_cnpj',
    'digits',
    'company',
    'required',
    ['invoicing', 'registration'],
    true,
    'Receita Federal',
    20,
  ],
  [
    'EC',
    'CEDULA',
    'identity_document.ec.cedula',
    'Cédula de identidad',
    '1710034065',
    '^\\d{10}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'Registro Civil',
    10,
  ],
  [
    'EC',
    'RUC',
    'identity_document.ec.ruc',
    'RUC',
    '1790123456001',
    '^\\d{13}$',
    'ec_ruc',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SRI',
    20,
  ],
  [
    'UY',
    'CEDULA',
    'identity_document.uy.cedula',
    'Cédula de identidad',
    '12345672',
    '^\\d{6,8}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'DNIC',
    10,
  ],
  [
    'UY',
    'RUT',
    'identity_document.uy.rut',
    'RUT',
    '211003420017',
    '^\\d{12}$',
    'uy_rut_mod11',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'DGI',
    20,
  ],
  [
    'PY',
    'CEDULA',
    'identity_document.py.cedula',
    'Cédula de identidad',
    '1234567',
    '^\\d{4,8}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'Departamento de Identificaciones',
    10,
  ],
  [
    'PY',
    'RUC',
    'identity_document.py.ruc',
    'RUC',
    '80012345-0',
    '^\\d{5,8}-?\\d$',
    'py_ruc_mod11',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SET',
    20,
  ],
  [
    'BO',
    'CI',
    'identity_document.bo.ci',
    'Cédula de identidad',
    '1234567',
    '^\\d{4,10}(-?[A-Za-z0-9]{1,3})?$',
    null,
    'alphanumeric',
    'individual',
    'required',
    ['payroll'],
    true,
    'SEGIP',
    10,
  ],
  [
    'BO',
    'NIT',
    'identity_document.bo.nit',
    'NIT',
    '1234567890',
    '^\\d{7,12}$',
    'bo_nit',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SIN',
    20,
  ],
  [
    'VE',
    'CI',
    'identity_document.ve.ci',
    'Cédula de identidad',
    'V-12345678',
    '^[VEve]?-?\\d{5,9}$',
    null,
    'alphanumeric',
    'individual',
    'required',
    ['payroll'],
    true,
    'SAIME',
    10,
  ],
  [
    'VE',
    'RIF',
    'identity_document.ve.rif',
    'RIF',
    'J-30599168-5',
    '^[VEJPGvejpg]-?\\d{8}-?\\d$',
    've_rif_mod11',
    'alphanumeric',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SENIAT',
    20,
  ],
  [
    'PA',
    'CEDULA',
    'identity_document.pa.cedula',
    'Cédula de identidad',
    '8-430-70',
    '^[A-Za-z0-9]+(-[A-Za-z0-9]+){1,3}$',
    null,
    'segmented',
    'individual',
    'required',
    ['payroll'],
    true,
    'Tribunal Electoral',
    10,
  ],
  [
    'PA',
    'RUC',
    'identity_document.pa.ruc',
    'RUC',
    '15512345-2-2018',
    '^[\\dA-Za-z]+(-[\\dA-Za-z]+){1,4}$',
    'pa_ruc',
    'segmented',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'DGI',
    20,
  ],
  [
    'CR',
    'CEDULA_FISICA',
    'identity_document.cr.cedula_fisica',
    'Cédula física',
    '112345678',
    '^\\d{9}$',
    'cr_cedula_fisica',
    'digits',
    'individual',
    'required',
    ['payroll', 'invoicing', 'registration'],
    true,
    'TSE',
    10,
  ],
  [
    'CR',
    'CEDULA_JURIDICA',
    'identity_document.cr.cedula_juridica',
    'Cédula jurídica',
    '3101123456',
    '^\\d{10}$',
    'cr_cedula_juridica',
    'digits',
    'company',
    'required',
    ['invoicing', 'registration'],
    true,
    'Registro Nacional',
    20,
  ],
  [
    'GT',
    'CUI',
    'identity_document.gt.cui',
    'CUI (DPI)',
    '1234567890101',
    '^\\d{13}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'RENAP',
    10,
  ],
  [
    'GT',
    'NIT',
    'identity_document.gt.nit',
    'NIT',
    '1234567-9',
    '^\\d{2,12}-?[0-9Kk]$',
    'gt_nit_mod11',
    'alphanumeric',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SAT',
    20,
  ],
  [
    'SV',
    'DUI',
    'identity_document.sv.dui',
    'DUI',
    '01234567-8',
    '^\\d{8}-?\\d$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'RNPN',
    10,
  ],
  [
    'SV',
    'NIT',
    'identity_document.sv.nit',
    'NIT',
    '0614-123456-001-2',
    '^\\d{4}-?\\d{6}-?\\d{3}-?\\d$',
    'sv_nit',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'Ministerio de Hacienda',
    20,
  ],
  [
    'HN',
    'DNI',
    'identity_document.hn.dni',
    'Identidad',
    '0801199012345',
    '^\\d{13}$',
    null,
    'digits',
    'individual',
    'required',
    ['payroll'],
    true,
    'RNP',
    10,
  ],
  [
    'HN',
    'RTN',
    'identity_document.hn.rtn',
    'RTN',
    '08019012345678',
    '^\\d{14}$',
    'hn_rtn',
    'digits',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'SAR',
    20,
  ],
  [
    'NI',
    'CI',
    'identity_document.ni.ci',
    'Cédula de identidad',
    '001-230592-1002X',
    '^\\d{3}-?\\d{6}-?\\d{4}[A-Za-z]$',
    null,
    'alphanumeric',
    'individual',
    'required',
    ['payroll'],
    true,
    'CSE',
    10,
  ],
  [
    'NI',
    'RUC',
    'identity_document.ni.ruc',
    'RUC',
    'J0310000012345',
    '^[A-Za-z0-9]{14}$',
    'ni_ruc',
    'alphanumeric',
    'both',
    'required',
    ['invoicing', 'registration'],
    true,
    'DGI',
    20,
  ],
  [
    'XX',
    'PASSPORT',
    'identity_document.passport',
    null,
    null,
    '^[A-Za-z0-9]{5,20}$',
    null,
    'alphanumeric',
    'individual',
    'optional',
    ['payroll', 'invoicing'],
    false,
    null,
    900,
  ],
  [
    'XX',
    'FOREIGN_TAX_ID',
    'identity_document.foreign_tax_id',
    null,
    null,
    '^(?=(?:[^A-Za-z0-9]*[A-Za-z0-9]){3,20}[^A-Za-z0-9]*$)[A-Za-z0-9][A-Za-z0-9 ./-]*[A-Za-z0-9]$',
    null,
    'alphanumeric',
    'both',
    'optional',
    ['invoicing'],
    false,
    null,
    910,
  ],
];

interface Party {
  readonly table: 'customers' | 'suppliers' | 'employees';
  /** The column that holds the identifier. */
  readonly number: string;
  /** Whether the identifier is plain text that can be blank (an employee's is sealed). */
  readonly plain: boolean;
}

const PARTIES: readonly Party[] = [
  { table: 'customers', number: '"taxId"', plain: true },
  { table: 'suppliers', number: '"taxId"', plain: true },
  { table: 'employees', number: 'identity_document', plain: false },
];

export class PartyIdentifiersStateTheirDocument1790203760000 implements MigrationInterface {
  name = 'PartyIdentifiersStateTheirDocument1790203760000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const row of CATALOGUE) {
      await queryRunner.query(
        `INSERT INTO identity_document_types (
           country_code, code, label_key, label_verbatim, example, pattern, checksum, canonical_form,
           applies_to, requirement, used_for, is_default, issuing_authority, sort_order
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (country_code, code) DO NOTHING`,
        row,
      );
    }

    for (const party of PARTIES.filter((candidate) => candidate.plain)) {
      await queryRunner.query(
        `UPDATE "${party.table}" SET ${party.number} = NULL WHERE btrim(${party.number}) = ''`,
      );
    }

    const halves: string[] = [];
    for (const party of PARTIES) {
      const rows: Array<{ id: string; state: string }> =
        await queryRunner.query(
          `SELECT id::text AS id,
                CASE WHEN ${party.number} IS NULL THEN 'a document and no number' ELSE 'a number and no document' END AS state
           FROM "${party.table}"
          WHERE (${party.number} IS NULL) <> (identity_document_type_code IS NULL)
          ORDER BY id`,
        );
      halves.push(
        ...rows.map((row) => `${party.table} ${row.id} (${row.state})`),
      );
    }
    if (halves.length > 0) {
      throw new Error(
        `PartyIdentifiersStateTheirDocument: ${halves.length} row(s) hold half an identifier; ` +
          `type them through the application, which reads the document from the catalogue, then run this again: ${halves.join('; ')}`,
      );
    }

    for (const party of PARTIES) {
      const number = party.plain
        ? `${party.number} IS NOT NULL AND btrim(${party.number}) <> ''`
        : `${party.number} IS NOT NULL`;
      await queryRunner.query(
        `ALTER TABLE "${party.table}" DROP CONSTRAINT "CK_${party.table}_identity_document_pair"`,
      );
      await queryRunner.query(
        `ALTER TABLE "${party.table}" ADD CONSTRAINT "CK_${party.table}_identity_document" CHECK (
           (${party.number} IS NULL AND identity_document_type_code IS NULL AND identity_document_country IS NULL)
           OR (${number} AND identity_document_type_code IS NOT NULL AND identity_document_country IS NOT NULL))`,
      );
      await queryRunner.query(
        `ALTER TABLE "${party.table}" ADD CONSTRAINT "FK_${party.table}_identity_document_type"
           FOREIGN KEY (identity_document_country, identity_document_type_code)
           REFERENCES identity_document_types (country_code, code)`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const party of [...PARTIES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE "${party.table}" DROP CONSTRAINT "FK_${party.table}_identity_document_type"`,
      );
      await queryRunner.query(
        `ALTER TABLE "${party.table}" DROP CONSTRAINT "CK_${party.table}_identity_document"`,
      );
      await queryRunner.query(
        `ALTER TABLE "${party.table}" ADD CONSTRAINT "CK_${party.table}_identity_document_pair" CHECK (
           (identity_document_type_code IS NULL AND identity_document_country IS NULL)
           OR (identity_document_type_code IS NOT NULL AND identity_document_country IS NOT NULL))`,
      );
    }
  }
}
