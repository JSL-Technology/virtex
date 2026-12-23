import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ServiceUnavailableError } from '../i18n/localized.exception';
import { CONCERN_OF_STATUS, RegistrySource, TaxpayerAnswer, TaxpayerRegistry } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { type MarketTaxpayerRegistry, type RegisteredTaxpayerKind, type TaxpayerStatus, canonicalizeTaxId, taxpayerRegistryOf, validateTaxId } from '../markets';

interface AnswerRow {
  version_id: number;
  published_on: string;
  show_individual_names: boolean;
  tax_id: string | null;
  kind: RegisteredTaxpayerKind;
  legal_name: string;
  status: TaxpayerStatus;
  regime: string;
  activity: string | null;
  started_on: string | null;
}

/** A company found by name. */
export interface CompanyFound {
  readonly taxId: string;
  readonly legalName: string;
  readonly status: TaxpayerStatus;
}

const MAX_FOUND = 10;
/** Letters a search needs before it is one: fewer match half the registry. */
const MIN_SEARCH_LENGTH = 3;

/**
 * Answers from the registry in force (ADR-0034).
 *
 * One statement reads the version and the taxpayers, so an answer never mixes two versions. Nothing
 * is cached: it is a read by primary key, and a cache would go on answering for a taxpayer the
 * authority closed.
 *
 * It answers companies only where the registry is ACTIVE. One that is still being observed says
 * `UNAVAILABLE`, as if there were none.
 */
