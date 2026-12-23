await p.goto('http://localhost:4200/e/virtex-dev/overview', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
const links = await p.locator('a[href]').evaluateAll(els => els.map(e => (e.innerText||'').trim().replace(/\s+/g,' ') + ' -> ' + e.getAttribute('href')).filter(x=>!x.startsWith(' ->')));
console.log(JSON.stringify([...new Set(links)], null, 0).slice(0, 5000));
const nav = await p.locator('nav, aside').allInnerTexts();
console.log('NAV', JSON.stringify(nav.map(n=>n.slice(0,1500))));
