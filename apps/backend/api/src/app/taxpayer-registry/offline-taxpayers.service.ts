import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { PrintBits, buildMembershipFilter } from '@virtex/shared/membership-filter';
import { DataSource } from 'typeorm';
import { OfflineTaxpayers, OfflineTaxpayersPort } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { taxpayerRegistryOf } from '../markets';

interface InForce {
  version: number;
  publishedOn: string;
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * The registry in force, made small enough for a till to carry and closed enough to leave the server
 * (ADR-0034): what a cashier is told of a buyer's number while there is nobody to ask.
 *
 * Made once per version in each replica, the first time a till asks, and the same in all of them: half
 * a megabyte in memory, under a second of processor given back in slices, against one more table and
 * one more step in every load.
 */
@Injectable()
export class OfflineTaxpayersService extends OfflineTaxpayersPort {
  /** By country: being made or made. A till that asks meanwhile waits for the same one. */
  private readonly made = new Map<string, { version: number; taxpayers: Promise<OfflineTaxpayers> }>();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async version(countryCode: string): Promise<number | null> {
    return (await this.inForce(countryCode.toUpperCase()))?.version ?? null;
  }

  async current(countryCode: string): Promise<OfflineTaxpayers | null> {
    const country = countryCode.toUpperCase();
    const inForce = await this.inForce(country);
    if (!inForce) return null;
    const known = this.made.get(country);
    if (known?.version === inForce.version) return known.taxpayers;
    const taxpayers = this.make(country, inForce);
    this.made.set(country, { version: inForce.version, taxpayers });
    // One that could not be made is made again for whoever asks next.
    taxpayers.catch(() => this.made.get(country)?.taxpayers === taxpayers && this.made.delete(country));
    return taxpayers;
  }

  private async make(country: string, { version, publishedOn }: InForce): Promise<OfflineTaxpayers> {
    const { authority } = taxpayerRegistryOf(country) as NonNullable<ReturnType<typeof taxpayerRegistryOf>>;
    // One after the other: neither is urgent and both want the processor.
    const active = await this.filterOf(country, `status = 'ACTIVE'`, 8);
    const despiteCheckDigit = await this.filterOf(country, 'NOT check_digit_valid', 16);
    return { versionId: version, authority, publishedOn, active, despiteCheckDigit };
  }

  /** The numbers travel as one text, in the order of the primary key, so every replica makes the same bytes. */
  private async filterOf(country: string, condition: string, bits: PrintBits): Promise<string> {
    const [{ numbers }]: Array<{ numbers: string | null }> = await this.dataSource.query(
      `SELECT string_agg(tax_id, ',' ORDER BY tax_id) AS numbers FROM taxpayer_registry_entries WHERE country_code = $1 AND ${condition}`,
      [country],
    );
    const bytes = await buildMembershipFilter(numbers?.split(',') ?? [], bits, breathe);
    return Buffer.from(bytes.buffer).toString('base64');
  }

  private async inForce(country: string): Promise<InForce | null> {
    if (!taxpayerRegistryOf(country)) return null;
    const [row]: InForce[] = await this.dataSource.query(
      `SELECT v.id AS version, v.published_on::text AS "publishedOn"
         FROM taxpayer_registry_versions v JOIN taxpayer_registry_settings s ON s.country_code = v.country_code AND s.mode = 'ACTIVE'
        WHERE v.country_code = $1 AND v.status = 'ACTIVE'`,
      [country],
    );
    return row ?? null;
  }
}
