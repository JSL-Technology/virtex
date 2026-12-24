import { MigrationInterface, QueryRunner } from 'typeorm';
import { giveFunctionTo } from './support/give-function-to';

/**
 * The facts authorities publish, by version (ADR-0035).
 *
 * ## What is here
 *
 *  - `published_data_versions`: every content somebody proposed for a dataset (`DO.HOLIDAYS`), where it
 *    was read, who proposed it, who decided, and when it was in force. A content is never edited:
 *    correcting one is proposing another.
 *  - `published_data_confirmations`: who checked, and until when, that facts with no end still hold. A
 *    tax rate that has not changed in ten years is still one somebody has to look at once a year.
 *  - `published_data_watch`: what the platform found the last time it looked at each official page.
 *
 * ## Who may write
 *
 * `virtex_app` reads the versions and nothing else. They are written by the functions below, which
 * run as `virtex_published_data`, a role nobody can log in as, and hold the rules whatever the
 * application does: one version in force per dataset, whoever proposes does not approve, a draft of
 * the machine is nobody's proposal until a person takes it, and a proposal made from a version that
 * is no longer in force has to be made again.
 *
 * The statutory tax rates and the payroll figures keep their own tables, because the queries that
 * read them join them. From here on those tables are written only by projecting an approved version:
 * the application's role loses its right to write the payroll ones.
 */
