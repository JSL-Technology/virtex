import { createHash } from 'node:crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The company's answer to a supplier's document reaches the supplier, not only the authority
 * (QA-16).
 *
 * The answer is «la respuesta que el comprador deberá enviar al emisor … de la cual deberá expedir
 * una copia a la DGII» (DGII, *Formato Aprobación Comercial* v1.0, §1). Only the copy was ever
 * sent. The answer is now delivered through the outbox that already delivers the issued documents
 * to their buyers, with its lease, its growing retries and its give-up point:
 *
 *  - `fiscal_counterparty_deliveries.event_id`: the declaration being delivered. A delivery carries
 *    a filed document or a declaration, exactly one of the two, and each of them once.
 *  - `fiscal_document_events.received_document_id`: the received document an answer is about, which
 *    is where its date, its total and its issuer are read from, instead of being typed again.
 *  - `fiscal_document_events.declared_by`: who gave the answer, or closed the numbers.
 *  - The index of what the reconciler sends again covers the answers too: one that an outage kept
 *    from the authority stayed there until somebody asked again.
 *  - `received_fiscal_documents.issuer_name`: the issuer's name as its document states it, so the
 *    list names a supplier the company has not recorded yet instead of showing its identifier.
 *
 * And the answers the DGII had already given to these declarations are read again: see
 * {@link readAnswersAgain}.
 */
export class CommercialVerdictDelivery1790133000000 implements MigrationInterface {
  name = 'CommercialVerdictDelivery1790133000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "received_fiscal_documents" ADD COLUMN IF NOT EXISTS "issuer_name" varchar(255) NULL`);
    await q.query(`
      COMMENT ON COLUMN "received_fiscal_documents"."issuer_name" IS
        'The name of whoever issued the document, as the document states it.'
    `);
    // The five entities XML predefines, the ampersand last: «&amp;lt;» is the text «&lt;».
    await q.query(`
      UPDATE "received_fiscal_documents"
         SET "issuer_name" = left(NULLIF(btrim(
               replace(replace(replace(replace(replace(
                 substring("payload" from '<RazonSocialEmisor>([^<]*)</RazonSocialEmisor>'),
                 '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&apos;', ''''), '&amp;', '&')), ''), 255)
       WHERE "issuer_name" IS NULL AND "country_code" = 'DO' AND "kind" = 'FISCAL_DOCUMENT'
    `);

