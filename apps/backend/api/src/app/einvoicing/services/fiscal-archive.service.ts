import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { composeKey, type LanguageCode } from '@virtex/shared/types';
import { DataSource } from 'typeorm';
import { csvLine } from '../../common/files/csv';
import { type ZipEntry, zipStream } from '../../common/files/zip-stream';
import { I18nService } from '../../i18n/i18n.service';
import { NotFoundError } from '../../i18n/localized.exception';
import { currentLanguage } from '../../i18n/request-locale';
import { organizationTimeZone } from '../../shared/fiscal-clock';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { fiscalNumberText, typeOfFiscalNumber } from '../../markets';

/** What a document of the archive is to the company. */
export type ArchiveSource = 'ISSUED' | 'RECEIVED' | 'DECLARED';

/** How many electronic documents a month has, of each kind. */
export interface ArchiveMonth {
  /** `YYYY-MM`. */
  month: string;
  issued: number;
  received: number;
  declared: number;
}

export interface FiscalArchiveOverview {
  /** For how many years the company's market has it keep these documents. */
  retentionYears: number;
  /** The rule that says so, as the market's authority cites it; null where the product states none. */
  legalBasis: string | null;
  /** The months with something to keep, newest first. */
  months: ArchiveMonth[];
}

interface Company {
  legalName: string;
  taxId: string | null;
  timeZone: string;
}

/** A line of the index: everything as text, already in the reader's language. */
interface IndexRow {
  source: ArchiveSource;
  type: string;
  number: string;
  day: string;
  counterpartyTaxId: string;
  counterpartyName: string;
  currency: string;
  total: string;
  status: string;
  trackingId: string;
  sentAt: string;
  answeredAt: string;
  file: string;
  digest: string;
}

/** Documents read at a time: the archive holds no more than these in memory. */
const BATCH = 50;

const INDEX_COLUMNS = [
  'source', 'type', 'number', 'day', 'counterparty_tax_id', 'counterparty_name', 'currency', 'total', 'status', 'tracking_id', 'sent_at', 'answered_at', 'file', 'digest',
] as const;

/**
 * The company's electronic fiscal archive: every document it issued, received or declared, with its
 * signature and what the authority and the counterparties answered, in one ZIP (audit 2026-12-18,
 * R-06).
 *
 * The law has the taxpayer keep these for years and show them when asked, and the product is where
 * they live: a company that leaves, is audited, or simply wants its own copy has to be able to take
 * them whole. Each document could be downloaded, one at a time, by whoever knew which.
 *
 * What it holds is what was exchanged, byte for byte — the signed XML as it was sent, the
 * acknowledgement as it was signed — never a document rebuilt from the database, whose signature
 * would prove nothing. Beside each goes its record: status, tracking number, every transmission and
 * change of status. An index lists them all, and `SHA256SUMS.txt` proves the copy is whole.
 *
 * It is written as it is downloaded (`zipStream`), a few documents at a time and each batch on a
 * connection of its own, so a year of a busy company costs neither memory nor a held connection.
 */