@Injectable()
export class TaxpayerRegistryService extends TaxpayerRegistry {
  private readonly logger = new Logger(TaxpayerRegistryService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async lookup(countryCode: string, taxId: string): Promise<TaxpayerAnswer> {
    return (await this.lookupMany(countryCode, [taxId])).get(taxId) as TaxpayerAnswer;
  }

  async lookupMany(countryCode: string, taxIds: readonly string[]): Promise<Map<string, TaxpayerAnswer>> {
    const country = countryCode.toUpperCase();
    const registry = taxpayerRegistryOf(country);
    const canonical = new Map([...new Set(taxIds)].map((asked) => [asked, canonicalizeTaxId(country, asked)]));
    const rows = registry ? await this.read(country, [...canonical.values()]) : null;

    // A row with no number says which version answered and that it lists none of them.
    const source = registry && rows?.length ? sourceOf(registry, rows[0]) : null;
    const listed = new Map((rows ?? []).filter((row) => row.tax_id !== null).map((row) => [row.tax_id, row]));
    return new Map(
      [...canonical].map(([asked, taxId]) => {
        const row = listed.get(taxId);
        if (row && registry) return [asked, registeredAnswer(country, registry, row, source)];
        const valid = validateTaxId(country, taxId);
        const outcome = !valid ? 'INVALID' : source ? 'NOT_LISTED' : 'UNAVAILABLE';
        return [asked, { outcome, countryCode: country, taxId, concern: outcome === 'NOT_LISTED' ? 'notice' : 'none', taxpayer: null, source }];
      }),
    );
  }

  async nameMatches(countryCode: string, taxId: string, name: string): Promise<boolean | null> {
    const country = countryCode.toUpperCase();
    const registry = taxpayerRegistryOf(country);
    const rows = registry ? await this.read(country, [canonicalizeTaxId(country, taxId)]) : null;
    const row = rows?.find((candidate) => candidate.tax_id !== null);
    return row ? namesAgree(row, name) : null;
  }

  /** Companies whose registered name has every word, each at least begun. Never a person. */
  async findCompanies(countryCode: string, words: string): Promise<CompanyFound[]> {
    const country = countryCode.toUpperCase();
    const terms = words.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
    if (!taxpayerRegistryOf(country) || terms.join('').length < MIN_SEARCH_LENGTH) return [];
    const rows: Array<{ tax_id: string; legal_name: string; status: TaxpayerStatus }> = await this.dataSource.query(
      `SELECT e.tax_id, e.legal_name, e.status
         FROM taxpayer_registry_entries e
         JOIN taxpayer_registry_settings s ON s.country_code = e.country_code AND s.mode = 'ACTIVE'
        WHERE e.country_code = $1 AND e.kind = 'COMPANY'
          AND to_tsvector('simple'::regconfig, taxpayer_registry_search_text(e.legal_name))
              @@ to_tsquery('simple'::regconfig, taxpayer_registry_search_text($2))
        ORDER BY (e.status = 'ACTIVE') DESC, length(e.legal_name), e.legal_name
        LIMIT $3`,
      [country, terms.map((term) => `${term}:*`).join(' & '), MAX_FOUND],
    );
    return rows.map((row) => ({ taxId: row.tax_id, legalName: row.legal_name, status: row.status }));
  }

  /** Null when no registry answers: none is in force, it is only observed, or it could not be read. */
  private async read(country: string, taxIds: string[]): Promise<AnswerRow[] | null> {
    try {
      const rows: AnswerRow[] = await this.dataSource.query(
        `SELECT v.id AS version_id, v.published_on::text AS published_on, s.show_individual_names,
                e.tax_id, e.kind, e.legal_name, e.status, e.regime, a.name AS activity, e.started_on::text AS started_on
           FROM taxpayer_registry_versions v
           JOIN taxpayer_registry_settings s ON s.country_code = v.country_code AND s.mode = 'ACTIVE'
           LEFT JOIN taxpayer_registry_entries e ON e.country_code = v.country_code AND e.tax_id = ANY ($2::varchar[])
           LEFT JOIN taxpayer_registry_activities a ON a.id = e.activity_id
          WHERE v.country_code = $1 AND v.status = 'ACTIVE'`,
        [country, taxIds],
      );
      return rows.length > 0 ? rows : null;
    } catch (error) {
      // A server with no connection to spare says so and is asked again; it is not the registry's answer.
      if (error instanceof ServiceUnavailableError) throw error;
      this.logger.error({ event: 'taxpayer_registry_read_failed', country, error: (error as Error).message });
      return null;
    }
  }
}

function sourceOf(registry: MarketTaxpayerRegistry, row: AnswerRow): RegistrySource {
  return { authority: registry.authority, publication: registry.publication, versionId: row.version_id, publishedOn: row.published_on };
}

function registeredAnswer(country: string, registry: MarketTaxpayerRegistry, row: AnswerRow, source: RegistrySource | null): TaxpayerAnswer {
  const taxId = row.tax_id as string;
  return {
    outcome: 'REGISTERED',
    countryCode: country,
    taxId,
    concern: CONCERN_OF_STATUS[row.status],
    taxpayer: {
      taxId,
      kind: row.kind,
      legalName: row.kind === 'INDIVIDUAL' && !row.show_individual_names ? null : row.legal_name,
      status: row.status,
      regime: row.regime,
      regimeKey: registry.regimes[row.regime] ?? null,
      activity: row.activity,
      startedOn: row.started_on,
    },
    source,
  };
}

/** A company is named in full. A person is by some of their names, whose order and number nobody agrees on. */
function namesAgree(row: AnswerRow, given: string): boolean {
  const registered = comparableName(row.legal_name);
  const stated = comparableName(given);
  if (registered === stated) return true;
  if (row.kind === 'COMPANY') return false;
  const words = new Set(registered.split(' '));
  const said = stated.split(' ');
  return said.length > 1 && said.every((word) => words.has(word));
}

/** A name reduced to its words, whatever their order, accents, dots or case: «Pérez, Ana» is «ANA PEREZ». */
export function comparableName(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    // «S.R.L.» is «SRL»: a dot between letters joins them, any other sign separates words.
    .replace(/\./g, '')
    .match(/[\p{L}\p{N}]+/gu);
  return (words ?? []).sort().join(' ');
}
