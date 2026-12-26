import type {
  MarketReturnFiling,
  MarketReturnResult,
  ReturnDataset,
  ReturnEmployeeEventRecord,
  ReturnPayslipRecord,
  ReturnPeriod,
  ReturnWorker,
} from '../../contracts';
import { isValidDominicanTaxId } from '../identity';
import { digitsOnly, round2 } from './formats';

/**
 * What the Tesorería de la Seguridad Social is told each month, in the files its SUIR accepts.
 *
 * Two files, both positional, both uploaded by the employer's authorised representative through
 * «Gestión de Archivos» of the SUIR:
 *
 * - **Autodeterminación** (`AM`, or `AR` for a retroactive one) — every worker, what they were paid
 *   in the period and what of it is subject to the SDSS, the ISR and INFOTEP, from the period's
 *   APPROVED payslips. Each upload replaces the previous one whole. From it the TSS recalculates
 *   its notificación de pago and the DGII the employer's ISR liquidation (IR-3).
 * - **Novedades** (`NV`) — who joined (`IN`), who left (`SA`) and whose data changed (`AD`, e.g. a
 *   salary) in the period, with the period's figures for them.
 *
 * Layout: «Instructivo para la Construcción de Archivos de Autodeterminación y Novedades» (TSS, DGII,
 * INFOTEP, v2.0 of 7 May 2010) as the TSS's own Excel templates generate it today (Autodeterminación
 * v5.5 and Novedades v5.3, October 2026). The templates' macros are the current rule where the two
 * differ: the «ingresos exentos» field is always zero and the exempt income travels in optional
 * trailing segments (`01` regalía pascual, `02` preaviso, cesantía, viáticos e indemnizaciones por
 * accidentes laborales, `03` retención por pensión alimenticia), the «tipo de ingreso» codes are
 * 0001 normal, 0006 pensionado antes de la Ley 87-01, 0009 entrada, 0010 salida and 0011 jornada
 * reducida, and the file is named `AM_<RNC>_<MMAAAA>.txt` / `NV_<RNC>_<MMAAAA>.txt`. Both documents,
 * the templates and their macros' source are archived in
 * `docs/fiscal/do-republica-dominicana/13-seguridad-social/`.
 *
 * What the product does not record, and so never declares: voluntary contributions, other
 * employers' remunerations and the sole withholding agent, the period's balance in favour,
 * severance (preaviso and cesantía are paid by the severance settlement, outside a payroll run),
 * alimony withholdings, pensioners before Ley 87-01, reduced working days, and leave novedades
 * (VC, LV, LM, LD). A worker identified only by passport needs a sex and a birth date the employee
 * record does not hold, so the file is refused for them rather than rejected by the TSS. *Verificar
 * con contabilidad/legal* before the first upload.
 */

/** INFOTEP, as the market's payroll engine codes it. */
const INFOTEP = 'INFOTEP';

/** Every record ends in CRLF, the last included: the templates write each one with VBA `Print #`. */
const CRLF = '\r\n';

/** The «tipo de ingreso» codes the 2026 templates offer. */
const INCOME_TYPE = { NORMAL: '0001', ENTRY: '0009', EXIT: '0010' } as const;

/** The optional segments the 2026 templates append for income exempt from ISR. */
const EXEMPT_YEAR_END_BONUS = '01';

const PROCESS_OPTION = {
  name: 'proceso',
  labelKey: 'returns.do.option.tss_proceso',
  kind: 'CHOICE' as const,
  values: ['AM', 'AR'],
};

const PAYROLL_KEY_OPTION = {
  name: 'claveNomina',
  labelKey: 'returns.do.option.tss_clave_nomina',
  kind: 'TEXT' as const,
};

