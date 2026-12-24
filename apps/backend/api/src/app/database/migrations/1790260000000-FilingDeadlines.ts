import { MigrationInterface, QueryRunner } from 'typeorm';

/** Each table of a company's filing calendar, with its own columns. */
const TABLES: ReadonlyArray<readonly [name: string, columns: string, key: string]> = [
  [
    'filing_obligation_choices',
    `"obligation" varchar(40) NOT NULL, "applies" boolean NOT NULL, "decided_by" uuid NOT NULL, "decided_at" timestamptz NOT NULL`,
    `"obligation"`,
  ],
  [
    'filing_marks',
    `"obligation" varchar(40) NOT NULL, "period" varchar(10) NOT NULL, "filed_on" date NOT NULL, "reference" varchar(80), "marked_by" uuid NOT NULL, "marked_at" timestamptz NOT NULL`,
    `"obligation", "period"`,
  ],
  [
    'filing_deadline_notices',
    `"obligation" varchar(40) NOT NULL, "period" varchar(10) NOT NULL, "days_before" smallint NOT NULL, "due_on" date NOT NULL, "sent_at" timestamptz NOT NULL`,
    `"obligation", "period", "days_before", "due_on"`,
  ],
  [
    'filing_calendar_settings',
    `"reminder_days" integer[] NOT NULL, "updated_by" uuid NOT NULL, "updated_at" timestamptz NOT NULL,
     CONSTRAINT "CHK_filing_calendar_settings_reminder_days" CHECK (cardinality("reminder_days") <= 6 AND 0 <= ALL ("reminder_days") AND 45 >= ALL ("reminder_days"))`,
    ``,
  ],
];

/**
 * When each return of a company is due (ADR-0035). The dates are the platform's and are counted
 * when asked; what is the company's is which returns it files, which it filed, how it wants to be
 * reminded and which reminders it already had.
 */
export class FilingDeadlines1790260000000 implements MigrationInterface {
  name = 'FilingDeadlines1790260000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [table, columns, key] of TABLES) {
      await q.query(`
        CREATE TABLE "${table}" (
          "organization_id" uuid NOT NULL,
          ${columns},
          CONSTRAINT "PK_${table}" PRIMARY KEY ("organization_id"${key && `, ${key}`}),
          CONSTRAINT "FK_${table}_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE
        )
      `);
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
          WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
      `);
      await q.query(`CREATE POLICY schema_owner ON "${table}" TO CURRENT_USER USING (true) WITH CHECK (true)`);
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO virtex_app;
          END IF;
        END $$
      `);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [table] of [...TABLES].reverse()) await q.query(`DROP TABLE "${table}"`);
  }
}
