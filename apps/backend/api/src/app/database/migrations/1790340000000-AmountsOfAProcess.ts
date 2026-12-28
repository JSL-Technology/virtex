import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The data of a process that is money says so, and in which currency (audit 2026-12-28, SD-06).
 *
 * A process kept «total» as a number like any other, and the approvals centre recognised the amount by
 * its name. Only what a business event brings is converted here: which of it is money is known, because
 * the event says it. What an author declared on their own is left as they wrote it: a number called
 * «total» may be days, and guessing it is the defect.
 */
const MONEY: ReadonlyArray<{ events: readonly string[]; amounts: readonly string[] }> = [
  { events: ['invoice.created', 'invoice.issued', 'invoice.voided'], amounts: ['total', 'balance'] },
  {
    events: [
      'invoice.credit-note-created',
      'invoice.debit-note-created',
      'quote.created',
      'quote.accepted',
      'quote.rejected',
      'customer-payment.received',
      'purchase-order.created',
      'vendor.bill.posted',
      'vendor.bill.voided',
    ],
    amounts: ['total'],
  },
  { events: ['approval.requested'], amounts: ['amount'] },
];
const CURRENCY = 'currencyCode';

/** A list of fields with each one rewritten by `rewritten`, in the same order. */
const eachField = (list: string, rewritten: string): string =>
  `(SELECT coalesce(jsonb_agg(${rewritten} ORDER BY position), '[]'::jsonb) FROM jsonb_array_elements(${list}) WITH ORDINALITY AS fields(field, position))`;

/** An amount and a currency as the previous version knew them: a number and a text. */
const AS_BEFORE = `CASE field->>'type'
    WHEN 'amount' THEN (field || '{"type": "number"}'::jsonb) - 'currencyVariable' - 'decisionAmount'
    WHEN 'currency' THEN field || '{"type": "string"}'::jsonb
    ELSE field
  END`;

export class AmountsOfAProcess1790340000000 implements MigrationInterface {
  name = 'AmountsOfAProcess1790340000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const converted = `CASE
        WHEN field->>'type' = 'number' AND field->>'name' = ANY($2::text[])
          THEN field || jsonb_build_object('type', 'amount', 'currencyVariable', '${CURRENCY}')
        WHEN field->>'type' = 'string' AND field->>'name' = '${CURRENCY}' THEN field || '{"type": "currency"}'::jsonb
        ELSE field
      END`;
    for (const { events, amounts } of MONEY) {
      await queryRunner.query(
        `UPDATE workflow_definitions
            SET graph = jsonb_set(graph, '{variables}', ${eachField(`graph->'variables'`, converted)})
          WHERE trigger->>'mode' = 'event' AND trigger->>'event' = ANY($1::text[]) AND jsonb_typeof(graph->'variables') = 'array'`,
        [events, amounts],
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE workflow_definitions SET graph = jsonb_set(graph, '{variables}', ${eachField(`graph->'variables'`, AS_BEFORE)})
        WHERE jsonb_typeof(graph->'variables') = 'array'`,
    );
    await queryRunner.query(
      `UPDATE workflow_definitions
          SET graph = jsonb_set(graph, '{nodes}', (
            SELECT jsonb_agg(
              CASE WHEN jsonb_typeof(node->'config'->'form') = 'array'
                THEN jsonb_set(node, '{config,form}', ${eachField(`node->'config'->'form'`, AS_BEFORE)})
                ELSE node
              END ORDER BY place)
            FROM jsonb_array_elements(graph->'nodes') WITH ORDINALITY AS nodes(node, place)))
        WHERE jsonb_path_exists(graph, '$.nodes[*].config.form[*]')`,
    );
    await queryRunner.query(
      `UPDATE workflow_tasks SET form = ${eachField('form', AS_BEFORE)} WHERE jsonb_typeof(form) = 'array'`,
    );
  }
}