export const suir: MarketReturnFiling = {
  code: 'suir',
  labelKey: 'returns.do.suir',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=us-ascii',
  extension: 'txt',
  tracked: true,
  // Every employee, their document and their salary: the right to read a sales return is not the
  // right to read this.
  permission: 'payroll:view',
  options: [PROCESS_OPTION, PAYROLL_KEY_OPTION],
  async build(dataset: ReturnDataset, options: Readonly<Record<string, string>>): Promise<MarketReturnResult> {
    const payrollKey = payrollKeyOf(options);
    if (payrollKey === null) return { refusal: { messageKey: 'returns.do.tss_payroll_key_invalid' } };
    const process = options['proceso'] === 'AR' ? 'AR' : 'AM';

    const payslips = await dataset.payslips();
    if (!payslips.length) {
      // Nothing was approved for the period: there is no figure to declare, and declaring a
      // calculation nobody paid is the one thing this filing must never do.
      return { refusal: { messageKey: 'returns.do.tss_requires_approved_run' } };
    }

    // One record per worker and period: a fortnightly payroll pays twice, the TSS is told once.
    const workers = byEmployee(payslips);
    const documents = documentsOf(workers);
    if ('refusal' in documents) return documents;

    const infotepBases = infotepBaseByWorker(payslips);
    const details = workers.map((worker, index) => {
      const document = documents.list[index];
      const contributory = round2(worker.contributoryBase);
      const isr = round2(worker.taxableEarnings ?? 0);
      const infotep = round2(infotepBases.get(keyOf(worker)) ?? contributory);
      return [
        'D',
        payrollKey,
        document.type,
        alphaRight(document.number, 25),
        alphaRight('', 50),
        alphaRight('', 40),
        alphaRight('', 40),
        alphaLeft('', 1),
        alphaLeft('', 8),
        amount(contributory),
        amount(0),
        // Salario ISR and Salario INFOTEP: «solo si es diferente del Salario_SS».
        amount(isr === contributory ? 0 : isr),
        amount(0),
        alphaLeft('', 11),
        amount(0),
        // Ingresos exentos: always zero; the exempt income is in the trailing segments.
        amount(0),
        amount(0),
        amount(infotep === contributory ? 0 : infotep),
        incomeType(worker, dataset.period),
        exemptSegments(worker),
      ].join('');
    });

    const amounts = workers.filter((worker) => worker.contributoryBase <= 0 && (worker.taxableEarnings ?? 0) <= 0 && (worker.yearEndBonus ?? 0) <= 0);
    if (amounts.length > 0) {
      // The TSS's own template refuses a worker whose every amount is zero.
      return { refusal: workersRefusal('returns.do.tss_worker_without_amounts', amounts) };
    }

    const file = [headerOf(process, dataset), ...details, summaryOf(details.length)].join(CRLF) + CRLF;
    return { file, records: details.length };
  },
  fileName: (period, context) =>
    `${context?.options['proceso'] === 'AR' ? 'AR' : 'AM'}_${digitsOnly(context?.filer.taxId)}_${tssPeriod(period)}.txt`,
};

export const novedades: MarketReturnFiling = {
  code: 'novedades',
  labelKey: 'returns.do.novedades',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=us-ascii',
  extension: 'txt',
  permission: 'payroll:view',
  // Declared when there is something to declare: a month with no movement owes no novedad, so a
  // calendar that showed eleven months «not filed» would be eleven months that were never due.
  tracked: false,
  options: [PAYROLL_KEY_OPTION],
  async build(dataset: ReturnDataset, options: Readonly<Record<string, string>>): Promise<MarketReturnResult> {
    const payrollKey = payrollKeyOf(options);
    if (payrollKey === null) return { refusal: { messageKey: 'returns.do.tss_payroll_key_invalid' } };

    const events = await dataset.employeeEvents();
    if (!events.length) return { refusal: { messageKey: 'returns.do.tss_no_novedades' } };

    // A novedad carries the period's figures for the worker, «la proporción devengada en el
    // período»: they come from the approved payslips, never from the contract's monthly salary.
    const paid = byEmployee(await dataset.payslips());
    const unpaid = events.filter((event) => !paid.some((worker) => sameWorker(worker, event)));
    if (unpaid.length > 0) return { refusal: workersRefusal('returns.do.tss_novedad_without_payslip', unpaid) };

    const documents = documentsOf(events);
    if ('refusal' in documents) return documents;
    const infotepBases = infotepBaseByWorker(await dataset.payslips());

    const details = events.map((event, index) => {
      const worker = paid.find((candidate) => sameWorker(candidate, event)) as ReturnPayslipRecord;
      const document = documents.list[index];
      const contributory = round2(worker.contributoryBase);
      const isr = round2(worker.taxableEarnings ?? 0);
      const infotep = round2(infotepBases.get(keyOf(worker)) ?? contributory);
      return [
        'D',
        payrollKey,
        NOVEDAD[event.kind],
        tssDate(event.effectiveDate),
        alphaLeft('', 8),
        document.type,
        alphaRight(document.number, 25),
        alphaRight('', 50),
        alphaRight('', 40),
        alphaRight('', 40),
        alphaLeft('', 1),
        alphaLeft('', 8),
        amount(contributory),
        amount(0),
        amount(isr === contributory ? 0 : isr),
        amount(0),
        alphaLeft('', 11),
        amount(0),
        amount(0),
        amount(0),
        amount(infotep === contributory ? 0 : infotep),
        NOVEDAD_INCOME_TYPE[event.kind],
        exemptSegments(worker),
      ].join('');
    });

    const file = [`ENV${employerId(dataset)}${tssPeriod(dataset.period)}`, ...details, summaryOf(details.length)].join(CRLF) + CRLF;
    return { file, records: details.length };
  },
  fileName: (period, context) => `NV_${digitsOnly(context?.filer.taxId)}_${tssPeriod(period)}.txt`,
};

