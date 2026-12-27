import { zipOf } from '../../common/archives/testing/zip-of';

/**
 * A made-up registry with the shape of the published one, for tests, verifiers and load.
 *
 * The published file names 296,340 people and never enters the repository nor a test. Here every
 * name starts with `QA-` and every number is in a range the authority has not issued: `199` and
 * `499` for companies, `599` for people with an RNC, `999` for cédulas. A gate holds every test of
 * the repository to those ranges (`verify:test-identities`).
 */
export interface QaTaxpayer {
  readonly taxId: string;
  readonly name: string;
  readonly activity?: string;
  readonly startedOn?: string;
  readonly status?: string;
  readonly regime?: string;
}

export const QA_HEADER = 'RNC,RAZÓN SOCIAL,ACTIVIDAD ECONÓMICA,FECHA DE INICIO OPERACIONES,ESTADO,RÉGIMEN DE PAGO';

/** The `n`-th company RNC of the test ranges, check digit included: two hundred thousand of them. */
export function qaCompanyRnc(n: number): string {
  return withRncDigit(`${n % 200_000 < 100_000 ? '199' : '499'}${String(n % 100_000).padStart(5, '0')}`);
}

/** The `n`-th cédula of the test range, check digit included. */
export function qaCedula(n: number): string {
  const digits = `999${String(n % 10_000_000).padStart(7, '0')}`;
  let sum = 0;
  for (let index = 0; index < 10; index++) {
    const doubled = Number(digits[index]) * (index % 2 === 1 ? 2 : 1);
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return digits + String((10 - (sum % 10)) % 10);
}

/** The same number with a check digit that is not its own: what the authority issued forty-five times. */
export function withWrongDigit(taxId: string): string {
  return taxId.slice(0, -1) + String((Number(taxId.at(-1)) + 1) % 10);
}

function withRncDigit(digits: string): string {
  const remainder = [7, 9, 8, 6, 5, 4, 3, 2].reduce((sum, weight, index) => sum + weight * Number(digits[index]), 0) % 11;
  return digits + (remainder === 0 ? '2' : remainder === 1 ? '1' : String(11 - remainder));
}

/** One line per taxpayer, quoted as the authority quotes them. */
export function qaLine(taxpayer: QaTaxpayer): string {
  const { taxId, name, activity = 'QA-SERVICIOS DE PRUEBA', startedOn = '15/03/2019', status = 'ACTIVO', regime = 'NORMAL' } = taxpayer;
  return [taxId, name, activity, startedOn, status, regime].map((field) => `"${field.replace(/"/g, '""')}"`).join(',');
}

export function qaRegistryText(taxpayers: readonly QaTaxpayer[]): string {
  return [QA_HEADER, ...taxpayers.map(qaLine), ''].join('\n');
}

/** The registry as the authority publishes it: ISO-8859-1 inside a ZIP. */
export function qaRegistryFile(taxpayers: readonly QaTaxpayer[], writtenOn = '2026-12-19', encoding: 'latin1' | 'utf8' = 'latin1'): Buffer {
  return zipOf({ name: 'QA_Contribuyentes.csv', bytes: Buffer.from(qaRegistryText(taxpayers), encoding), writtenOn });
}

/** The same registry in the authority's other file: eleven fields between bars, no header, the activity cut at thirty letters. */
export function qaTextFile(taxpayers: readonly QaTaxpayer[], writtenOn = '2026-12-19'): Buffer {
  const lines = taxpayers.map(({ taxId, name, activity = 'QA-SERVICIOS DE PRUEBA', startedOn = '15/03/2019', status = 'ACTIVO', regime = 'NORMAL' }) =>
    [taxId, name, `QA-COMERCIAL ${taxId}`, activity.slice(0, 30), ' ', ' ', ' ', ' ', startedOn, status, regime].join('|'),
  );
  return zipOf({ name: 'TMP/DGII_RNC.TXT', bytes: Buffer.from(`${lines.join('\r\n')}\r\n`, 'latin1'), writtenOn });
}

/** `companies` and `people`, the same ones every time: every seventh is suspended and every twentieth in the simplified regime. */
export function qaPopulation(companies: number, people = 0): QaTaxpayer[] {
  const status = (n: number) => (n % 7 === 0 ? 'SUSPENDIDO' : n % 11 === 0 ? 'DADO DE BAJA' : 'ACTIVO');
  return [
    ...Array.from({ length: companies }, (_, n) => ({
      taxId: qaCompanyRnc(n),
      name: `QA-EMPRESA DE PRUEBA ${n} SRL`,
      activity: `QA-ACTIVIDAD ${n % 40}`,
      status: status(n),
      regime: n % 20 === 0 ? 'RST' : 'NORMAL',
    })),
    ...Array.from({ length: people }, (_, n) => ({
      taxId: qaCedula(n),
      name: `QA-PERSONA ${n}`,
      activity: `QA-ACTIVIDAD ${n % 40}`,
      status: status(n),
    })),
  ];
}