export class PublishedData1790240000000 implements MigrationInterface {
  name = 'PublishedData1790240000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "published_data_versions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "dataset" varchar(64) NOT NULL,
        "revision" integer NOT NULL,
        "status" varchar(12) NOT NULL,
        "origin" varchar(8) NOT NULL,
        "content" jsonb NOT NULL,
        "content_sha256" varchar(64) NOT NULL,
        "covers_until" date,
        "source_title" varchar(300) NOT NULL,
        "source_url" varchar(1000),
        "legal_basis" varchar(1000),
        "published_on" date,
        "evidence" jsonb,
        "note" varchar(1000),
        "based_on_id" uuid,
        "proposed_by" uuid,
        "proposed_at" timestamptz,
        "decided_by" uuid,
        "decided_at" timestamptz,
        "decision_reason" varchar(1000),
        "activated_at" timestamptz,
        "superseded_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_published_data_versions" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_published_data_versions_revision" UNIQUE ("dataset", "revision"),
        CONSTRAINT "FK_published_data_versions_based_on" FOREIGN KEY ("based_on_id") REFERENCES "published_data_versions"("id"),
        CONSTRAINT "CHK_published_data_versions_status" CHECK ("status" IN ('DRAFT', 'PROPOSED', 'ACTIVE', 'SUPERSEDED', 'REJECTED', 'WITHDRAWN')),
        CONSTRAINT "CHK_published_data_versions_origin" CHECK ("origin" IN ('PERSON', 'MACHINE')),
        CONSTRAINT "CHK_published_data_versions_content" CHECK (jsonb_typeof("content") = 'object'),
        CONSTRAINT "CHK_published_data_versions_proposer" CHECK (("proposed_by" IS NULL) = ("proposed_at" IS NULL) AND ("proposed_by" IS NOT NULL OR ("origin" = 'MACHINE' AND "status" IN ('DRAFT', 'WITHDRAWN')))),
        CONSTRAINT "CHK_published_data_versions_decision" CHECK (("decided_by" IS NULL) = ("decided_at" IS NULL)),
        CONSTRAINT "CHK_published_data_versions_second_person" CHECK ("status" NOT IN ('ACTIVE', 'SUPERSEDED', 'REJECTED') OR ("decided_by" IS NOT NULL AND "decided_by" <> "proposed_by")),
        CONSTRAINT "CHK_published_data_versions_in_force" CHECK ("status" NOT IN ('ACTIVE', 'SUPERSEDED') OR "activated_at" IS NOT NULL)
      )`);
    await q.query(`CREATE UNIQUE INDEX "UQ_published_data_versions_active" ON "published_data_versions" ("dataset") WHERE "status" = 'ACTIVE'`);
    // The same content is not proposed twice at once: two people working on one publication, or the
    // watch reading it again.
    await q.query(`
      CREATE UNIQUE INDEX "UQ_published_data_versions_open" ON "published_data_versions" ("dataset", "content_sha256")
        WHERE "status" IN ('DRAFT', 'PROPOSED')`);
    await q.query(`CREATE INDEX "IDX_published_data_versions_waiting" ON "published_data_versions" ("status", "created_at") WHERE "status" IN ('DRAFT', 'PROPOSED')`);

    await q.query(`
      CREATE TABLE "published_data_watch" (
        "dataset" varchar(64) NOT NULL,
        "source_code" varchar(40) NOT NULL,
        "url" varchar(1000) NOT NULL,
        "outcome" varchar(10) NOT NULL,
        "http_status" integer,
        "detail" varchar(300),
        "failures" integer NOT NULL DEFAULT 0,
        "content_sha256" varchar(64),
        "etag" varchar(200),
        "last_modified" varchar(100),
        "checked_at" timestamptz NOT NULL DEFAULT now(),
        "changed_at" timestamptz,
        "seen_by" uuid,
        "seen_at" timestamptz,
        CONSTRAINT "PK_published_data_watch" PRIMARY KEY ("dataset", "source_code"),
        CONSTRAINT "CHK_published_data_watch_outcome" CHECK ("outcome" IN ('UNCHANGED', 'CHANGED', 'AWAITED', 'REFUSED', 'FAILED')),
        CONSTRAINT "CHK_published_data_watch_failures" CHECK ("failures" >= 0)
      )`);

    await q.query(`
      CREATE TABLE "published_data_confirmations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "dataset" varchar(64) NOT NULL,
        "version_id" uuid,
        "until" date NOT NULL,
        "source_url" varchar(1000),
        "note" varchar(1000) NOT NULL,
        "confirmed_by" uuid NOT NULL,
        "confirmed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_published_data_confirmations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_published_data_confirmations_version" FOREIGN KEY ("version_id") REFERENCES "published_data_versions"("id")
      )`);
    await q.query(`CREATE INDEX "IDX_published_data_confirmations_dataset" ON "published_data_confirmations" ("dataset", "confirmed_at")`);

    // ── The only role that writes them ───────────────────────────────────────────────────────
    await q.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_published_data') THEN
          CREATE ROLE virtex_published_data NOLOGIN NOBYPASSRLS;
        END IF;
      END $$`);
    await q.query(`GRANT USAGE ON SCHEMA public TO virtex_published_data`);
    await q.query(`GRANT SELECT, INSERT, UPDATE ON "published_data_versions" TO virtex_published_data`);
    await q.query(`GRANT SELECT, INSERT ON "published_data_confirmations" TO virtex_published_data`);
    await q.query(`
      GRANT SELECT, INSERT, DELETE ON
        "statutory_tax_rates", "payroll_statutory_contributions", "payroll_statutory_references", "payroll_income_tax_brackets"
      TO virtex_published_data`);

    for (const [signature, definition] of FUNCTIONS) {
      await q.query(definition);
      await q.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
    }

    await q.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE ALL ON "published_data_versions", "published_data_confirmations", "published_data_watch" FROM virtex_app;
          GRANT SELECT ON "published_data_versions", "published_data_confirmations" TO virtex_app;
          GRANT SELECT, INSERT, UPDATE ON "published_data_watch" TO virtex_app;
          REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
            "statutory_tax_rates", "payroll_statutory_contributions", "payroll_statutory_references", "payroll_income_tax_brackets"
          FROM virtex_app;
          ${FUNCTIONS.map(([signature]) => `GRANT EXECUTE ON FUNCTION ${signature} TO virtex_app;`).join('\n          ')}
        END IF;
      END $$`);
    for (const [signature] of FUNCTIONS) await giveFunctionTo(q, signature, 'virtex_published_data');
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [signature] of [...FUNCTIONS].reverse()) await q.query(`DROP FUNCTION IF EXISTS ${signature}`);
    // The role stays: dropping one that may hold grants elsewhere fails, and without its functions it can do nothing.
    await q.query(`DROP TABLE IF EXISTS "published_data_watch"`);
    await q.query(`DROP TABLE IF EXISTS "published_data_confirmations"`);
    await q.query(`DROP TABLE IF EXISTS "published_data_versions"`);
    await q.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT INSERT, UPDATE, DELETE ON
            "payroll_statutory_contributions", "payroll_statutory_references", "payroll_income_tax_brackets"
          TO virtex_app;
        END IF;
      END $$`);
  }
}

const HEADER = `LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp`;

/** The rates of the version being projected, as rows. */
const APPROVED_RATES = `jsonb_to_recordset(v.content->'rates') AS r("taxCode" varchar(40), name varchar(80), rate numeric(7,4), "from" date, "to" date, "legalBasis" text, "publishedOn" date)`;