/** `IN` an entry, `SA` a departure, `AD` a change of the worker's data (a salary): the TSS's codes. */
const NOVEDAD: Readonly<Record<ReturnEmployeeEventRecord['kind'], string>> = {
  HIRE: 'IN',
  TERMINATION: 'SA',
  SALARY_CHANGE: 'AD',
};

/** The «tipo de ingreso» the template sends with each kind of novedad. */
const NOVEDAD_INCOME_TYPE: Readonly<Record<ReturnEmployeeEventRecord['kind'], string>> = {
  HIRE: INCOME_TYPE.ENTRY,
  TERMINATION: INCOME_TYPE.EXIT,
  SALARY_CHANGE: INCOME_TYPE.NORMAL,
};

/**
 * The period's payslips, one per worker: base, contributions and income-tax figures summed over
 * every approved run of the period (a fortnightly payroll has two, December adds the regalía's).
 * Keyed by the employee, else by the social-security number, else by name; first appearance order.
 */
export function byEmployee(payslips: readonly ReturnPayslipRecord[]): ReturnPayslipRecord[] {
  const merged = new Map<string, ReturnPayslipRecord>();
  const add = (a: number | undefined, b: number | undefined) =>
    a === undefined || b === undefined ? (a ?? b) : round2(a + b);
  for (const slip of payslips) {
    const key = keyOf(slip);
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, { ...slip, contributions: slip.contributions.map((c) => ({ ...c })) });
      continue;
    }
    const contributions = seen.contributions.map((c) => ({ ...c }));
    for (const c of slip.contributions) {
      const same = contributions.find((x) => x.code === c.code);
      if (same) {
        same.employeeAmount = round2(same.employeeAmount + c.employeeAmount);
        same.employerAmount = round2(same.employerAmount + c.employerAmount);
        if (c.appliedBase !== undefined || same.appliedBase !== undefined) same.appliedBase = add(same.appliedBase, c.appliedBase);
      } else contributions.push({ ...c });
    }
    merged.set(key, {
      ...seen,
      contributoryBase: round2(seen.contributoryBase + slip.contributoryBase),
      contributions,
      grossEarnings: add(seen.grossEarnings, slip.grossEarnings),
      taxableBase: add(seen.taxableBase, slip.taxableBase),
      incomeTax: add(seen.incomeTax, slip.incomeTax),
      taxableEarnings: add(seen.taxableEarnings, slip.taxableEarnings),
      yearEndBonus: add(seen.yearEndBonus, slip.yearEndBonus),
    });
  }
  return [...merged.values()];
}

function keyOf(worker: ReturnWorker & { socialSecurityNumber: string | null; employeeName: string }): string {
  return worker.employeeId || (worker.socialSecurityNumber ?? '').trim() || `name:${worker.employeeName}`;
}

function sameWorker(worker: ReturnPayslipRecord, event: ReturnEmployeeEventRecord): boolean {
  return keyOf(worker) === keyOf(event);
}

/**
 * The INFOTEP base of each worker over the period's ordinary runs: the 1 % the employer pays on
 * the payroll, whose base may differ from the SDSS's. The regalía's run carries the worker's
 * INFOTEP levy on the bonus, which the TSS reads from the regalía's own segment.
 */
function infotepBaseByWorker(payslips: readonly ReturnPayslipRecord[]): Map<string, number> {
  const bases = new Map<string, number>();
  for (const slip of payslips) {
    if ((slip.yearEndBonus ?? 0) > 0) continue;
    const infotep = slip.contributions.filter((c) => c.code === INFOTEP && c.employerAmount > 0 && c.appliedBase !== undefined);
    if (!infotep.length) continue;
    const key = keyOf(slip);
    bases.set(key, round2((bases.get(key) ?? 0) + infotep.reduce((sum, c) => sum + (c.appliedBase ?? 0), 0)));
  }
  return bases;
}

