import { Counter, Gauge, register } from 'prom-client';

/**
 * What an operator watches of malware scanning, on prom-client's default registry — the one
 * `/metrics` serves — registered once per process.
 *
 * - `upload_scans_total{purpose,outcome}`: every file judged, by upload purpose and outcome
 *   (`clean`, `infected`, `unscannable`, `unavailable`, `not_scanned`). `unavailable` is a person
 *   who could not send a file because the scanner did not answer; `infected` is a file refused for
 *   what it held; `unscannable`, one refused because it reached a limit of the scanner's before it
 *   could be judged whole.
 * - `malware_scanner_info{scanner}`: 1 for the engine this process scans with. A deployment that
 *   reports `scanner="none"` keeps files nobody judged — development only, and an alert anywhere else.
 *
 * Labels are bounded: a purpose is one of `UPLOAD_PURPOSES`, an outcome one of `SCAN_OUTCOMES`, and
 * neither a tenant nor a file name is ever a label (PLT-OBS-03).
 */

/** Every outcome `upload_scans_total` counts: the values an alert may select on. */
export const SCAN_OUTCOMES = ['clean', 'infected', 'unscannable', 'not_scanned', 'unavailable'] as const;

/** An outcome `upload_scans_total` counts: a verdict, or `unavailable` when none came back. */
export type ScanOutcome = (typeof SCAN_OUTCOMES)[number];

function counter(name: string, help: string, labelNames: string[]): Counter<string> {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Counter<string>;
  return new Counter({ name, help, labelNames });
}

function gauge(name: string, help: string, labelNames: string[]): Gauge<string> {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Gauge<string>;
  return new Gauge({ name, help, labelNames });
}

export const uploadScans = counter(
  'upload_scans_total',
  'Files judged by the malware scanner before they are kept, by upload purpose and outcome',
  ['purpose', 'outcome'],
);

export const malwareScannerInfo = gauge(
  'malware_scanner_info',
  'The malware scanner this process judges files with (1 for the active one): clamav, or none in development',
  ['scanner'],
);
