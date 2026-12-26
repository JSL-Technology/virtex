import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The 606's two catalogues, brought to the DGII's own (audit 2026-12-10, task 606/607/608/623).
 *
 * The product listed twelve «tipos de bienes y servicios comprados» of its own; the DGII's tool
 * («Formato de Envío 606», NG 07-2018 y 05-2019, versión 2025) and its instructivo (julio 2025) list
 * eleven, and from 04 on the same code meant something else: a purchase recorded as «06 Compras de
 * mercancías» was filed as «06 Otras deducciones admitidas», and «12 Gastos de seguros» is no code
 * at all. The «tipo de retención en ISR» had the same defect at 05 and 06.
 *
 * What was recorded is translated by its meaning, where the meaning has one official code:
 *
 * | before                              | after                                                   |
 * |-------------------------------------|---------------------------------------------------------|
 * | 04 Arrendamiento de activos fijos   | 03 Arrendamientos                                       |
 * | 06 Compras de mercancías            | 09 Compras y gastos que formarán parte del costo de venta |
 * | 08 Gastos financieros               | 07 Gastos financieros                                   |
 * | 09 Gastos extraordinarios           | 08 Gastos extraordinarios                               |
 * | 10 Costo de ventas                  | 09 Compras y gastos que formarán parte del costo de venta |
 * | 11 Adquisición de activos           | 10 Adquisiciones de activos                             |
 * | 12 Gastos de seguros                | 11 Gastos de seguros                                    |
 *
 * «05 Gastos de mejoras» and «07 Servicios conexos» have no single official equivalent (a repair of
 * a fixed asset, an improvement that is capitalised, a service that is part of the cost of sale…),
 * nor have «05 Bienes muebles no declarados» and «06 Otros» as ISR withholding types. Guessing would
 * file something the taxpayer never said: the code is removed, so the 606 refuses and names the
 * purchase to classify. The old code is kept beside it under `legacy*` keys, which no return reads,
 * so whoever reclassifies can see what had been chosen and `down()` can put it back.
 */
const CATEGORY_MAP: ReadonlyArray<[string, string]> = [
  ['04', '03'],
  ['06', '09'],
  ['08', '07'],
  ['09', '08'],
  ['10', '09'],
  ['11', '10'],
  ['12', '11'],
];
const CATEGORY_UNMAPPED = ['05', '07'];
const ISR_UNMAPPED = ['05', '06'];

export class Dgii606Catalogues1789970000000 implements MigrationInterface {
  name = 'Dgii606Catalogues1789970000000';

  public async up(q: QueryRunner): Promise<void> {
    const cases = CATEGORY_MAP.map(([from, to]) => `WHEN '${from}' THEN '${to}'`).join(' ');

    // Ambiguous first, so the translated codes below are not mistaken for old ones.
    await q.query(
      `UPDATE "vendor_bills"
          SET "fiscal_attributes" = ("fiscal_attributes" - 'purchaseCategory')
                || jsonb_build_object('legacyPurchaseCategory', "fiscal_attributes" ->> 'purchaseCategory')
        WHERE "fiscal_attributes" ->> 'purchaseCategory' = ANY($1)
          AND NOT ("fiscal_attributes" ? 'legacyPurchaseCategory')`,
      [CATEGORY_UNMAPPED],
    );
    await q.query(
      `UPDATE "vendor_bills"
          SET "fiscal_attributes" = "fiscal_attributes"
                || jsonb_build_object(
                     'purchaseCategory', CASE "fiscal_attributes" ->> 'purchaseCategory' ${cases} END,
                     'legacyPurchaseCategory', "fiscal_attributes" ->> 'purchaseCategory')
        WHERE "fiscal_attributes" ->> 'purchaseCategory' = ANY($1)
          AND NOT ("fiscal_attributes" ? 'legacyPurchaseCategory')`,
      [CATEGORY_MAP.map(([from]) => from)],
    );
    await q.query(
      `UPDATE "vendor_bills"
          SET "fiscal_attributes" = ("fiscal_attributes" - 'isrRetentionType')
                || jsonb_build_object('legacyIsrRetentionType', "fiscal_attributes" ->> 'isrRetentionType')
        WHERE "fiscal_attributes" ->> 'isrRetentionType' = ANY($1)
          AND NOT ("fiscal_attributes" ? 'legacyIsrRetentionType')`,
      [ISR_UNMAPPED],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // Every row this migration touched carries the code it had: put it back and drop the marker.
    await q.query(
      `UPDATE "vendor_bills"
          SET "fiscal_attributes" = ("fiscal_attributes" - 'legacyPurchaseCategory')
                || jsonb_build_object('purchaseCategory', "fiscal_attributes" ->> 'legacyPurchaseCategory')
        WHERE "fiscal_attributes" ? 'legacyPurchaseCategory'`,
    );
    await q.query(
      `UPDATE "vendor_bills"
          SET "fiscal_attributes" = ("fiscal_attributes" - 'legacyIsrRetentionType')
                || jsonb_build_object('isrRetentionType', "fiscal_attributes" ->> 'legacyIsrRetentionType')
        WHERE "fiscal_attributes" ? 'legacyIsrRetentionType'`,
    );
  }
}