type TssDocument = { type: 'C' | 'N' | 'P'; number: string };

/**
 * The document the TSS identifies each worker by: the cédula, else the NSS. A passport alone is
 * refused, because the TSS then requires names, sex and birth date the product does not record.
 */
function documentsOf(
  workers: readonly (ReturnWorker & { socialSecurityNumber: string | null; employeeName: string })[],
): { list: TssDocument[] } | { refusal: { messageKey: string; params: Record<string, string | number> } } {
  const list: TssDocument[] = [];
  const missing: typeof workers[number][] = [];
  const invalid: typeof workers[number][] = [];
  const passportOnly: typeof workers[number][] = [];
  for (const worker of workers) {
    const identity = worker.identity;
    const isCedula = identity?.documentType === 'CEDULA' && (!identity.documentCountry || identity.documentCountry === 'DO');
    const cedula = isCedula ? digitsOnly(identity?.number) : '';
    const nss = digitsOnly(worker.socialSecurityNumber);
    if (cedula && cedula.length === 11 && isValidDominicanTaxId(cedula)) list.push({ type: 'C', number: cedula });
    else if (nss) list.push({ type: 'N', number: nss });
    else if (cedula) invalid.push(worker);
    else if (identity?.documentType === 'PASSPORT') passportOnly.push(worker);
    else missing.push(worker);
  }
  if (missing.length) return { refusal: workersRefusal('returns.do.tss_employee_id_missing', missing) };
  if (invalid.length) return { refusal: workersRefusal('returns.do.tss_cedula_invalid', invalid) };
  if (passportOnly.length) return { refusal: workersRefusal('returns.do.tss_passport_data_missing', passportOnly) };
  return { list };
}

function workersRefusal(messageKey: string, workers: readonly { employeeName: string }[]) {
  const names = [...new Set(workers.map((worker) => worker.employeeName))];
  return { messageKey, params: { count: names.length, employees: names.slice(0, 10).join('; ') } };
}

/** Entry or exit in the period, else normal. A worker who joined and left in the month is an exit. */
function incomeType(worker: ReturnPayslipRecord, period: ReturnPeriod): string {
  const within = (date: string | null | undefined) => !!date && date >= period.from && date <= period.to;
  if (within(worker.terminatedOn)) return INCOME_TYPE.EXIT;
  if (within(worker.hiredOn)) return INCOME_TYPE.ENTRY;
  return INCOME_TYPE.NORMAL;
}

/** The trailing segments of the 2026 templates, only for an amount above zero. */
function exemptSegments(worker: ReturnPayslipRecord): string {
  const bonus = round2(worker.yearEndBonus ?? 0);
  return bonus > 0 ? `${EXEMPT_YEAR_END_BONUS}${amount(bonus)}` : '';
}

/** The «clave de nómina»: three digits, `001` unless the employer registered another payroll. */
function payrollKeyOf(options: Readonly<Record<string, string>>): string | null {
  const raw = (options['claveNomina'] ?? '').trim();
  if (!raw) return '001';
  return /^\d{1,3}$/.test(raw) ? raw.padStart(3, '0') : null;
}

function headerOf(process: 'AM' | 'AR', dataset: ReturnDataset): string {
  return `E${process}${employerId(dataset)}${tssPeriod(dataset.period)}`;
}

/** The employer's RNC or cédula in eleven positions, right-justified with spaces. */
function employerId(dataset: ReturnDataset): string {
  return alphaLeft(digitsOnly(dataset.filer.taxId), 11);
}

/** `S` and the record count, header and summary included, in six digits. */
function summaryOf(details: number): string {
  return `S${String(details + 2).padStart(6, '0')}`;
}

/** `MMAAAA`: the TSS writes the month first, unlike the DGII. */
function tssPeriod(period: ReturnPeriod): string {
  return `${String(period.month).padStart(2, '0')}${period.year}`;
}

/** `DDMMAAAA` from a `YYYY-MM-DD` date. */
function tssDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  return `${day}${month}${year}`;
}

/** An amount in sixteen positions: two decimals with a dot, zeros to the left. */
function amount(value: number): string {
  return round2(Math.max(0, value)).toFixed(2).padStart(16, '0');
}

/** Text left-justified, spaces to the right, cut to the width. */
function alphaRight(value: string, width: number): string {
  return value.slice(0, width).padEnd(width, ' ');
}

/** Text right-justified, spaces to the left, cut to the width. */
function alphaLeft(value: string, width: number): string {
  return value.slice(0, width).padStart(width, ' ');
}
