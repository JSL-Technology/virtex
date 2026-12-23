import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Gauge, register } from 'prom-client';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { allMarkets } from '../markets';
import { fiscalDate } from '../shared/fiscal-clock';

/** Days before the end of the catalogue the warning starts: a quarter's publication can come late. */
const WARN_DAYS = 21;
const DAY_MS = 24 * 60 * 60 * 1000;

function daysLeftGauge(): Gauge<string> {
  const name = 'excise_specific_catalogue_days_left';
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Gauge<string>;
  return new Gauge({
    name,
    help: 'Days until the last day the official catalogue of specific excise amounts covers, by market (negative: already past)',
    labelNames: ['country'],
    // Counted at each scrape: the daily job runs on one replica, and the others kept yesterday's.
    collect() {
      for (const { country, days } of daysLeftByMarket()) this.set({ country }, days);
    },
  });
}

/** Days left per market that carries a catalogue, each as of its own today unless `today` is given. */
function daysLeftByMarket(today?: string): Array<{ country: string; days: number; until: string }> {
  return allMarkets().flatMap((market) => {
    const coverage = market.taxes.excise?.specificCoverage?.();
    if (!coverage) return [];
    const asOf = today ?? fiscalDate(market.profile.timeZone);
    return [{ country: market.code, days: Math.round((Date.parse(coverage.to) - Date.parse(asOf)) / DAY_MS), until: coverage.to }];
  });
}

/**
 * Says, before a document falls into it, that a market's official catalogue of specific excise
 * amounts is about to run out (audit 2026-12-13, R-07).
 *
 * The amounts are the authority's to publish (the DGII's, every year from 2027): past the last
 * period loaded, a document is priced with the company's own fixed tax again, as it was before the
 * catalogue existed. That must never go unnoticed, so on every start and every morning this logs a
 * warning from three weeks before the end, an error once past it, and exports the days left as
 * `excise_specific_catalogue_days_left{country}` for an alert.
 */
@Injectable()
export class ExciseCatalogueWatchService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExciseCatalogueWatchService.name);

  onApplicationBootstrap(): void {
    this.report();
  }

  @Cron('41 6 * * *')
  @ExclusiveJob()
  async daily(): Promise<void> {
    this.report();
  }

  /**
   * Days left per market that carries a catalogue, as of `today` (ISO date) — by default each
   * market's own today, since a catalogue ends at the close of a day in its country.
   */
  report(today?: string): Map<string, number> {
    daysLeftGauge();
    const left = new Map<string, number>();
    for (const { country, days, until } of daysLeftByMarket(today)) {
      left.set(country, days);
      if (days < 0) {
        this.logger.error(
          `${country}: el catálogo oficial de montos específicos terminó el ${until}; ` +
            'los documentos usan el impuesto fijo de cada empresa hasta que se cargue la publicación vigente.',
        );
      } else if (days <= WARN_DAYS) {
        this.logger.warn(`${country}: el catálogo oficial de montos específicos termina el ${until} (${days} día(s)).`);
      }
    }
    return left;
  }
}
