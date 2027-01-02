import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const SCHEMA = join(
  __dirname,
  '../../../../../../../../docs/fiscal/cl-chile/02-xsd/schema_dte_extraido/DTE_v10.xsd',
);
const CHECK = join(__dirname, 'sii-schema-check.testing.mjs');

/**
 * What the SII's own schema finds wrong with a DTE — `DTE_v10.xsd` as the SII publishes it, read by
 * libxml2 — or an empty list. The document is passed as the ISO-8859-1 bytes it declares, which is
 * how the SII reads it.
 */
export function siiSchemaViolations(xml: string): string[] {
  const output = execFileSync(process.execPath, [CHECK, SCHEMA], {
    input: Buffer.from(xml, 'latin1'),
    cwd: __dirname,
    timeout: 60_000,
  });
  return JSON.parse(output.toString('utf8')) as string[];
}