@Injectable()
export class FiscalArchiveService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly i18n: I18nService,
  ) {}

  async overview(organizationId: string): Promise<FiscalArchiveOverview> {
    const { timeZone } = await this.company(organizationId);
    const [policy]: Array<{ years: number; legal_basis: string | null }> = await this.dataSource.query(
      `SELECT "virtex_fiscal_retention_years"($1) AS years,
              (SELECT p."legal_basis" FROM "fiscal_retention_policies" p JOIN "organizations" o ON upper(o."country") = p."country_code" WHERE o."id" = $1) AS legal_basis`,
      [organizationId],
    );
    const months: Array<{ month: string; issued: number; received: number; declared: number }> = await this.dataSource.query(
      `SELECT to_char(day, 'YYYY-MM') AS month,
              count(*) FILTER (WHERE source = 'ISSUED')::int AS issued,
              count(*) FILTER (WHERE source = 'RECEIVED')::int AS received,
              count(*) FILTER (WHERE source = 'DECLARED')::int AS declared
         FROM (${ARCHIVED}) archived GROUP BY 1 ORDER BY 1 DESC`,
      [organizationId, timeZone],
    );
    return { retentionYears: policy.years, legalBasis: policy.legal_basis, months };
  }

  /**
   * The archive of a month (`YYYY-MM`) or a year (`YYYY`).
   *
   * Which documents it holds is decided here, before the first byte: one issued while it downloads
   * belongs to the next copy, and an empty period is an ordinary answer rather than an empty ZIP.
   */
  async download(organizationId: string, period: string): Promise<{ fileName: string; stream: Readable }> {
    const company = await this.company(organizationId);
    const documents: ArchivedDocument[] = await this.dataSource.query(
      `SELECT id, source, day::text AS day FROM (${ARCHIVED}) archived
        WHERE to_char(day, 'YYYY-MM') LIKE $3 ORDER BY source, day, number, id`,
      [organizationId, company.timeZone, `${period}%`],
    );
    if (documents.length === 0) throw new NotFoundError('einvoicing.archive_empty_period', { period });
    const language = currentLanguage();
    const name = this.i18n.translate('fiscal_archive.file_name', language, { taxId: company.taxId ?? company.legalName, period });
    return { fileName: `${name}.zip`, stream: zipStream(this.entries(organizationId, company, period, documents, language)) };
  }

  private async *entries(
    organizationId: string,
    company: Company,
    period: string,
    documents: readonly ArchivedDocument[],
    language: LanguageCode,
  ): AsyncGenerator<ZipEntry> {
    const word = (key: string, params?: Record<string, unknown>) => this.i18n.translate(key, language, params);
    const names = new UniquePaths();
    const digests: string[] = [];
    const index: IndexRow[] = [];
    const sealed = (entry: ZipEntry): ZipEntry => {
      digests.push(`${sha256(entry.content)}  ${entry.path}`);
      return entry;
    };

    for (const source of ['ISSUED', 'RECEIVED', 'DECLARED'] as const) {
      const ofSource = documents.filter((document) => document.source === source);
      for (let from = 0; from < ofSource.length; from += BATCH) {
        const batch = ofSource.slice(from, from + BATCH);
        const read = await runAsTenantJob(this.dataSource, organizationId, () => this.read(source, organizationId, batch.map(({ id }) => id)));
        for (const { id, day } of batch) {
          const document = read.get(id);
          if (!document) continue;
          const base = names.claim(`${word(composeKey('fiscal_archive.folder', source))}/${day.slice(0, 7)}/${document.name}`);
          const main = document.xml ? `${base}.xml` : '';
          if (document.xml) yield sealed({ path: main, content: document.xml, modifiedAt: document.sealedAt });
          for (const { suffix, xml } of document.related)
            yield sealed({ path: `${base}.${word(composeKey('fiscal_archive.suffix', suffix.kind))}${suffix.ordinal ? `-${suffix.ordinal}` : ''}.xml`, content: xml });
          yield sealed({ path: `${base}.${word('fiscal_archive.suffix.record')}.json`, content: `${JSON.stringify(document.record, null, 2)}\n` });
          index.push({
            source,
            type: document.type ?? '',
            number: document.number ?? '',
            day,
            counterpartyTaxId: document.counterpartyTaxId ?? '',
            counterpartyName: document.counterpartyName ?? '',
            currency: document.currency ?? '',
            total: document.total ?? '',
            status: document.status ? word(composeKey('fiscal_archive.status', document.status)) : '',
            trackingId: document.trackingId ?? '',
            sentAt: instant(document.sentAt),
            answeredAt: instant(document.answeredAt),
            file: main,
            digest: document.xml ? sha256(document.xml) : '',
          });
        }
      }
    }

    const delimiter = language === 'en' ? ',' : ';';
    const lines = [
      csvLine(INDEX_COLUMNS.map((column) => word(composeKey('fiscal_archive.column', column))), delimiter),
      ...index.map((row) =>
        csvLine(
          [
            word(composeKey('fiscal_archive.source', row.source)), row.type, row.number, row.day, row.counterpartyTaxId, row.counterpartyName,
            row.currency, row.total, row.status, row.trackingId, row.sentAt, row.answeredAt, row.file, row.digest,
          ],
          delimiter,
        ),
      ),
    ];
    // BOM so a spreadsheet reads the accents; CRLF per RFC 4180.
    yield sealed({ path: `${word('fiscal_archive.index_file')}.csv`, content: `\uFEFF${lines.join('\r\n')}\r\n` });
    yield sealed({
      path: `${word('fiscal_archive.readme_file')}.txt`,
      content: `${word('fiscal_archive.readme', { company: company.legalName, taxId: company.taxId ?? '—', period, count: index.length, index: `${word('fiscal_archive.index_file')}.csv` })}\n`,
    });
    yield { path: 'SHA256SUMS.txt', content: `${digests.join('\n')}\n` };
  }

  private async company(organizationId: string): Promise<Company> {
    const [row]: Array<{ legal_name: string; tax_id: string | null; country: string | null; timezone: string | null }> = await this.dataSource.query(
      `SELECT "legal_name", "tax_id", "country", "timezone" FROM "organizations" WHERE "id" = $1`,
      [organizationId],
    );
    return { legalName: row.legal_name, taxId: row.tax_id, timeZone: organizationTimeZone(row) };
  }

  private async read(source: ArchiveSource, organizationId: string, ids: readonly string[]): Promise<Map<string, ArchivedContent>> {
    const rows: ContentRow[] = await this.dataSource.query(CONTENT[source], [organizationId, ids]);
    return new Map(rows.map((row) => [row.id, contentOf(source, row)]));
  }
}

