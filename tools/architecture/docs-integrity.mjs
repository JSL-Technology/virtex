#!/usr/bin/env node
/**
 * The architecture master plan (`docs/arquitectura/`) holds together: every relative link points at
 * a file that exists, and every ADR on disk is in the register and the register names nothing that
 * is not on disk.
 *
 * The plan is the mandatory reference for every change. A reference whose links lead nowhere, or
 * whose register leaves out a decision, stops being one quietly — so the build says so instead.
 *
 *     npm run verify:architecture-docs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCS = join(ROOT, 'docs', 'arquitectura');
const ADR = join(DOCS, 'adr');

const problems = [];

function markdownFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return markdownFiles(path);
    return name.endsWith('.md') ? [path] : [];
  });
}

// ── Relative links resolve ───────────────────────────────────────────────────────────────────
const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
for (const file of markdownFiles(DOCS)) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(LINK)) {
    const target = match[1];
    if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
    const path = target.split('#')[0];
    if (!path) continue;
    if (!existsSync(resolve(dirname(file), path))) {
      problems.push(`${relative(ROOT, file)}: el enlace «${target}» no lleva a ningún archivo`);
    }
  }
}

// ── The ADR register is complete ─────────────────────────────────────────────────────────────
const register = readFileSync(join(ADR, 'README.md'), 'utf8');
const onDisk = readdirSync(ADR).filter((name) => /^\d{4}-.+\.md$/.test(name));
for (const name of onDisk) {
  if (!register.includes(`(${name})`)) problems.push(`adr/README.md no registra ${name}`);
  const text = readFileSync(join(ADR, name), 'utf8');
  const number = name.slice(0, 4);
  if (!text.startsWith(`# ADR-${number}`)) problems.push(`adr/${name}: el título debe empezar por «# ADR-${number}»`);
  const status = /^\*\*Estado:\*\* (Propuesta|Aceptada|Reemplazada por ADR-\d{4}|Obsoleta)\b/m.exec(text)?.[1];
  if (!status) {
    problems.push(`adr/${name}: falta la línea «**Estado:** …» con un estado válido`);
  }
  // Who decides is part of the decision (ADR-0026): what is reserved to the product owner, and
  // what the technical direction decides under its delegation.
  if (!/^\*\*Decide:\*\* \S/m.test(text)) problems.push(`adr/${name}: falta la línea «**Decide:** …»`);
  // The register says the same as the record. An acceptance written in one and not the other
  // leaves the plan stating two things.
  const row = register.split('\n').find((line) => line.startsWith('| [ADR-') && line.includes(`(${name})`));
  const registered = row?.split('|').map((cell) => cell.trim()).filter(Boolean).at(-1);
  if (status && registered && !registered.startsWith(status)) {
    problems.push(`adr/README.md dice «${registered}» de ${name}, y el ADR dice «${status}»`);
  }
}
for (const match of register.matchAll(/\((\d{4}-[^)]+\.md)\)/g)) {
  if (!onDisk.includes(match[1])) problems.push(`adr/README.md registra ${match[1]}, que no existe`);
}

if (problems.length > 0) {
  console.error(`✗ El plan de arquitectura tiene ${problems.length} problema(s):\n`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`✓ Plan de arquitectura íntegro: ${markdownFiles(DOCS).length} documentos, ${onDisk.length} ADR, todos los enlaces resuelven.`);
