const { open, shot, close } = require('./lib.cjs');
(async () => {
  const s = await open({ fresh: true });
  const t = Date.now();
  await s.page.goto('http://localhost:4200/', { waitUntil: 'networkidle' });
  console.log('url', s.page.url(), 'load ms', Date.now() - t);
  await shot(s.page, '01-inicio');
  await close(s, 's01');
})();