/**
 * Every write, by signature. What they refuse carries a code of its own (class `VP`), which the
 * application turns into a message: VP001 no such version, VP002 not in a state that allows it,
 * VP003 a second person is needed, VP004 made from a version no longer in force, VP005 a person is
 * needed, VP006 the version is not of the kind the projection writes, VP007 a confirmation reaches
 * too far or not past today.
 */
const FUNCTIONS: ReadonlyArray<readonly [string, string]> = [
  [
    `published_data_record(varchar, varchar, jsonb, varchar, date, jsonb, jsonb, varchar, uuid, uuid)`,
    `CREATE FUNCTION published_data_record(
       p_dataset varchar, p_origin varchar, p_content jsonb, p_sha256 varchar, p_covers_until date,
       p_source jsonb, p_evidence jsonb, p_note varchar, p_based_on uuid, p_actor uuid
     ) RETURNS uuid
     ${HEADER} AS $$
     DECLARE
       recorded uuid;
       in_force uuid;
     BEGIN
       PERFORM pg_advisory_xact_lock(7311, hashtext(p_dataset));
       IF p_origin = 'PERSON' AND p_actor IS NULL THEN
         RAISE EXCEPTION 'A person proposes.' USING ERRCODE = 'VP005';
       END IF;
       SELECT id INTO in_force FROM public.published_data_versions WHERE dataset = p_dataset AND status = 'ACTIVE';
       IF in_force IS DISTINCT FROM p_based_on THEN
         RAISE EXCEPTION 'Another version took force meanwhile.' USING ERRCODE = 'VP004';
       END IF;
       INSERT INTO public.published_data_versions
         (dataset, revision, status, origin, content, content_sha256, covers_until, source_title, source_url, legal_basis,
          published_on, evidence, note, based_on_id, proposed_by, proposed_at)
       SELECT p_dataset, coalesce(max(v.revision), 0) + 1, CASE WHEN p_actor IS NULL THEN 'DRAFT' ELSE 'PROPOSED' END, p_origin,
              p_content, p_sha256, p_covers_until, p_source->>'title', p_source->>'url', p_source->>'legalBasis',
              (p_source->>'publishedOn')::date, p_evidence, p_note, p_based_on, p_actor, CASE WHEN p_actor IS NULL THEN NULL ELSE now() END
         FROM public.published_data_versions v WHERE v.dataset = p_dataset
       RETURNING id INTO recorded;
       RETURN recorded;
     END $$`,
  ],
  [
    `published_data_adopt(uuid, uuid, varchar)`,
    `CREATE FUNCTION published_data_adopt(p_version uuid, p_actor uuid, p_note varchar) RETURNS void
     ${HEADER} AS $$
     DECLARE
       v public.published_data_versions%ROWTYPE;
       in_force uuid;
     BEGIN
       SELECT * INTO v FROM public.published_data_versions WHERE id = p_version FOR UPDATE;
       IF NOT FOUND THEN
         RAISE EXCEPTION 'No such version.' USING ERRCODE = 'VP001';
       ELSIF v.status <> 'DRAFT' THEN
         RAISE EXCEPTION 'Version % is not a draft.', p_version USING ERRCODE = 'VP002';
       ELSIF p_actor IS NULL THEN
         RAISE EXCEPTION 'A person proposes.' USING ERRCODE = 'VP005';
       END IF;
       SELECT id INTO in_force FROM public.published_data_versions WHERE dataset = v.dataset AND status = 'ACTIVE';
       IF in_force IS DISTINCT FROM v.based_on_id THEN
         RAISE EXCEPTION 'Another version took force meanwhile.' USING ERRCODE = 'VP004';
       END IF;
       UPDATE public.published_data_versions
          SET status = 'PROPOSED', proposed_by = p_actor, proposed_at = now(), note = coalesce(p_note, note)
        WHERE id = p_version;
     END $$`,
  ],
  [
    `published_data_withdraw(uuid, uuid, varchar)`,
    `CREATE FUNCTION published_data_withdraw(p_version uuid, p_actor uuid, p_reason varchar) RETURNS void
     ${HEADER} AS $$
     BEGIN
       IF p_actor IS NULL THEN
         RAISE EXCEPTION 'Someone withdraws a version.' USING ERRCODE = 'VP005';
       END IF;
       -- Whoever proposed takes back what is theirs; a draft of the machine is discarded by anyone.
       UPDATE public.published_data_versions
          SET status = 'WITHDRAWN', decided_by = p_actor, decided_at = now(), decision_reason = p_reason
        WHERE id = p_version AND (status = 'DRAFT' OR (status = 'PROPOSED' AND proposed_by = p_actor));
       IF NOT FOUND THEN
         RAISE EXCEPTION 'Version % cannot be withdrawn.', p_version USING ERRCODE = 'VP002';
       END IF;
     END $$`,
  ],
  [
    `published_data_reject(uuid, uuid, varchar)`,
    `CREATE FUNCTION published_data_reject(p_version uuid, p_actor uuid, p_reason varchar) RETURNS void
     ${HEADER} AS $$
     DECLARE
       v public.published_data_versions%ROWTYPE;
     BEGIN
       SELECT * INTO v FROM public.published_data_versions WHERE id = p_version FOR UPDATE;
       IF NOT FOUND THEN
         RAISE EXCEPTION 'No such version.' USING ERRCODE = 'VP001';
       ELSIF v.status <> 'PROPOSED' THEN
         RAISE EXCEPTION 'Version % is not waiting for a decision.', p_version USING ERRCODE = 'VP002';
       ELSIF p_actor IS NULL OR p_actor = v.proposed_by THEN
         RAISE EXCEPTION 'Whoever proposes does not decide.' USING ERRCODE = 'VP003';
       END IF;
       UPDATE public.published_data_versions
          SET status = 'REJECTED', decided_by = p_actor, decided_at = now(), decision_reason = p_reason
        WHERE id = p_version;
     END $$`,
  ],
  [
    `published_data_approve(uuid, uuid, varchar)`,
    `CREATE FUNCTION published_data_approve(p_version uuid, p_actor uuid, p_reason varchar) RETURNS void
     ${HEADER} AS $$
     DECLARE
       v public.published_data_versions%ROWTYPE;
       in_force uuid;
     BEGIN
       SELECT * INTO v FROM public.published_data_versions WHERE id = p_version;
       IF NOT FOUND THEN
         RAISE EXCEPTION 'No such version.' USING ERRCODE = 'VP001';
       END IF;
       -- One decision on a dataset at a time; read again once it is ours.
       PERFORM pg_advisory_xact_lock(7311, hashtext(v.dataset));
       SELECT * INTO v FROM public.published_data_versions WHERE id = p_version FOR UPDATE;
       SELECT id INTO in_force FROM public.published_data_versions WHERE dataset = v.dataset AND status = 'ACTIVE';
       IF v.status <> 'PROPOSED' THEN
         RAISE EXCEPTION 'Version % is not waiting for a decision.', p_version USING ERRCODE = 'VP002';
       ELSIF p_actor IS NULL OR p_actor = v.proposed_by THEN
         RAISE EXCEPTION 'Whoever proposes does not decide.' USING ERRCODE = 'VP003';
       ELSIF in_force IS DISTINCT FROM v.based_on_id THEN
         RAISE EXCEPTION 'Version % was made from one no longer in force.', p_version USING ERRCODE = 'VP004';
       END IF;
       UPDATE public.published_data_versions SET status = 'SUPERSEDED', superseded_at = now() WHERE id = in_force;
       UPDATE public.published_data_versions
          SET status = 'ACTIVE', decided_by = p_actor, decided_at = now(), decision_reason = p_reason, activated_at = now()
        WHERE id = p_version;
     END $$`,
  ],
  [
    `published_data_confirm(varchar, uuid, date, varchar, varchar, uuid)`,
    `CREATE FUNCTION published_data_confirm(p_dataset varchar, p_version uuid, p_until date, p_source_url varchar, p_note varchar, p_actor uuid) RETURNS uuid
     ${HEADER} AS $$
     DECLARE
       recorded uuid;
       in_force uuid;
     BEGIN
       PERFORM pg_advisory_xact_lock(7311, hashtext(p_dataset));
       IF p_actor IS NULL THEN
         RAISE EXCEPTION 'A person confirms.' USING ERRCODE = 'VP005';
       END IF;
       SELECT id INTO in_force FROM public.published_data_versions WHERE dataset = p_dataset AND status = 'ACTIVE';
       IF in_force IS DISTINCT FROM p_version THEN
         RAISE EXCEPTION 'Another version took force meanwhile.' USING ERRCODE = 'VP004';
       ELSIF p_until <= current_date OR p_until > current_date + 400 THEN
         RAISE EXCEPTION 'Nobody confirms facts until %.', p_until USING ERRCODE = 'VP007';
       END IF;
       INSERT INTO public.published_data_confirmations (dataset, version_id, until, source_url, note, confirmed_by)
       VALUES (p_dataset, p_version, p_until, p_source_url, p_note, p_actor)
       RETURNING id INTO recorded;
       RETURN recorded;
     END $$`,
  ],
  [
    `published_data_project_tax_rates(uuid)`,
    `CREATE FUNCTION published_data_project_tax_rates(p_version uuid) RETURNS void
     ${HEADER} AS $$
     DECLARE
       v public.published_data_versions%ROWTYPE;
       country varchar(2);
     BEGIN
       SELECT * INTO v FROM public.published_data_versions WHERE id = p_version AND status = 'ACTIVE' AND dataset ~ '^[A-Z]{2}[.]TAX_RATES$';
       IF NOT FOUND THEN
         RAISE EXCEPTION 'Version % is not the tax rates in force.', p_version USING ERRCODE = 'VP006';
       END IF;
       country := left(v.dataset, 2);
       DELETE FROM public.statutory_tax_rates s
        WHERE s.country_code = country
          AND NOT EXISTS (
            SELECT 1 FROM ${APPROVED_RATES}
             WHERE (r."taxCode", r.name, r.rate, r."from", r."to", r."legalBasis", r."publishedOn")
                   IS NOT DISTINCT FROM (s.tax_code, s.name, s.rate, s.effective_from, s.effective_to, s.legal_basis, s.published_on));
       INSERT INTO public.statutory_tax_rates (country_code, tax_code, name, rate, effective_from, effective_to, legal_basis, published_on)
       SELECT country, r."taxCode", r.name, r.rate, r."from", r."to", r."legalBasis", r."publishedOn" FROM ${APPROVED_RATES}
        WHERE NOT EXISTS (SELECT 1 FROM public.statutory_tax_rates s WHERE s.country_code = country AND s.tax_code = r."taxCode" AND s.effective_from = r."from");
     END $$`,
  ],
  [
    `published_data_project_payroll(uuid)`,
    `CREATE FUNCTION published_data_project_payroll(p_version uuid) RETURNS void
     ${HEADER} AS $$
     DECLARE
       v public.published_data_versions%ROWTYPE;
       country varchar(2);
     BEGIN
       SELECT * INTO v FROM public.published_data_versions WHERE id = p_version AND status = 'ACTIVE' AND dataset ~ '^[A-Z]{2}[.]PAYROLL$';
       IF NOT FOUND THEN
         RAISE EXCEPTION 'Version % is not the payroll figures in force.', p_version USING ERRCODE = 'VP006';
       END IF;
       country := left(v.dataset, 2);
       -- The figures of a country are one set: what a run calculated keeps its own copy of them.
       DELETE FROM public.payroll_statutory_contributions WHERE country_code = country;
       DELETE FROM public.payroll_statutory_references WHERE country_code = country;
       DELETE FROM public.payroll_income_tax_brackets WHERE country_code = country;
       INSERT INTO public.payroll_statutory_contributions
         (country_code, contribution_code, effective_from, effective_to, employee_rate, employer_rate, base, cap_min_wage_multiplier,
          floor_min_wage_multiplier, legal_basis, published_on)
       SELECT country, r.code, r."from", r."to", r."employeeRate", r."employerRate",
              r.base::public.payroll_statutory_contributions_base_enum, r."capMinWageMultiplier", r."floorMinWageMultiplier", r."legalBasis", r."publishedOn"
         FROM jsonb_to_recordset(v.content->'contributions') AS r(code varchar(32), "from" date, "to" date, "employeeRate" numeric(9,6),
              "employerRate" numeric(9,6), base text, "capMinWageMultiplier" numeric(9,4), "floorMinWageMultiplier" numeric(9,4), "legalBasis" text, "publishedOn" date);
       INSERT INTO public.payroll_statutory_references (country_code, key, effective_from, effective_to, value, currency_code, legal_basis, published_on)
       SELECT country, r.key::public.payroll_statutory_references_key_enum, r."from", r."to", r.value, r.currency, r."legalBasis", r."publishedOn"
         FROM jsonb_to_recordset(v.content->'references') AS r(key text, "from" date, "to" date, value numeric(14,2), currency varchar(3), "legalBasis" text, "publishedOn" date);
       INSERT INTO public.payroll_income_tax_brackets
         (country_code, effective_from, effective_to, lower_annual, upper_annual, rate, accumulated_tax, legal_basis, published_on)
       SELECT country, r."from", r."to", r."lowerAnnual", r."upperAnnual", r.rate, r."accumulatedTax", r."legalBasis", r."publishedOn"
         FROM jsonb_to_recordset(v.content->'brackets') AS r("from" date, "to" date, "lowerAnnual" numeric(14,2), "upperAnnual" numeric(14,2),
              rate numeric(9,6), "accumulatedTax" numeric(14,2), "legalBasis" text, "publishedOn" date);
     END $$`,
  ],
];
