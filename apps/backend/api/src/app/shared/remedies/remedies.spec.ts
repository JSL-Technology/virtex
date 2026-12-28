import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import spanish from '../../i18n/messages/es.json';
import { REMEDIED_CODES, remedyFor } from './remedies';

const APP = join(__dirname, '../..');
const SENTENCES: Record<string, string | undefined> = spanish;

/** What the server refuses with: the first argument of every error it builds, and the codes of the plan's own errors. */
function thrownKeys(): Set<string> {
  const keys = new Set<string>();
  for (const file of readdirSync(APP, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    const source = readFileSync(join(APP, file), 'utf8');
    for (const [, key] of source.matchAll(/new \w*(?:Error|Exception)\(\s*'([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)'/g)) keys.add(key);
    for (const [, code] of source.matchAll(/^\s+[A-Z_]+ = '(SAAS_[A-Z_]+)',$/gm)) keys.add(code);
  }
  return keys;
}

describe('remedies', () => {
  const thrown = thrownKeys();

  it('are only for refusals the server gives', () => {
    expect(REMEDIED_CODES.filter((code) => !thrown.has(code))).toEqual([]);
  });

  it('say what they do, in the catalogue', () => {
    expect(REMEDIED_CODES.filter((code) => !SENTENCES[remedyFor({ code })?.labelKey ?? ''])).toEqual([]);
  });

  /** The person read «Regístrala en Ajustes › …» and had to look for it, or the section did not exist. */
  it('exist for every refusal that sends the person to a section of settings', () => {
    const sent = [...thrown].filter((key) => /(?:Ajustes|Configuración) ?[›→]/.test(SENTENCES[key] ?? ''));
    expect(sent.length).toBeGreaterThan(10);
    expect(sent.filter((code) => !remedyFor({ code }))).toEqual([]);
  });

  it('are found by the message when the code is broader than the reason', () => {
    expect(remedyFor({ code: 'BAD_REQUEST', messageKey: 'invoices.issuer_tax_id_required' })?.destination).toEqual({ type: 'settings_company' });
    expect(remedyFor({ code: 'errors.not_found' })).toBeUndefined();
  });
});