interface ArchivedDocument {
  id: string;
  source: ArchiveSource;
  day: string;
}

/** One document, as its queries return it: the same columns for the three kinds. */
interface ContentRow {
  id: string;
  country_code: string;
  type: string | null;
  number: string | null;
  sequence_from: string | null;
  sequence_to: string | null;
  counterparty_tax_id: string | null;
  counterparty_name: string | null;
  currency: string | null;
  total: string | null;
  status: string | null;
  tracking_id: string | null;
  sent_at: Date | null;
  answered_at: Date | null;
  sealed_at: Date | null;
  xml: string | null;
  related: Array<{ kind: 'receipt' | 'rejected'; xml: string }> | null;
  record: Record<string, unknown>;
}

interface ArchivedContent {
  /** Its file name, without extension. */
  name: string;
  type: string | null;
  number: string | null;
  counterpartyTaxId: string | null;
  counterpartyName: string | null;
  currency: string | null;
  total: string | null;
  status: string | null;
  trackingId: string | null;
  sentAt: Date | null;
  answeredAt: Date | null;
  sealedAt: Date | null;
  xml: string | null;
  related: Array<{ suffix: { kind: 'receipt' | 'rejected'; ordinal: number }; xml: string }>;
  record: Record<string, unknown>;
}

function contentOf(source: ArchiveSource, row: ContentRow): ArchivedContent {
  const written = (sequence: string) => fiscalNumberText(row.country_code, { sequence: Number(sequence), series: '', documentType: row.type ?? '' });
  const number = row.sequence_from && row.sequence_to ? `${written(row.sequence_from)}-${written(row.sequence_to)}` : row.number;
  // A number someone else gave is theirs alone: two suppliers can use the same one.
  const name = [source === 'ISSUED' ? null : row.counterparty_tax_id, number ?? row.id].filter(Boolean).join('-');
  const counts = new Map<string, number>();
  const totals = (row.related ?? []).reduce((all, { kind }) => all.set(kind, (all.get(kind) ?? 0) + 1), new Map<string, number>());
  return {
    name: name.replace(/[^\p{L}\p{N}._-]/gu, '_'),
    // As the company's own are named: a received one's file calls it by the authority's digits.
    type: typeOfFiscalNumber(row.country_code, row.number) ?? row.type,
    number,
    counterpartyTaxId: row.counterparty_tax_id,
    counterpartyName: row.counterparty_name,
    currency: row.currency,
    total: row.total,
    status: row.status,
    trackingId: row.tracking_id,
    sentAt: row.sent_at,
    answeredAt: row.answered_at,
    sealedAt: row.sealed_at,
    xml: row.xml,
    related: (row.related ?? []).map(({ kind, xml }) => {
      const ordinal = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, ordinal);
      return { suffix: { kind, ordinal: (totals.get(kind) ?? 0) > 1 ? ordinal : 0 }, xml };
    }),
    record: row.record,
  };
}

