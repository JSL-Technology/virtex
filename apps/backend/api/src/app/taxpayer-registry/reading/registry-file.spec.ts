import { zipOf } from '../../common/archives/testing/zip-of';
import { PublishedTaxpayer, TaxpayerRegistryFormatError, taxpayerRegistryOf } from '../../markets';
import { QA_HEADER, qaCedula, qaCompanyRnc, qaLine, qaPopulation, qaRegistryFile, qaTextFile, withWrongDigit } from '../testing/qa-registry';
import { describeRegistryFile, readRegistryFile, splitQuoted } from './registry-file';

const registry = taxpayerRegistryOf('DO')!;

async function read(archive: Buffer, batchSize = 1000): Promise<PublishedTaxpayer[]> {
  const rows: PublishedTaxpayer[] = [];
  await readRegistryFile(archive, registry, batchSize, async (batch) => void rows.push(...batch.rows));
  return rows;
}

/** A file with these lines after its header, written as they are. */
const fileOf = (...lines: string[]) => zipOf({ name: 'a.csv', bytes: Buffer.from([QA_HEADER, ...lines, ''].join('\n'), 'latin1') });

async function refusal(archive: Buffer): Promise<unknown> {
  const error = await read(archive).catch((caught) => caught);
  return error instanceof TaxpayerRegistryFormatError ? { reason: error.reason, ...error.at } : error;
}

