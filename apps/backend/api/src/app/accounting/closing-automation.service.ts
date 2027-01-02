import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { DepreciationPeriodOutcome, DepreciationPort } from '../fixed-assets/depreciation.port';
import { CurrencyRevaluationService } from './services/currency-revaluation.service';
import { InflationAdjustmentService } from './inflation-adjustment.service';
import { AccountingPeriod } from './entities/accounting-period.entity';
import { toIsoDate, type IsoDate } from '../common/dates';
import { isLocalizedError } from '../i18n/localized.exception';
import { UnprocessableEntityError } from '../i18n/localized.exception';

/** What a pre-closing task did, so the close can report it instead of only logging it. */
export interface PreClosingOutcome {
  task: 'depreciation' | 'currency-revaluation' | 'inflation-adjustment';
  ranAt: IsoDate;
  /** False when the task was already claimed for this period, or had nothing to do. */
  performed: boolean;
  messageKey?: string;
  /**
   * For the revaluation: open foreign-currency positions found, and how many were restated.
   * For depreciation: the assets charged and the total.
   */
  detail?: { positions: number; adjusted: number } | { assets: number; total: number };
}

/**
 * The things that must be in the books before a period's result can be computed: depreciation, the
 * foreign-currency revaluation and — where the company applies it — the restatement for inflation.
 *
 * ## Why this used to fail, always
 *
 * It passed `period.endDate` straight through to the depreciation run, which called
 * `getUTCFullYear()` on it. A PostgreSQL `date` column arrives in JavaScript as the string
 * `'2026-01-31'` — the entity's `Date` annotation is not enforced at run time — so every close
 * threw `date.getUTCFullYear is not a function`, this class re-threw it as "Fallo en la
 * depreciación de activos fijos", and the whole closing transaction rolled back. **No tenant could
 * close a period, and therefore none could close a fiscal year.** The integration suite replaces
 * this service with a stub, so nothing caught it.
 *
 * The date is normalised here, at the boundary, and the services it calls now accept and require
 * `IsoDate`. Both fixes are needed: the normalisation stops today's failure, the narrowed types
 * stop the next caller reintroducing it.
 *
 * ## Why a failure still aborts the close
 *
 * Deliberately. A close that skipped depreciation because it threw would move a result to retained
 * earnings that is missing a month of charge, and nothing downstream would ever find the
 * difference. If the tenant genuinely has no depreciation to post, the task reports that and the
 * close continues; if it cannot run, the close does not happen.
 */
@Injectable()
export class ClosingAutomationService {
  private readonly logger = new Logger(ClosingAutomationService.name);

  constructor(
    private readonly depreciationService: DepreciationPort,
    private readonly currencyRevaluationService: CurrencyRevaluationService,
    private readonly inflationAdjustment: InflationAdjustmentService,
  ) {}

  async runPreClosingTasks(
    period: AccountingPeriod,
    organizationId: string,
    manager: EntityManager,
    closedByUserId: string | null = null,
  ): Promise<PreClosingOutcome[]> {
    // The one line this class exists for. `period.endDate` is a string at run time whatever its
    // declared type says; everything below is given an `IsoDate` and nothing re-derives it.
    const periodEnd: IsoDate = toIsoDate(period.endDate);

    this.logger.log(
      `Tareas de pre-cierre para ${period.name} (${periodEnd}) en la organización ${organizationId}.`,
    );

    const outcomes: PreClosingOutcome[] = [];

    let depreciation: DepreciationPeriodOutcome;
    try {
      depreciation = await this.depreciationService.runForPeriod(
        organizationId,
        { startDate: toIsoDate(period.startDate), endDate: periodEnd },
        manager,
        closedByUserId,
      );
    } catch (error) {
      this.logger.error(
        `Depreciación fallida en el cierre de ${period.name}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      // A failure the reader can act on (a missing journal or account) travels as itself, so the
      // close says WHAT is missing. Anything else is reported as a failed pre-closing task, still
      // a 4xx with a sentence, never a bare 500 that the screen could only swallow (QA C-06).
      if (isLocalizedError(error)) throw error;
      throw new UnprocessableEntityError('accounting.period_close.depreciation_failed', {
        period: period.name,
      });
    }

    // An asset due a charge that could not be charged is expense missing from this period. The
    // close refuses — inside its transaction, so what the run did charge is rolled back with it —
    // and names every asset and why, instead of recording «performed» (AUDIT-004).
    if (depreciation.skipped.length > 0) {
      this.logger.warn(
        `Cierre de ${period.name} rechazado: ${depreciation.skipped.length} activos sin depreciar ` +
          `(${depreciation.skipped.map((s) => `${s.number}:${s.reason}`).join(', ')}).`,
      );
      throw new UnprocessableEntityError('accounting.period_close.depreciation_incomplete', {
        period: period.name,
        count: depreciation.skipped.length,
        assets: depreciation.skipped.map((s) => `${s.number} ${s.name}`).join(', '),
        missingAccounts: depreciation.skipped.filter((s) => s.reason === 'missing_accounts').length,
        missingRetainedEarnings: depreciation.skipped.filter((s) => s.reason === 'missing_retained_earnings').length,
      });
    }
    // «Performed» means something was charged; a period with nothing due says so (as FX does).
    outcomes.push({
      task: 'depreciation',
      ranAt: periodEnd,
      performed: depreciation.chargedAssets > 0,
      detail: { assets: depreciation.chargedAssets, total: depreciation.total },
    });

    try {
      const results = await this.currencyRevaluationService.run(periodEnd, organizationId, undefined, manager);
      const positions = results.reduce((sum, result) => sum + result.positions, 0);
      const adjusted = results.reduce((sum, result) => sum + result.adjusted, 0);
      // "Performed" means something was restated; a period with no foreign position says so
      // instead of claiming a revaluation that did not happen (FINB-01).
      outcomes.push({
        task: 'currency-revaluation',
        ranAt: periodEnd,
        performed: adjusted > 0,
        detail: { positions, adjusted },
        ...(positions === 0 ? { messageKey: 'accounting.revaluation.no_foreign_positions' } : {}),
      });
    } catch (error) {
      this.logger.error(
        `Revaluación de moneda fallida en el cierre de ${period.name}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      if (isLocalizedError(error)) throw error;
      throw new UnprocessableEntityError('accounting.period_close.revaluation_failed', {
        period: period.name,
      });
    }

    // The restatement for inflation, last: it restates the depreciation just charged and leaves the
    // foreign-currency balances just revalued alone — they are money (IAS 29.12). Only where the
    // company's policy calls for it at this close (FIN-AC-04). A missing index stops the close with
    // the month named, like a missing closing rate does: a year closed without its restatement
    // would transfer a result in mixed units to equity.
    try {
      const restatement = await this.inflationAdjustment.runForClose(organizationId, period, manager);
      if (restatement.due) {
        outcomes.push({ task: 'inflation-adjustment', ranAt: periodEnd, performed: restatement.performed });
      }
    } catch (error) {
      this.logger.error(
        `Reexpresión por inflación fallida en el cierre de ${period.name}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      if (isLocalizedError(error)) throw error;
      throw new UnprocessableEntityError('accounting.period_close.inflation_adjustment_failed', {
        period: period.name,
      });
    }

    this.logger.log(`Pre-cierre de ${period.name} completado.`);
    return outcomes;
  }
}