/** Paths given out once: a second document of the same name gets a number after it. */
class UniquePaths {
  private readonly taken = new Map<string, number>();

  claim(path: string): string {
    const times = (this.taken.get(path) ?? 0) + 1;
    this.taken.set(path, times);
    return times === 1 ? path : this.claim(`${path}-${times}`);
  }
}

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const instant = (date: Date | null): string => (date ? new Date(date).toISOString() : '');

/** A submission keeps something once a document of it was signed, even if a correction replaced it since. */
const KEPT = `(s."payload" IS NOT NULL OR EXISTS (
  SELECT 1 FROM "fiscal_submission_rejections" x WHERE x."organization_id" = s."organization_id" AND x."submission_id" = s."id" AND x."payload" IS NOT NULL))`;

/** The documents a submission is of, whichever it is. */
const SUBJECTS = `
  LEFT JOIN "invoices" i ON i."id" = s."invoice_id" AND i."organization_id" = s."organization_id"
  LEFT JOIN "pos_sales" p ON p."id" = s."pos_sale_id" AND p."organization_id" = s."organization_id"
  LEFT JOIN "pos_sale_returns" r ON r."id" = s."pos_sale_return_id" AND r."organization_id" = s."organization_id"
  LEFT JOIN "vendor_bills" b ON b."id" = s."vendor_bill_id" AND b."organization_id" = s."organization_id"`;

/**
 * Everything the archive keeps, each on the date it bears: the document's own, in the company's
 * time zone where it is kept as an instant. $1 is the company and $2 its time zone.
 */
const ARCHIVED = `
  SELECT s."id", 'ISSUED' AS source, s."fiscal_number" AS number,
         COALESCE(i."issueDate", (p."createdAt" AT TIME ZONE $2)::date, (r."created_at" AT TIME ZONE $2)::date, b."date", (s."created_at" AT TIME ZONE $2)::date) AS day
    FROM "fiscal_submissions" s ${SUBJECTS}
   WHERE s."organization_id" = $1 AND ${KEPT}
  UNION ALL
  SELECT d."id", 'RECEIVED', d."document_number", COALESCE(d."issue_date", (d."received_at" AT TIME ZONE $2)::date)
    FROM "received_fiscal_documents" d WHERE d."organization_id" = $1
  UNION ALL
  SELECT e."id", 'DECLARED', COALESCE(e."document_number", e."document_type"), (e."created_at" AT TIME ZONE $2)::date
    FROM "fiscal_document_events" e WHERE e."organization_id" = $1 AND e."payload" IS NOT NULL`;