    await q.query(`ALTER TABLE "fiscal_document_events" ADD COLUMN IF NOT EXISTS "received_document_id" uuid NULL`);
    await q.query(`ALTER TABLE "fiscal_document_events" ADD COLUMN IF NOT EXISTS "declared_by" uuid NULL`);
    await q.query(`
      COMMENT ON COLUMN "fiscal_document_events"."received_document_id" IS
        'The received document a verdict answers; null for a void, and for a verdict from before it was given on a received document.'
    `);
    await q.query(`
      COMMENT ON COLUMN "fiscal_document_events"."declared_by" IS
        'Who gave the verdict or closed the numbers; null where it was never recorded.'
    `);
    await q.query(`
      UPDATE "fiscal_document_events" e
         SET "received_document_id" = r."id"
        FROM "received_fiscal_documents" r
       WHERE e."kind" = 'COUNTERPARTY_VERDICT' AND e."received_document_id" IS NULL
         AND r."organization_id" = e."organization_id" AND r."kind" = 'FISCAL_DOCUMENT' AND r."status" = 'RECEIVED'
         AND r."issuer_tax_id" = e."counterparty_tax_id" AND r."document_number" = e."document_number"
    `);
    await q.query(`
      ALTER TABLE "fiscal_document_events"
        ADD CONSTRAINT "FK_fiscal_document_events_received_document" FOREIGN KEY ("received_document_id")
        REFERENCES "received_fiscal_documents"("id") ON DELETE RESTRICT
    `);
    await q.query(`
      CREATE INDEX "IDX_fiscal_document_events_received_document" ON "fiscal_document_events" ("received_document_id")
       WHERE "received_document_id" IS NOT NULL
    `);
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_document_events_void_undeclared"`);
    await q.query(`
      CREATE INDEX "IDX_fiscal_document_events_undeclared" ON "fiscal_document_events" ("organization_id")
       WHERE "status" IN ('PENDING', 'CONTINGENCY') AND ("stretch_closed_at" IS NOT NULL OR "received_document_id" IS NOT NULL)
    `);

    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" ALTER COLUMN "submission_id" DROP NOT NULL`);
    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" ADD COLUMN IF NOT EXISTS "event_id" uuid NULL`);
    await q.query(`
      COMMENT ON COLUMN "fiscal_counterparty_deliveries"."event_id" IS
        'The declaration delivered (a verdict on the counterparty''s document); null when a filed document is.'
    `);
    await q.query(`
      ALTER TABLE "fiscal_counterparty_deliveries"
        ADD CONSTRAINT "FK_fiscal_counterparty_deliveries_event" FOREIGN KEY ("event_id")
        REFERENCES "fiscal_document_events"("id") ON DELETE RESTRICT
    `);
    await q.query(`
      ALTER TABLE "fiscal_counterparty_deliveries"
        ADD CONSTRAINT "CHK_fiscal_counterparty_deliveries_subject" CHECK (num_nonnulls("submission_id", "event_id") = 1)
    `);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_counterparty_deliveries_event" ON "fiscal_counterparty_deliveries" ("organization_id", "event_id")`,
    );
    // The guard that a row references rows of its own company only, on the two new keys.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    await this.readAnswersAgain(q);
  }

  /**
   * What the DGII had answered to these declarations was kept as it came and read as if it were a
   * document's reception, whose words neither service uses: every answer, a refusal included, was
   * recorded as sent. They are read again as *Descripción Técnica Servicios DGII* documents them
   * (pág. 33–34 and 36–37); one that says none of the published things stays as it was.
   *
   * Nothing is sent from here: an old verdict its supplier never received shows as pending on the
   * document, and a person decides whether it still makes sense to send it.
   */
  private async readAnswersAgain(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE "fiscal_document_events"
         SET "status" = (CASE "response"->>'codigo' WHEN '1' THEN 'ACCEPTED' ELSE 'REJECTED' END)::"fiscal_document_events_status_enum"
       WHERE "kind" = 'COUNTERPARTY_VERDICT' AND "country_code" = 'DO' AND "status" = 'SENT'
         AND "response"->>'codigo' IN ('1', '2')
    `);
    await q.query(`
      UPDATE "fiscal_document_events" e
         SET "status" = v."status"::"fiscal_document_events_status_enum"
        FROM (
          SELECT "id",
                 CASE
                   WHEN "response"::text ~* 'anuladas? correctamente' AND "response"::text ~* 'con excepci(o|ó)n' THEN 'ACCEPTED_WITH_OBSERVATIONS'
                   WHEN "response"::text ~* 'anuladas? correctamente' THEN 'ACCEPTED'
                   WHEN "response"::text ~* '(no fue posible anular|han sido utilizadas|no (es )?v(a|á)lid[oa]|es mayor al|no est(a|á) delegado|rechazad)' THEN 'REJECTED'
                   WHEN "response"::text ~* '(aceptad|\\manulad[oa]s?\\M)' THEN 'ACCEPTED'
                 END AS "status"
            FROM "fiscal_document_events"
           WHERE "kind" = 'NUMBER_RANGE_VOID' AND "country_code" = 'DO' AND "status" = 'SENT' AND "response" IS NOT NULL
        ) v
       WHERE v."id" = e."id" AND v."status" IS NOT NULL
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The deliveries of verdicts have no place in the previous shape, and they are the evidence of
    // what the supplier received and when. Once any exists, the way back is the previous image over
    // this schema (`docs/operacion/releases-y-reversion.md`), never this.
    const [kept] = await q.query(`SELECT count(*)::int AS n FROM "fiscal_counterparty_deliveries" WHERE "event_id" IS NOT NULL`);
    if (Number(kept?.n ?? 0) > 0) {
      throw new Error(
        `CommercialVerdictDelivery: ${kept.n} delivery record(s) of a verdict exist; reverting would destroy the evidence ` +
          'of what the supplier received. Not reverted.',
      );
    }
    await q.query(`DROP TRIGGER IF EXISTS "${guardOf('FK_fiscal_counterparty_deliveries_event')}" ON "fiscal_counterparty_deliveries"`);
    await q.query(`DROP TRIGGER IF EXISTS "${guardOf('FK_fiscal_document_events_received_document')}" ON "fiscal_document_events"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_fiscal_counterparty_deliveries_event"`);
    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" DROP CONSTRAINT IF EXISTS "CHK_fiscal_counterparty_deliveries_subject"`);
    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" DROP CONSTRAINT IF EXISTS "FK_fiscal_counterparty_deliveries_event"`);
    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" DROP COLUMN IF EXISTS "event_id"`);
    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" ALTER COLUMN "submission_id" SET NOT NULL`);

    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_document_events_undeclared"`);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_fiscal_document_events_void_undeclared" ON "fiscal_document_events" ("organization_id")
       WHERE "kind" = 'NUMBER_RANGE_VOID' AND "stretch_closed_at" IS NOT NULL AND "status" IN ('PENDING', 'CONTINGENCY')
    `);
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_document_events_received_document"`);
    await q.query(`ALTER TABLE "fiscal_document_events" DROP CONSTRAINT IF EXISTS "FK_fiscal_document_events_received_document"`);
    await q.query(`ALTER TABLE "fiscal_document_events" DROP COLUMN IF EXISTS "declared_by"`);
    await q.query(`ALTER TABLE "fiscal_document_events" DROP COLUMN IF EXISTS "received_document_id"`);
    await q.query(`ALTER TABLE "received_fiscal_documents" DROP COLUMN IF EXISTS "issuer_name"`);
  }
}

/** The guard trigger's name, as `virtex_install_same_tenant_guards()` derives it. */
function guardOf(constraint: string): string {
  return `tg_same_tenant_${createHash('md5').update(constraint).digest('hex').slice(0, 24)}`;
}
