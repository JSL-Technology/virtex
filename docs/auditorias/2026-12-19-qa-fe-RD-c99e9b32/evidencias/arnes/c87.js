await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/received', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
console.log('URL', p.url());
const t = await p.locator('#main-content').innerText(); console.log(t.slice(0, 2500));
await shot(p, '73a-recibidos-lista');
const b = (await p.locator('#main-content').getByRole('button').allInnerTexts()).map(x=>x.trim()).filter(Boolean); console.log('BTNS', JSON.stringify(b));
const links = await p.locator('#main-content a').evaluateAll(els => els.map(e => (e.innerText||'').trim() + ' -> ' + e.getAttribute('href')).filter(x => x.length > 4)); console.log('LINKS', JSON.stringify(links.slice(0, 10)));