describe('the published registry, read strictly', () => {
  it('reads every row, whatever its state, in the product’s words', async () => {
    const [company, person] = await read(
      qaRegistryFile([
        { taxId: qaCompanyRnc(1), name: 'QA-COMPAÑIA UNO', status: 'CESE TEMPORAL', regime: 'RST', startedOn: '01/02/1998' },
        { taxId: qaCedula(1), name: 'QA-PERSONA "UNA", LA DE SIEMPRE', activity: '', startedOn: '', status: 'DADO DE BAJA' },
      ]),
    );
    expect(company).toEqual({
      taxId: qaCompanyRnc(1), kind: 'COMPANY', checkDigitValid: true, legalName: 'QA-COMPAÑIA UNO', sourceName: null, nameInDoubt: false,
      activity: 'QA-SERVICIOS DE PRUEBA', startedOn: '1998-02-01', startedRaw: null, status: 'TEMPORARY_CLOSURE', regime: 'RST',
    });
    expect(person).toMatchObject({ kind: 'INDIVIDUAL', legalName: 'QA-PERSONA "UNA", LA DE SIEMPRE', activity: null, startedOn: null, startedRaw: null, status: 'DEREGISTERED' });
  });

  it('puts right what is unequivocal and keeps what was published beside it', async () => {
    const [first, second, third] = await read(
      qaRegistryFile([
        { taxId: qaCompanyRnc(1), name: ' QA-COMPA\u00a5IA\u00a0DEL CAF\u0090 ' },
        { taxId: qaCompanyRnc(2), name: 'QA-MU?OZ' },
        { taxId: qaCompanyRnc(3), name: 'QA-TODO A $1 & MAS, S.R.L.' },
      ]),
    );
    expect(first).toMatchObject({ legalName: 'QA-COMPAÑIA DEL CAFÉ', sourceName: ' QA-COMPA\u00a5IA\u00a0DEL CAF\u0090 ', nameInDoubt: false });
    // Which letter the question mark was, a rule cannot know: it stays, marked for a person.
    expect(second).toMatchObject({ legalName: 'QA-MU?OZ', sourceName: null, nameInDoubt: true });
    expect(third.nameInDoubt).toBe(false);
  });

  it('lists a number whose check digit is wrong as what it is: registered, and an exception', async () => {
    const [row] = await read(qaRegistryFile([{ taxId: withWrongDigit(qaCedula(7)), name: 'QA-EXCEPCION' }]));
    expect(row.checkDigitValid).toBe(false);
  });

  it('keeps a day that never was as it was published, and no day in its place', async () => {
    const [row] = await read(qaRegistryFile([{ taxId: qaCompanyRnc(1), name: 'QA-FECHA', startedOn: '31/02/2019' }]));
    expect(row).toMatchObject({ startedOn: null, startedRaw: '31/02/2019' });
  });

  it('settles the encoding by the header, so a file saved again as UTF-8 reads the same', async () => {
    const taxpayers = [{ taxId: qaCompanyRnc(1), name: 'QA-PEÑA E HIJOS' }];
    const [latin, utf8] = [qaRegistryFile(taxpayers), qaRegistryFile(taxpayers, '2026-12-19', 'utf8')];
    await expect(describeRegistryFile(latin, registry)).resolves.toMatchObject({ file: { code: 'DGII_RNC' }, entryName: 'QA_Contribuyentes.csv', encoding: 'iso-8859-1', writtenOn: '2026-12-19' });
    await expect(describeRegistryFile(utf8, registry)).resolves.toMatchObject({ encoding: 'utf-8' });
    expect(await read(utf8)).toEqual(await read(latin));
  });

  it('hands the rows over in batches that say which line they start on', async () => {
    const batches: Array<[number, number]> = [];
    const reading = await readRegistryFile(qaRegistryFile(qaPopulation(25)), registry, 10, async ({ firstLine, rows }) => void batches.push([firstLine, rows.length]));
    expect(batches).toEqual([[2, 10], [12, 10], [22, 5]]);
    expect(reading).toEqual({ rowCount: 25, contentSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  const good = qaLine({ taxId: qaCompanyRnc(1), name: 'QA-UNO' });
  it.each([
    ['a header that is not the published one', zipOf({ name: 'a', bytes: Buffer.from('RNC,NOMBRE\n') }), { reason: 'unknown_header', line: 1 }],
    ['a file with no rows', fileOf(), { reason: 'empty_file' }],
    ['two files in the archive', zipOf({ name: 'a', bytes: Buffer.from(QA_HEADER) }, { name: 'b', bytes: Buffer.from('') }), { reason: 'several_files' }],
    ['something that is not a ZIP', Buffer.from(QA_HEADER), { reason: 'not_an_archive' }],
    // What a spreadsheet leaves behind: no quotes, and cédulas without their zeros.
    ['fields without quotes', fileOf(good, `${qaCompanyRnc(2)},QA-DOS,,,ACTIVO,NORMAL`), { reason: 'unquoted_field', line: 3, column: 1 }],
    ['a quote that never closes', fileOf(good, '"199000022","QA-DOS'), { reason: 'unclosed_quote', line: 3, column: 2 }],
    ['another separator', fileOf(good.replaceAll('","', '";"')), { reason: 'wrong_separator', line: 2, column: 1 }],
    ['a column missing', fileOf(good.replace(',"NORMAL"', '')), { reason: 'wrong_column_count', line: 2, column: 5 }],
    ['a number of another length', fileOf(good.replace(qaCompanyRnc(1), '1990')), { reason: 'invalid_number', line: 2, column: 1 }],
    ['a blank name', fileOf(good.replace('QA-UNO', ' ')), { reason: 'missing_name', line: 2, column: 2 }],
    ['a name wider than is kept', fileOf(good.replace('QA-UNO', 'QA-'.repeat(120))), { reason: 'value_too_long', line: 2, column: 2 }],
    ['a state nobody declared', fileOf(good.replace('ACTIVO', 'EN PROCESO')), { reason: 'unknown_status', line: 2, column: 5 }],
    ['a state named like a property of every object', fileOf(good.replace('ACTIVO', 'constructor')), { reason: 'unknown_status', line: 2, column: 5 }],
    ['a regime nobody declared', fileOf(good.replace('NORMAL', 'OTRO')), { reason: 'unknown_regime', line: 2, column: 6 }],
    ['a last line cut on the way', zipOf({ name: 'a', bytes: Buffer.from(`${QA_HEADER}\n${good}\n${good.slice(0, 20)}`, 'latin1') }), { reason: 'cut_off', line: 3 }],
    ['bytes that are not the encoding of its header', zipOf({ name: 'a', bytes: Buffer.concat([Buffer.from(`${QA_HEADER}\n`), Buffer.from(good.replace('UNO', 'PEÑA'), 'latin1'), Buffer.from('\n')]) }), { reason: 'invalid_encoding', line: 2 }],
  ])('refuses %s, and says where', async (_, archive, expected) => {
    await expect(refusal(archive)).resolves.toEqual(expected);
  });

  it('reads a quote written twice as one, and an empty field as empty', () => {
    expect(splitQuoted('"a ""b"" c","",""""', 1)).toEqual(['a "b" c', '', '"']);
  });
});

describe('the registry in the text between bars', () => {
  const textOf = (...lines: string[]) => zipOf({ name: 'TMP/DGII_RNC.TXT', bytes: Buffer.from(lines.join('\r\n'), 'latin1'), writtenOn: '2026-12-20' });
  const line = (taxId: string, name: string, over: { status?: string; regime?: string } = {}) =>
    `${taxId}|${name}|QA-COMERCIAL|QA-SERVICIOS| | | | |15/03/2019|${over.status ?? 'ACTIVO'}|${over.regime ?? 'NORMAL'}`;

  it('is told by its first row, and says what the other file says', async () => {
    const population = qaPopulation(30, 10);
    const archive = qaTextFile(population);
    expect(await describeRegistryFile(archive, registry)).toMatchObject({ file: { code: 'DGII_RNC_TXT' }, entryName: 'TMP/DGII_RNC.TXT', encoding: 'iso-8859-1', writtenOn: '2026-12-19' });
    expect(await read(archive)).toEqual(await read(qaRegistryFile(population)));
  });

  it('takes a run of spaces for the one space the other file has', async () => {
    const [row] = await read(textOf(line(qaCompanyRnc(1), 'QA-EMPRESA   DE  PRUEBA  '), line(qaCompanyRnc(2), 'QA-DOS')));
    expect(row).toMatchObject({ legalName: 'QA-EMPRESA DE PRUEBA', sourceName: null, nameInDoubt: false });
  });

  it('marks a name with a bar inside for a person instead of refusing eight hundred thousand rows for it', async () => {
    const rows = await read(textOf(line(qaCompanyRnc(1), 'QA-UNO'), line(qaCompanyRnc(2), 'QA-DOS|TRES')));
    expect(rows[1]).toMatchObject({ taxId: qaCompanyRnc(2), legalName: 'QA-DOS', sourceName: 'QA-DOS|TRES|QA-COMERCIAL|QA-SERVICIOS', nameInDoubt: true, activity: null, status: 'ACTIVE' });
  });

  it('refuses a row cut short, a state it does not know and a file that is neither', async () => {
    const good = line(qaCompanyRnc(1), 'QA-UNO');
    expect(await refusal(textOf(good, good.slice(0, -3)))).toEqual({ reason: 'unknown_regime', line: 2, column: 11 });
    expect(await refusal(textOf(good, line(qaCompanyRnc(2), 'QA-DOS', { status: 'EN DUDA' })))).toEqual({ reason: 'unknown_status', line: 2, column: 10 });
    expect(await refusal(textOf(good, `${qaCompanyRnc(2)}|QA-DOS|ACTIVO`))).toEqual({ reason: 'wrong_column_count', line: 2, column: 3 });
    expect(await refusal(textOf('RNC|NOMBRE', good))).toEqual({ reason: 'unknown_header', line: 1 });
  });
});
