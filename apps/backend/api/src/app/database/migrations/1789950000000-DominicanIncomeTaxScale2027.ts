import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The salaried ISR scale for fiscal year 2027 (audit 2026-12-10, C-07 / N-24).
 *
 * Ley 30-26 amends art. 296 of the Código Tributario: the exempt amount rises from RD$416,220 to
 * RD$480,000 and a 27 % bracket is added above RD$4,800,000. The DGII published the table in its
 * Aviso 10-26. Added as a new dated set: the parameters service takes the whole set with the newest
 * `effective_from` in force, so a period up to 31-dic-2026 keeps the 2017 scale and one from
 * 1-ene-2027 uses this one. The accumulated amounts follow from the brackets
 * (205,000 × 15 % = 30,750; + 225,000 × 20 % = 75,750; + 3,890,000 × 25 % = 1,048,250).
 *
 * Figures taken from secondary sources that cite Aviso 10-26; the official PDF of the law has a
 * defective OCR. TO VERIFY against the Gaceta Oficial and the DGII notice before the first 2027 run.
 */
const BASIS =
  'Código Tributario, art. 296, modificado por la Ley 30-26; escala 2027 publicada por la DGII (Aviso 10-26). Verificar con Gaceta Oficial y contador local.';

const SCALE_2027: Array<[number, number | null, number, number]> = [
  [0, 480000.0, 0, 0],
  [480000.0, 685000.0, 0.15, 0],
  [685000.0, 910000.0, 0.2, 30750.0],
  [910000.0, 4800000.0, 0.25, 75750.0],
  [4800000.0, null, 0.27, 1048250.0],
];

export class DominicanIncomeTaxScale20271789950000000 implements MigrationInterface {
  name = 'DominicanIncomeTaxScale20271789950000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [lower, upper, rate, accumulated] of SCALE_2027) {
      await q.query(
        `INSERT INTO "payroll_income_tax_brackets"
           ("country_code", "effective_from", "lower_annual", "upper_annual", "rate", "accumulated_tax", "legal_basis")
         SELECT 'DO', '2027-01-01', $1, $2, $3, $4, $5
          WHERE NOT EXISTS (SELECT 1 FROM "payroll_income_tax_brackets"
            WHERE "country_code" = 'DO' AND "effective_from" = '2027-01-01' AND "lower_annual" = $1)`,
        [lower, upper, rate, accumulated, BASIS],
      );
    }
    // The 2017 scale stops where this one starts, so the history reads as a sequence.
    await q.query(`
      UPDATE "payroll_income_tax_brackets" SET "effective_to" = '2026-12-31'
       WHERE "country_code" = 'DO' AND "effective_from" = '2017-01-01' AND "effective_to" IS NULL
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE "payroll_income_tax_brackets" SET "effective_to" = NULL
       WHERE "country_code" = 'DO' AND "effective_from" = '2017-01-01' AND "effective_to" = '2026-12-31'
    `);
    await q.query(`
      DELETE FROM "payroll_income_tax_brackets" WHERE "country_code" = 'DO' AND "effective_from" = '2027-01-01'
    `);
  }
}
