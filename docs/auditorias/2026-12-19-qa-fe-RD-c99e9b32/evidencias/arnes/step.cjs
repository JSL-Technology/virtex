// node step.cjs <name> <code.js>  — runs `code` as an async body with p (page), shot, s in scope.
const { open, shot, close } = require('./lib.cjs');
const fs = require('fs');
(async () => {
  const [name, file] = process.argv.slice(2);
  const code = fs.readFileSync(file, 'utf8');
  const s = await open();
  const p = s.page;
  const fn = new Function('p', 'shot', 's', 'require', `return (async () => { ${code} })();`);
  try { await fn(p, shot, s, require); } catch (e) { console.log('STEP ERROR:', e.message.split('\n')[0]); await shot(p, `${name}-error`).catch(() => {}); }
  await close(s, name);
})();
