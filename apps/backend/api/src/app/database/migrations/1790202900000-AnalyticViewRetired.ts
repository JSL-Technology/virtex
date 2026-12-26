import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  dropPreviousVersionAnalyticView,
  previousVersionDimensionColumns,
  previousVersionKeepsAnalyticView,
} from './support/previous-version-analytic-view-1790140800000';

/**
 * The analytical cube is `analytical_ledger_facts` and nothing else (contraction of AnalyticalLedgerFacts1790140800000).
 *
 * That migration kept `analytical_report_data` — the name the previous version's reports query, its
 * dimensions as columns — as a plain view over the facts with the caller's row security. That
 * version was never published, and nothing in this one reads the view.
 *
 * Down puts the view back over the facts with a column for every dimension the installation has,
 * the columns a rebuild of the old view would have given it. A column whose dimension was deleted in
 * the meantime does not come back: the old rebuild would have dropped it too.
 */
export class AnalyticViewRetired1790202900000 implements MigrationInterface {
  name = 'AnalyticViewRetired1790202900000';

  public async up(q: QueryRunner): Promise<void> {
    await dropPreviousVersionAnalyticView(q);
  }

  public async down(q: QueryRunner): Promise<void> {
    await previousVersionKeepsAnalyticView(
      q,
      await previousVersionDimensionColumns(q),
    );
  }
}