/** What each kind's documents hold. $1 is the company and $2 the documents. */
const CONTENT: Record<ArchiveSource, string> = {
  ISSUED: `
    SELECT s."id", s."country_code", s."document_type" AS type, s."fiscal_number" AS number, NULL AS sequence_from, NULL AS sequence_to,
           COALESCE(i."customer_tax_id", p."customer_tax_id", sale."customer_tax_id", supplier."taxId") AS counterparty_tax_id,
           COALESCE(i."customerName", p."customerName", sale."customerName", supplier."name") AS counterparty_name,
           -- A till sells in the currency the company keeps its books in.
           COALESCE(i."currency_code", b."currency_code", (SELECT o."base_currency" FROM "organization_settings" o WHERE o."organization_id" = $1)) AS currency,
           COALESCE(i."total", p."total", r."total", b."total")::text AS total,
           s."status"::text AS status, s."tracking_id", s."sent_at", s."responded_at" AS answered_at, s."sealed_at", s."payload" AS xml,
           (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'xml', f.xml) ORDER BY f.at)
              FROM (SELECT 'receipt' AS kind, y."acknowledgement" AS xml, y."acknowledged_at" AS at
                      FROM "fiscal_counterparty_deliveries" y WHERE y."organization_id" = $1 AND y."submission_id" = s."id" AND y."acknowledgement" IS NOT NULL
                    UNION ALL
                    SELECT 'rejected', x."payload", x."rejected_at"
                      FROM "fiscal_submission_rejections" x WHERE x."organization_id" = $1 AND x."submission_id" = s."id" AND x."payload" IS NOT NULL
                       AND x."payload" IS DISTINCT FROM s."payload") f) AS related,
           jsonb_build_object(
             'submission', to_jsonb(s) - 'payload' - 'organization_id' - 'next_attempt_at',
             'transmissions', (SELECT COALESCE(jsonb_agg(to_jsonb(a) - 'organization_id' ORDER BY a."started_at"), '[]') FROM "fiscal_submission_attempts" a
                                WHERE a."organization_id" = $1 AND a."submission_id" = s."id"),
             'history', (SELECT COALESCE(jsonb_agg(to_jsonb(t) - 'organization_id' ORDER BY t."created_at"), '[]') FROM "fiscal_submission_transitions" t
                          WHERE t."organization_id" = $1 AND t."submission_id" = s."id"),
             'rejections', (SELECT COALESCE(jsonb_agg(to_jsonb(x) - 'organization_id' - 'payload' ORDER BY x."rejected_at"), '[]') FROM "fiscal_submission_rejections" x
                             WHERE x."organization_id" = $1 AND x."submission_id" = s."id"),
             'counterpartyDelivery', (SELECT to_jsonb(y) - 'organization_id' - 'acknowledgement' - 'next_attempt_at' - 'leased_until' FROM "fiscal_counterparty_deliveries" y
                                       WHERE y."organization_id" = $1 AND y."submission_id" = s."id")) AS record
      FROM "fiscal_submissions" s ${SUBJECTS}
      LEFT JOIN "pos_sales" sale ON sale."id" = r."pos_sale_id" AND sale."organization_id" = s."organization_id"
      LEFT JOIN "suppliers" supplier ON supplier."id" = b."vendor_id" AND supplier."organization_id" = s."organization_id"
     WHERE s."organization_id" = $1 AND s."id" = ANY($2::uuid[])`,
  RECEIVED: `
    SELECT d."id", d."country_code", d."document_type" AS type, d."document_number" AS number, NULL AS sequence_from, NULL AS sequence_to,
           d."issuer_tax_id" AS counterparty_tax_id, d."issuer_name" AS counterparty_name, NULL AS currency, d."total"::text AS total,
           COALESCE(d."authority_status", d."status") AS status, NULL AS tracking_id, d."received_at" AS sent_at, d."authority_checked_at" AS answered_at,
           d."received_at" AS sealed_at, d."payload" AS xml,
           CASE WHEN d."acknowledgement" IS NULL THEN NULL ELSE jsonb_build_array(jsonb_build_object('kind', 'receipt', 'xml', d."acknowledgement")) END AS related,
           to_jsonb(d) - 'payload' - 'acknowledgement' - 'organization_id' AS record
      FROM "received_fiscal_documents" d WHERE d."organization_id" = $1 AND d."id" = ANY($2::uuid[])`,
  DECLARED: `
    SELECT e."id", e."country_code", e."document_type" AS type, e."document_number" AS number, e."sequence_from"::text AS sequence_from, e."sequence_to"::text AS sequence_to,
           e."counterparty_tax_id", NULL AS counterparty_name, NULL AS currency, e."document_total"::text AS total,
           e."status"::text AS status, e."tracking_id", e."sent_at", e."responded_at" AS answered_at, e."created_at" AS sealed_at, e."payload" AS xml,
           (SELECT jsonb_agg(jsonb_build_object('kind', 'receipt', 'xml', y."acknowledgement")) FROM "fiscal_counterparty_deliveries" y
             WHERE y."organization_id" = $1 AND y."event_id" = e."id" AND y."acknowledgement" IS NOT NULL) AS related,
           to_jsonb(e) - 'payload' - 'organization_id' - 'in_flight_until' AS record
      FROM "fiscal_document_events" e WHERE e."organization_id" = $1 AND e."id" = ANY($2::uuid[])`,
};
