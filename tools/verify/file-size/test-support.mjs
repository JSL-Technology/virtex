/** Un repositorio de ejemplo para las pruebas: el verificador pregunta a git qué archivos hay. */
import { execFileSync } from 'node:child_process';
import { tree } from '../support/tree.mjs';
import { LIMIT } from './measure.mjs';

// Dentro de un gancho de git, estas variables señalan el repositorio de verdad, no el de ejemplo.
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

export const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

export function repository(t, files) {
  const root = tree(t, files);
  git(root, 'init', '-q');
  return root;
}

/** Un texto de `count` líneas que empieza por `head`. */
export const lines = (count, head = '') => [...head.split('\n'), ...Array(count)].slice(0, count).join('\n') + '\n';

/** Uno que pasa del límite por una línea. */
export const big = (head) => lines(LIMIT + 1, head);
