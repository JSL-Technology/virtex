import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { register } from 'prom-client';
import { MALWARE_SCANNER_ENGINES } from './malware-scanner';
import { SCAN_OUTCOMES, malwareScannerInfo, uploadScans } from './scan-metrics';
import { UPLOAD_PURPOSES } from '../upload-policy';

/** The repository's root: eight directories above this file. */
const ROOT = join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..');
const RULES = join(ROOT, 'deploy', 'monitoring', 'upload-scanning-alerts.yml');

/** Each alert's `expr`, as the rules file writes it: one line each. */
function expressions(): string[] {
  return readFileSync(RULES, 'utf8')
    .split('\n')
    .map((line) => /^\s*expr:\s*(.+)$/.exec(line)?.[1])
    .filter((expr): expr is string => Boolean(expr));
}

/**
 * What an operator's alerts select on is what the API publishes: a metric renamed, or a label value
 * no longer emitted, would leave an alert that can never fire — silence read as health.
 */
describe('Malware scanning metrics and their alerts', () => {
  it('reads the rules from the repository', () => {
    expect(existsSync(join(ROOT, 'nx.json'))).toBe(true);
    expect(expressions().length).toBeGreaterThan(0);
  });

  it('alerts on every outcome that refuses a file or fails a request, and on an instance that scans nothing', () => {
    const selected = (label: string) =>
      new Set(expressions().flatMap((expr) => [...expr.matchAll(new RegExp(`\\b${label}="([^"]*)"`, 'g'))].map((match) => match[1])));
    // A file refused, or a person who could not send one: each is the operator's to know about. A
    // new outcome of that kind without its alert fails here.
    const refusing = SCAN_OUTCOMES.filter((outcome) => outcome !== 'clean' && outcome !== 'not_scanned');
    expect([...selected('outcome')].sort()).toEqual([...refusing].sort());
    // `not_scanned` is development's: anywhere else it is the instance itself that is alerted on.
    expect([...selected('scanner')]).toEqual(['none']);
  });

  it('names only metrics the API registers', () => {
    const named = new Set(expressions().flatMap((expr) => [...expr.matchAll(/\b([a-z_][a-z0-9_]*)\{/g)].map((match) => match[1])));
    expect([...named].sort()).toEqual(['malware_scanner_info', 'upload_scans_total']);
    for (const name of named) expect(register.getSingleMetric(name)).toBeDefined();
  });

  it('selects only label values the API emits', () => {
    const selected = expressions().flatMap((expr) => [...expr.matchAll(/\b(\w+)="([^"]*)"/g)].map((match) => [match[1], match[2]] as const));
    const emitted: Record<string, readonly string[]> = { outcome: SCAN_OUTCOMES, scanner: MALWARE_SCANNER_ENGINES, purpose: UPLOAD_PURPOSES };
    expect(selected.length).toBeGreaterThan(0);
    for (const [label, value] of selected) expect([label, emitted[label]?.includes(value)]).toEqual([label, true]);
  });

  it('labels a scan by purpose and outcome, and the scanner by engine: never a company or a file', async () => {
    uploadScans.inc({ purpose: 'document', outcome: 'clean' }, 0);
    malwareScannerInfo.set({ scanner: 'clamav' }, 1);
    expect(Object.keys((await uploadScans.get()).values[0].labels).sort()).toEqual(['outcome', 'purpose']);
    expect(Object.keys((await malwareScannerInfo.get()).values[0].labels)).toEqual(['scanner']);
  });
});
