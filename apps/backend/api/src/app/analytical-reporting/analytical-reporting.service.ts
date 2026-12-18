import { Injectable, Logger } from '@nestjs/common';
import { SelectQueryBuilder } from 'typeorm';
import { AnalyticalQueryDto, PaginationOptionsDto } from './dto/analytical-query.dto';
import { BadRequestError } from '../i18n/localized.exception';
import { LocalizedMessage } from '../i18n/localized-message';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** What `analytics_fact_drift()` reports for the current tenant. */
export interface AnalyticalFactDrift {
  /** Ledger rows the cube should hold and does not, or holds with different values. */
  readonly missing: number;
  /** Rows the cube holds that the ledger no longer has. */
  readonly unexpected: number;
}

/**
 * The analytical cube (AUDIT-003).
 *
 * ## Where the data comes from
 *
 * `analytical_ledger_facts` (migration `1790100000000-AnalyticalLedgerFacts`): one row per ledger
 * valuation of a posted line. It is a TABLE with `tenant_isolation`, FORCE included — not the
 * materialized view it replaces, which PostgreSQL cannot put a policy on — and the database keeps
 * it current in the same transaction that changes the ledger. The application role may only read
 * it, and may call two functions: `analytics_rebuild_organization()` and `analytics_fact_drift()`,
 * both bounded by the session's organization.
 *
 * Nothing here issues DDL. Adding a dimension used to mean `DROP` + `CREATE MATERIALIZED VIEW`
 * from a request; dimensions are now keys of a `jsonb` object, so a new one is new data.
 */
@Injectable()
export class AnalyticalReportingService {
  private readonly logger = new Logger(AnalyticalReportingService.name);
  private readonly TABLE = 'analytical_ledger_facts';

  /** Columns of the table a query may name directly. Anything else is read as a dimension. */
  private static readonly COLUMNS: ReadonlySet<string> = new Set([
    'journal_entry_id',
    'journal_entry_line_id',
    'ledger_id',
    'date',
    'year',
    'month',
    'quarter',
    'account_id',
    'account_code',
    'account_name',
    'account_type',
    'account_category',
    'debit',
    'credit',
    'net_change',
  ]);

  private static readonly MEASURES: ReadonlySet<string> = new Set(['debit', 'credit', 'net_change']);

  constructor(private readonly db: TenantUnitOfWork) {}

  /**
   * Recomputes the current company's facts from its ledger.
   *
   * The facts are maintained by triggers, so this is a repair, not a routine step: it exists for
   * the drift the hourly check finds, and for an operator who wants to be sure. It touches only the
   * calling tenant's rows — the function reads `app.current_organization` and refuses to run
   * without it — so no customer's action can change what another customer sees, which is what the
   * old `DROP`/`CREATE` of a shared view did.
   */
  async rebuildFacts(): Promise<LocalizedMessage> {
    try {
      const [{ written }] = await this.db.query(
        `SELECT "public".analytics_rebuild_organization()::text AS written`,
      );
      this.logger.log(`Analytical facts rebuilt: ${written} row(s).`);
      return { messageKey: 'analytical_reporting.facts_rebuilt_p1', messageParams: { p1: written } };
    } catch (error) {
      this.logger.error('Rebuilding the analytical facts failed.', (error as Error).stack);
      throw new BadRequestError('analytical_reporting.analytical_view_could_not_synchronized_p1', {
        p1: (error as Error).message,
      });
    }
  }

  /** How far the current company's facts are from its ledger. Zero and zero is current. */
  async drift(): Promise<AnalyticalFactDrift> {
    const [row] = await this.db.query(
      `SELECT "missing"::int AS missing, "unexpected"::int AS unexpected FROM "public".analytics_fact_drift()`,
    );
    return { missing: Number(row.missing), unexpected: Number(row.unexpected) };
  }

