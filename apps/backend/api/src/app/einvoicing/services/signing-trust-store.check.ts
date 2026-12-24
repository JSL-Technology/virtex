import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Gauge, register } from 'prom-client';
import { allMarkets } from '../../markets';
import { isPem, pemOf } from '../../shared/utils/pem-source';
import { parsePemBundle } from './certificate-trust';
import { isDevLikeEnvironment } from '../../config/environment';

/** What a market's trust store holds, as the process found it at boot. */
export interface TrustStoreReport {
  country: string;
  path: string | null;
  certificates: number;
  inForce: number;
  /** The earliest expiry among the certificates in force. */
  nearestExpiry: Date | null;
  problem: 'not_configured' | 'unreadable' | 'empty' | 'all_expired' | null;
  detail?: string;
}

/** Within this many days of an anchor's expiry the boot log says so. */
const EXPIRY_WARNING_DAYS = 60;

/** Markets a production process requires a store for, when the deployment does not say. */
const DEFAULT_REQUIRED = ['DO'];

/**
 * The markets whose stores must be present: the deployment's list, `none`, or the default in
 * production. Outside production nothing is required — local work needs no PKI.
 */
export function requiredStores(raw: string | undefined, production: boolean): string[] {
  const value = (raw ?? '').trim().toUpperCase();
  if (value === 'NONE') return [];
  if (value) return value.split(',').map((code) => code.trim()).filter(Boolean);
  return production ? [...DEFAULT_REQUIRED] : [];
}

/**
 * Read every signing trust store this process could use: each market that signs electronic
 * documents, through `SIGNING_TRUSTED_CA_BUNDLE_<CC>`, plus any required market.
 */
export function inspectTrustStores(
  read: (key: string) => string | undefined,
  { now = new Date(), required = [] as readonly string[], readFile = undefined as ((path: string) => string) | undefined } = {},
): TrustStoreReport[] {
  const countries = new Set<string>([
    ...allMarkets()
      .filter((market) => market.einvoicing.signing)
      .map((market) => market.code.toUpperCase()),
    ...required,
  ]);
  const reports: TrustStoreReport[] = [];
  for (const country of [...countries].sort()) {
    const source = read(`SIGNING_TRUSTED_CA_BUNDLE_${country}`)?.trim();
    // For the log: where it came from, never the certificates themselves.
    const path = source && isPem(source) ? `SIGNING_TRUSTED_CA_BUNDLE_${country}` : (source ?? null);
    if (!source) {
      reports.push({ country, path: null, certificates: 0, inForce: 0, nearestExpiry: null, problem: 'not_configured' });
      continue;
    }
    let certificates;
    try {
      certificates = parsePemBundle(pemOf(source, readFile));
    } catch (error) {
      reports.push({ country, path, certificates: 0, inForce: 0, nearestExpiry: null, problem: 'unreadable', detail: (error as Error).message });
      continue;
    }
    const inForce = certificates.filter((cert) => cert.validity.notBefore <= now && cert.validity.notAfter > now);
    const nearestExpiry = inForce.reduce<Date | null>((min, cert) => (!min || cert.validity.notAfter < min ? cert.validity.notAfter : min), null);
    reports.push({
      country,
      path,
      certificates: certificates.length,
      inForce: inForce.length,
      nearestExpiry,
      problem: certificates.length === 0 ? 'empty' : inForce.length === 0 ? 'all_expired' : null,
    });
  }
  return reports;
}

/** What stops the boot: a required store that is not usable, or a configured one that cannot be read. */
export function blockingProblems(reports: readonly TrustStoreReport[], required: readonly string[]): TrustStoreReport[] {
  return reports.filter(
    (report) => report.problem && (required.includes(report.country) || (report.path !== null && report.problem !== 'not_configured')),
  );
}

/** When the first authority of each market's store expires, as the last check found it. */
const nearestExpiry = new Map<string, number>();

if (!register.getSingleMetric('signing_trust_store_nearest_expiry_seconds')) {
  new Gauge({
    name: 'signing_trust_store_nearest_expiry_seconds',
    help: "Seconds until the first certificate authority of a market's signing trust store expires",
    labelNames: ['country'],
    // Counted at each scrape: set once at boot, a process up for weeks said it had weeks more.
    collect() {
      for (const [country, at] of nearestExpiry) this.set({ country }, Math.round((at - Date.now()) / 1000));
    },
  });
}

/**
 * The signing trust stores, checked when the application starts (audit 2026-12-12, N-05).
 *
 * Without the store of a market no tenant of it can load a signing certificate and no received
 * document's signature is accepted — fail closed, by design (`certificate-trust.ts`). That was
 * discovered when the first tenant tried; now a production process refuses to start without the
 * stores it requires (`SIGNING_TRUST_STORES_REQUIRED`, `DO` by default) and without any store it was
 * configured with but cannot read, and every process logs what it loaded and how long the anchors
 * last. The nearest expiry is also a gauge, for an alert well before it.
 */
@Injectable()
export class SigningTrustStoreCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(SigningTrustStoreCheck.name);

  constructor(private readonly config: ConfigService) {}

  onApplicationBootstrap(): void {
    // A real deployment by the project's allow-list: staging signs too, and an unset NODE_ENV is not
    // development.
    const production = !isDevLikeEnvironment();
    const required = requiredStores(this.config.get<string>('SIGNING_TRUST_STORES_REQUIRED'), production);
    const reports = inspectTrustStores((key) => this.config.get<string>(key), { required });
    const now = Date.now();
    for (const report of reports) {
      if (report.problem === 'not_configured') {
        if (required.includes(report.country)) this.logger.error(`${report.country}: no signing trust store (SIGNING_TRUSTED_CA_BUNDLE_${report.country}).`);
        continue;
      }
      if (report.problem) {
        this.logger.error(`${report.country}: signing trust store ${report.path} is ${report.problem}${report.detail ? ` (${report.detail})` : ''}.`);
        continue;
      }
      const days = report.nearestExpiry ? Math.floor((report.nearestExpiry.getTime() - now) / 86_400_000) : null;
      if (report.nearestExpiry) nearestExpiry.set(report.country, report.nearestExpiry.getTime());
      const message = `${report.country}: signing trust store with ${report.inForce}/${report.certificates} certificate authorities in force; first expiry in ${days} days.`;
      if (days !== null && days < EXPIRY_WARNING_DAYS) this.logger.warn(message);
      else this.logger.log(message);
    }
    const blocking = blockingProblems(reports, required);
    if (blocking.length && production) {
      throw new Error(
        `Signing trust store missing or unusable for ${blocking.map((report) => `${report.country} (${report.problem})`).join(', ')}. ` +
          'Build it with tools/trust/build-ca-bundle.mjs and set SIGNING_TRUSTED_CA_BUNDLE_<CC>, ' +
          'or set SIGNING_TRUST_STORES_REQUIRED for the markets this cell serves (docs/operacion/almacen-ca-firma-RD.md).',
      );
    }
  }
}
