#!/usr/bin/env node
/**
 * No application announces a product by writing its address into the code (architecture
 * baseline, innegociable 8; ADR-0014).
 *
 * The ERP shipped a launcher that linked six products — `shopfloor`, `store`, `wms`, `lunch`, `hr`
 * and `crm`, each at `https://<name>.virtex.com` — none of which existed (finding PLAT-01). A
 * product reaches a person's screen only from the product catalog, which knows whether it is
 * deployed, enabled for their company and available in their region. An address typed into a
 * component bypasses all three, so any `*.virtex.com` URL in application source fails the build.
 *
 * A line that must name such an address on purpose — a test asserting the gate itself, say —
 * carries `advertised-product-allow` and says why.
 *
 *     npm run verify:advertised-products
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** What a person sees: the client applications and the libraries they share. A deployment's own
 * addresses (`FRONTEND_URL`, `CORS_ORIGIN`) are configuration of the server, not an announcement. */
const SOURCES = ['apps/core', 'apps/pos', 'apps/desktop/src', 'libs'];
const EXTENSIONS = new Set(['.ts', '.html', '.mjs', '.js', '.cjs', '.json']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.angular', '.nx', 'coverage', 'tmp', 'build', 'release']);
/** Translation catalogues are generated from `libs/shared/locales`, which is scanned itself. */
const SKIP_SEGMENTS = ['/assets/i18n/', '/app/i18n/messages/'];
const PRODUCT_URL = /https?:\/\/(?:[a-z0-9-]+\.)+virtex\.com\b/i;
const ALLOW = 'advertised-product-allow';

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      yield* files(path);
    } else if (EXTENSIONS.has(extname(name))) {
      yield path;
    }
  }
}

const offences = [];
for (const top of SOURCES) {
  for (const file of files(join(ROOT, top))) {
    const rel = relative(ROOT, file).split('\\').join('/');
    if (SKIP_SEGMENTS.some((segment) => `/${rel}`.includes(segment))) continue;
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (PRODUCT_URL.test(line) && !line.includes(ALLOW)) offences.push(`${rel}:${index + 1}  ${line.trim().slice(0, 140)}`);
      });
  }
}

if (offences.length > 0) {
  console.error(`✗ ${offences.length} dirección(es) de producto escrita(s) en el código de las aplicaciones:\n`);
  for (const offence of offences) console.error(`  ${offence}`);
  console.error('\n  Un producto se anuncia desde el catálogo de productos, que sabe si está desplegado, habilitado y');
  console.error('  disponible (docs/arquitectura/08-aplicaciones-y-experiencia.md §3), nunca desde una URL en el código.');
  process.exit(1);
}
console.log('✓ Ninguna aplicación anuncia un producto por una dirección escrita en el código.');