  async query(
    organizationId: string,
    queryDto: AnalyticalQueryDto,
    paginationDto: PaginationOptionsDto,
  ): Promise<any> {
    const { ledgerId, measures, dimensions = [], filters = [] } = queryDto;
    const { page, limit } = paginationDto;

    // The policy bounds the rows already; the `WHERE` stays because it is also the index's
    // leading column, and because a query that does not say whose data it reads is a query
    // nobody can review.
    const qb = this.db.manager
      .createQueryBuilder()
      .from(this.TABLE, 'ard')
      .where('ard.organization_id = :organizationId', { organizationId })
      .andWhere('ard.ledger_id = :ledgerId', { ledgerId });

    if (queryDto.period) {
      qb.andWhere('ard.date BETWEEN :startDate AND :endDate', {
        startDate: queryDto.period.startDate,
        endDate: queryDto.period.endDate,
      });
    }

    filters.forEach((filter, index) => {
      const paramName = `filter_val_${index}`;
      const field = this.fieldExpression(filter.field);
      switch (filter.operator) {
        case 'eq':
          if (field.dimension) {
            // Containment, so the GIN index on `dimensions` serves it.
            qb.andWhere(`ard.dimensions @> CAST(:${paramName} AS jsonb)`, {
              [paramName]: JSON.stringify({ [field.dimension]: String(filter.value) }),
            });
          } else {
            qb.andWhere(`${field.sql} = :${paramName}`, { [paramName]: filter.value });
          }
          break;
        case 'neq':
          qb.andWhere(`${field.sql} IS DISTINCT FROM :${paramName}`, {
            [paramName]: field.dimension ? String(filter.value) : filter.value,
          });
          break;
        case 'in':
          if (!Array.isArray(filter.value)) throw new BadRequestError('analytical_reporting.value_operator_must_array');
          qb.andWhere(`${field.sql} IN (:...${paramName})`, {
            [paramName]: field.dimension ? filter.value.map(String) : filter.value,
          });
          break;
        default:
          throw new BadRequestError('analytical_reporting.unsupported_filter_operator_operator', { operator: filter.operator });
      }
    });

    measures.forEach((measure) => {
      // The DTO restricts these; a second check here keeps the SQL safe if it is ever loosened.
      if (!AnalyticalReportingService.MEASURES.has(measure)) {
        throw new BadRequestError('analytical_reporting.dimension_field_name_contains_invalid_characters', { name: measure });
      }
      qb.addSelect(`SUM(ard.${measure})`, measure);
    });

    // Every dimension is grouped and ordered by — `groupBy`/`orderBy` replace what came before, so
    // asking for two dimensions used to group by the last one only and fail.
    dimensions.forEach((dim) => {
      const field = this.fieldExpression(dim);
      qb.addSelect(field.sql, field.alias);
      qb.addGroupBy(field.sql);
      qb.addOrderBy(field.sql);
    });

    const totalItems = await this.countRows(qb, dimensions.length > 0);

    qb.offset((page - 1) * limit);
    qb.limit(limit);

    const data = await qb.getRawMany();

    return {
      data,
      meta: {
        totalItems,
        itemCount: data.length,
        itemsPerPage: limit,
        totalPages: Math.ceil(totalItems / limit),
        currentPage: page,
      },
    };
  }

  /**
   * How many rows the query returns. With dimensions, that is the number of GROUPS: `COUNT(*)` on
   * the grouped query returned one count per group, and the first group's size was reported as the
   * total. Without dimensions the query aggregates to exactly one row.
   */
  private async countRows(qb: SelectQueryBuilder<any>, grouped: boolean): Promise<number> {
    if (!grouped) return 1;
    const [sql, parameters] = qb.getQueryAndParameters();
    const [row] = await this.db.query(`SELECT COUNT(*)::int AS count FROM (${sql}) AS "groups"`, parameters);
    return Number(row.count);
  }

  /**
   * The SQL for a field a query names: a column of the table, or a key of `dimensions`.
   *
   * The name is validated against a closed character set before it reaches the SQL, and a
   * dimension key is written as an escaped literal — a bound parameter would do as well in the
   * `WHERE`, but not in a `GROUP BY` that has to repeat the select expression exactly.
   */
  private fieldExpression(name: string): { sql: string; alias: string; dimension?: string } {
    const column = this.sanitizeColumnName(name);
    if (AnalyticalReportingService.COLUMNS.has(column)) {
      return { sql: `ard."${column}"`, alias: column };
    }
    return { sql: `(ard.dimensions ->> ${this.quoteLiteral(column)})`, alias: column, dimension: column };
  }

  private sanitizeColumnName(name: string): string {
    if (!/^[a-zA-Z0-9_ ]+$/.test(name)) {
      throw new BadRequestError('analytical_reporting.dimension_field_name_contains_invalid_characters', { name });
    }
    return name.replace(/ /g, '_').toLowerCase();
  }

  /** A SQL literal, escaped as the standard defines it (what PostgreSQL's `quote_literal` does). */
  private quoteLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
  }
}
