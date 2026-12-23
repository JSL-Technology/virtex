import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TAXPAYER_REGISTRIES, setListedDespiteCheckDigit } from '../markets';

const REFRESH_EVERY_MS = 60_000;

/**
 * Keeps in every replica's memory the numbers the authority lists although their check digit is
 * wrong, so the arithmetic every module uses takes them (`markets/kit/listed-numbers`).
 *
 * They are a few dozen, and change when a version takes force or the registry is turned on or off.
 * Each replica asks once a minute whether either happened, which is one row by its index.
 */
@Injectable()
export class ListedNumbersService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ListedNumbersService.name);
  /** What each country's list was read from: the version in force and whether the registry decides. */
  private readonly readFrom = new Map<string, string>();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.poll();
  }

  // cron-exclusive-allow: each replica keeps its own copy in memory; only one of them doing it would leave the others behind.
  @Interval(REFRESH_EVERY_MS)
  async poll(): Promise<void> {
    try {
      await this.refresh();
    } catch (error) {
      // The list stays as it was: better a minute old than empty.
      this.logger.warn(`No se pudo leer la lista de excepciones del padrón: ${(error as Error).message}`);
    }
  }

  async refresh(): Promise<void> {
    const inForce: Array<{ country: string; version: number }> = await this.dataSource.query(
      `SELECT v.country_code AS country, v.id AS version
         FROM taxpayer_registry_versions v JOIN taxpayer_registry_settings s ON s.country_code = v.country_code
        WHERE v.status = 'ACTIVE' AND s.mode = 'ACTIVE'`,
    );
    const versionOf = new Map(inForce.map(({ country, version }) => [country, String(version)]));
    for (const country of TAXPAYER_REGISTRIES.keys()) {
      const source = versionOf.get(country) ?? 'none';
      if (this.readFrom.get(country) === source) continue;
      const numbers: Array<{ tax_id: string }> =
        source === 'none'
          ? []
          : await this.dataSource.query(`SELECT tax_id FROM taxpayer_registry_entries WHERE country_code = $1 AND NOT check_digit_valid`, [country]);
      setListedDespiteCheckDigit(country, numbers.map((row) => row.tax_id));
      this.readFrom.set(country, source);
    }
  }
}
