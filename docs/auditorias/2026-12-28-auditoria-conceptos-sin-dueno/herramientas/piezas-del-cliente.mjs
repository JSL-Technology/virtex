// Las piezas de la web y de la caja: qué promete cada componente y quién lo usa.
//
//   - entradas y salidas (`input()`, `model()`, `output()`, `@Input`, `@Output`) que ninguna plantilla enlaza;
//   - métodos públicos de un componente que su plantilla no llama y ningún otro archivo nombra;
//   - botones sin acción: ni `(click)`, ni `type="submit"`, ni una directiva que se la dé;
//   - funciones de una clase de datos (`*.service.ts`) que nadie llama.
//
//   node piezas-del-cliente.mjs [--lista]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const list = (g) => execFileSync('git', ['ls-files', ...g], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter(Boolean);
const files = list(['apps/core/client-web/src/app', 'apps/pos/src/app', 'libs/shared/ui-a11y', 'libs/shared/ui-consent', 'libs/shared/ui-i18n', 'libs/shared/ui-version']).filter((f) => /\.(ts|html)$/.test(f) && !/\.(spec|testing)\.ts$|\/testing\//.test(f));
const text = new Map(files.map((f) => [f, readFileSync(path.join(root, f), 'utf8')]));
const noComments = (s) => s.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(^|[^:'"])\/\/.*$/gm, '$1 ');
const markup = [...text].map(([, t]) => noComments(t)).join('\n');
const wordCount = new Map();
for (const [f, t] of text) for (const w of new Set(noComments(t).match(/[A-Za-z_$][\w$]*/g) ?? [])) { if (!wordCount.has(w)) wordCount.set(w, new Set()); wordCount.get(w).add(f); }
const out = { componentes: 0, vistas: 0, entradas: [], salidas: [], metodos: [], botones: [], datos: [] };
const areaOf = (f) => f.replace(/^apps\/core\/client-web\/src\/app\//, 'web/').replace(/^apps\/pos\/src\/app\//, 'caja/');
for (const [f, raw] of text) {
  const t = noComments(raw);
  if (f.endsWith('.ts') && /@(Component|Directive)\(/.test(t)) {
    out.componentes += 1;
    const selector = t.match(/selector:\s*['"`]([^'"`]+)['"`]/)?.[1] ?? null;
    for (const m of t.matchAll(/(?:readonly\s+)?(\w+)\s*=\s*(input|model|output)(?:\.required)?(?:<[^;=]*?>)?\s*\(([^;]*?)\);/g)) {
      const name = m[3].match(/alias:\s*['"]([\w-]+)['"]/)?.[1] ?? m[1];
      const bound = m[2] === 'output' ? new RegExp(`\\(${name}\\)`) : m[2] === 'model' ? new RegExp(`\\[?\\(?${name}\\)?\\]?=`) : new RegExp(`\\[(?:attr\\.)?${name}\\]|\\s${name}(?:=|[\\s>])`);
      // Las páginas reciben sus parámetros por la ruta, y una directiva por su propio selector.
      out.vistas += 1;
      const byRoute = /\.page\.ts$/.test(f) || (selector ?? '').includes(`[${name}]`) || new RegExp(`setInput\\(\\s*['"\`]${name}|inputs:[^}]*\\b${name}\\b`).test(markup);
      if (!bound.test(markup) && !byRoute) out[m[2] === 'output' ? 'salidas' : 'entradas'].push(`${areaOf(f)}\t${selector ?? '—'}\t${name}`);
    }
    const template = t.match(/templateUrl:\s*['"]([^'"]+)['"]/)?.[1];
    const view = template ? noComments(text.get(path.join(path.dirname(f), template)) ?? '') : t.match(/template:\s*`([\s\S]*?)`/)?.[1] ?? '';
    const body = t.slice(t.search(/export class|class /));
    for (const m of body.matchAll(/^ {2}(?:public |async )*([a-z]\w*)\([^)]*\)(?::[^{=;]+)?\s*\{/gm)) {
      const n = m[1];
      if (/^(ng[A-Z]|constructor|if|for|while|switch|return|catch|function|writeValue|register|setDisabledState|validate|transform|canDeactivate)/.test(n)) continue;
      if (/@HostListener\([^)]*\)\s*$/.test(body.slice(0, m.index).trimEnd()) || new RegExp(`${n}\\(`).test(t.slice(0, t.search(/export class|class /)))) continue; // lo llama el navegador
      const times = (body.match(new RegExp(`\\b${n}\\b`, 'g')) ?? []).length;
      if (times <= 1 && !new RegExp(`\\b${n}\\b`).test(view) && [...(wordCount.get(n) ?? [])].filter((x) => x !== f).length === 0) out.metodos.push(`${areaOf(f)}\t${n}()`);
    }
  }
  if (f.endsWith('.ts') && /@Injectable\(/.test(t)) {
    const body = t.slice(t.search(/export class|class /));
    for (const m of body.matchAll(/^ {2}(?:async )?([a-z]\w*)(?:<[^>(]*>)?\([^;{]*\)(?::[^{=;]+)?\s*\{/gm)) {
      const n = m[1];
      if (/^(ng[A-Z]|constructor|if|for|while|switch|catch|intercept|handleError|canActivate|resolve)/.test(n)) continue;
      const times = (body.match(new RegExp(`\\b${n}\\b`, 'g')) ?? []).length;
      if (times <= 1 && [...(wordCount.get(n) ?? [])].filter((x) => x !== f).length === 0) out.datos.push(`${areaOf(f)}\t${n}()`);
    }
  }
  const view = f.endsWith('.html') ? t : [...t.matchAll(/template:\s*`([\s\S]*?)`/g)].map((m) => m[1]).join('\n');
  for (const m of view.matchAll(/<button\b((?:[^>"]|"[^"]*")*)>/g)) {
    const a = m[1];
    if (/\((click|mousedown|pointerdown|keydown[\w.]*)\)|type="submit"|\[type\]|routerLink|cdkOverlayOrigin|vxConsent|cdkMenuItemTriggered|cdkMenuTriggerFor|matMenu|appConfirm|popovertarget|vx\w+Trigger|appSortHeader|\[vx|appBrowse|formmethod|command=/.test(a)) continue;
    const line = view.slice(0, m.index).split('\n').length;
    out.botones.push(`${areaOf(f)}:${line}\t<button${a.replace(/\s+/g, ' ').slice(0, 110)}>`);
  }
}
console.log(`${files.length} archivos, ${out.componentes} componentes y directivas, ${out.vistas} entradas y salidas`);
for (const k of ['entradas', 'salidas', 'metodos', 'datos', 'botones']) { console.log(`\n## ${k}: ${out[k].length}`); console.log(out[k].join('\n')); }
