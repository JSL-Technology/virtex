/**
 * Source files as the text verifiers read them: without tests unless they are asked for, and with their comments blanked, so
 * that a sentence about a table is not taken for a query of it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** How far above a line its exemption may be written. */
const ALLOW_WITHIN = 3;

const DECLARATIONS = /\.d\.ts$/;
const TESTS = /\.(spec|e2e-spec)\.ts$/;

function* walk(place, extensions, tests) {
  if (statSync(place).isFile()) return yield place;
  for (const entry of readdirSync(place)) {
    const full = join(place, entry);
    if (statSync(full).isDirectory()) yield* walk(full, extensions, tests);
    else if (extensions.some((extension) => entry.endsWith(extension)) && !DECLARATIONS.test(entry) && (tests || !TESTS.test(entry))) yield full;
  }
}

/** The files under `roots` —folders, or files by name—, each `{ path, text, code, lineAt, allows }`; `path` is from the repository's root. */
export function* sourceFiles(root, roots, extensions = ['.ts'], { tests = false } = {}) {
  for (const folder of roots) {
    for (const full of walk(join(root, folder), extensions, tests)) {
      const text = readFileSync(full, 'utf8');
      const code = full.endsWith('.html') ? blankAll(text, /<!--[\s\S]*?-->/g) : withoutComments(text);
      const lines = text.split('\n');
      yield {
        path: relative(root, full).split(sep).join('/'),
        text,
        code,
        lineAt: (offset) => code.slice(0, offset).split('\n').length,
        allows: (line, marker) => lines.slice(Math.max(0, line - 1 - ALLOW_WITHIN), line).some((above) => above.includes(marker)),
      };
    }
  }
}

const blank = (match) => match.replace(/[^\n]/g, ' ');
const blankAll = (text, pattern) => text.replace(pattern, blank);

/** The text with its comments blanked, so an offset still means the same place. */
export function withoutComments(text) {
  return blankAll(text, /\/\*[\s\S]*?\*\//g).replace(/(^|[^:'"`])\/\/[^\n]*/g, (match, before) => before + blank(match.slice(before.length)));
}

/** Where each piece of quoted text begins and ends; a template's own `${…}` stays inside it. */
export function literals(code) {
  const found = [];
  for (let index = 0; index < code.length; index += 1) {
    if (!"'\"`".includes(code[index])) continue;
    const end = closing(code, index);
    found.push({ start: index + 1, text: code.slice(index + 1, end) });
    index = end;
  }
  return found;
}

function closing(code, open) {
  const quote = code[open];
  for (let index = open + 1; index < code.length; index += 1) {
    if (code[index] === '\\') index += 1;
    else if (code[index] === quote || (quote !== '`' && code[index] === '\n')) return index;
    else if (quote === '`' && code.startsWith('${', index)) {
      let depth = 1;
      for (index += 2; index < code.length && depth > 0; index += 1) {
        if ("'\"`".includes(code[index])) index = closing(code, index);
        else if (code[index] === '{') depth += 1;
        else if (code[index] === '}') depth -= 1;
      }
      index -= 1;
    }
  }
  return code.length;
}

/** What is inside the parenthesis that opens at `open`. */
export function insideParentheses(code, open) {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if (code[index] === '(') depth += 1;
    else if (code[index] === ')' && --depth === 0) return code.slice(open + 1, index);
  }
  return code.slice(open + 1);
}
