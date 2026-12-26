// Local preview: JSX module -> one-line code + static SVG + PNG (light theme approximation)
const fs = require('fs');
const path = require('path');
const esbuild = require('/home/user/virtex/node_modules/esbuild');
const src = process.argv[2], out = process.argv[3];
const lines = fs.readFileSync(src, 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
const one = lines.join('');
fs.writeFileSync(out + '.oneline.txt', one);
if (one.includes('"')) console.log('WARNING: double quote present');
const js = esbuild.transformSync(one, { loader: 'jsx', jsxFactory: '__h', jsxFragment: '__F', format: 'cjs' }).code;
const keep = new Set(['viewBox', 'refX', 'refY', 'markerWidth', 'markerHeight']);
const attr = k => keep.has(k) ? k : k.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
global.__h = (tag, props, ...kids) => {
  if (typeof tag === 'function') return tag(props, kids);
  const flat = kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false);
  const a = Object.entries(props || {}).filter(([k]) => k !== 'key').map(([k, v]) => ` ${attr(k)}="${esc(v)}"`).join('');
  return { __html: `<${tag}${a}>${flat.map(k => typeof k === 'object' ? k.__html : esc(k)).join('')}</${tag}>` };
};
global.__F = null;
global.claude = { Visualize: (props, kids) => { const fn = kids.flat().find(k => typeof k === 'function'); const src = props.sources; const args = { datum: (r, c) => ({ 'data-datum': c || 'row' }) }; for (const k of Object.keys(src)) args[k] = src[k].data; return fn(args); } };
const m = { exports: {} };
new Function('module', 'exports', js)(m, m.exports);
const svg = m.exports.default().__html;
fs.writeFileSync(out + '.svg', svg);
const vars = `--cds-chart-axis:#8a8a8a;--cds-chart-grid:#e3e3e3;--cds-text-primary:#1a1a1a;--cds-text-secondary:#6b6b6b;--cds-chart-status-warning:#c98a00;--cds-chart-status-good:#2e8b57;--cds-chart-categorical-1:#3b6fd8;--cds-chart-muted:#b8b8b8;--cds-chart-reference-tint:#f3f3f3;--cds-chart-reference:#7a7a7a`;
fs.writeFileSync(out + '.html', `<!doctype html><html><body style="margin:0;background:#fff;${vars};font-family:system-ui,-apple-system,'Segoe UI',sans-serif"><div style="width:672px">${svg.replace('<svg ', '<svg style="width:672px;height:auto;display:block" ')}</div></body></html>`);
console.log('chars', one.length);
