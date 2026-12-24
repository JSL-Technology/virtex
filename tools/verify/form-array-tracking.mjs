#!/usr/bin/env node
/**
 * A row of a form array is followed by its control, never by its position.
 *
 * `[formControlName]` takes its control once, when the row is drawn. With `track $index`, Angular
 * keeps the row and its inputs when the control at that position becomes another one: take the
 * first of two lines off an invoice and the screen went on showing the line that was removed,
 * while the one that would be issued was the other; a draft opened for editing showed an empty
 * line, and what was typed in it went nowhere. Fourteen forms did it, the sales invoice among them
 * (found in the browser, 2026-12-22). Tracked by the control, the row is redrawn with it.
 *
 * This fails the build when a template loops over a form array's `.controls` by position.
 *
 *     node tools/verify/form-array-tracking.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOTS = ['apps', 'libs'].map((dir) => resolve(process.cwd(), dir));
const SKIP = new Set(['node_modules', 'dist', 'tmp', '.angular', 'coverage']);

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.html') || (full.endsWith('.ts') && !full.endsWith('.spec.ts'))) out.push(full);
  }
  return out;
};

/** `@for (line of lines.controls; track …)`, across lines, with whatever the control list is called. */
const LOOP = /@for\s*\(\s*(\w+)\s+of\s+([^;]*?\bcontrols\b[^;]*?);\s*track\s+([^;)]+(?:\([^)]*\))?)/gi;
/** The older syntax: no `trackBy` follows the control, which is right; one by index does not. */
const NG_FOR = /\*ngFor\s*=\s*"[^"]*\bof\s+[^";]*\bcontrols\b[^"]*\btrackBy\s*:\s*(\w*index\w*)[^"]*"/gi;

let loops = 0;
const offenders = [];
for (const file of ROOTS.flatMap((root) => walk(root))) {
  const text = readFileSync(file, 'utf8');
  if (!text.includes('controls')) continue;
  const lineOf = (at) => text.slice(0, at).split('\n').length;
  for (const match of text.matchAll(LOOP)) {
    loops += 1;
    if (match[3].trim() !== match[1]) offenders.push(`${relative(process.cwd(), file)}:${lineOf(match.index)}: track ${match[3].trim()} → track ${match[1]}`);
  }
  for (const match of text.matchAll(NG_FOR)) offenders.push(`${relative(process.cwd(), file)}:${lineOf(match.index)}: trackBy ${match[1]}`);
}

if (offenders.length > 0) {
  console.error('✗ A form array is drawn by position: its inputs stay on the control that was there before.\n');
  for (const offender of offenders) console.error(`  ${offender}`);
  console.error('\n  Track the control itself: `@for (line of lines.controls; track line; let i = $index)`.');
  process.exit(1);
}
console.log(`✓ ${loops} form arrays drawn in templates; each row follows its own control.`);
