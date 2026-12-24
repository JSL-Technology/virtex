await frOpen();
const cols = { 1: '607', 2: '608', 3: '609', 4: 'SUIR' };
for (const [c, name] of Object.entries(cols)) {
  await frCell(Number(c));
  await frClick(0, 'Comprobar'); await p.waitForTimeout(2500);
  console.log('== ' + name, (await frDetail()).replace(/\n/g, ' | ').slice(0, 900));
  console.log('TOASTS', JSON.stringify(await frToasts()).slice(0, 1200));
  await p.locator('section.fr-detail').first().evaluate(e => e.scrollIntoView());
  await shot(p, '69-' + name + '-comprobar');
  await frDownload(0, name + '-202612.txt');
  await p.waitForTimeout(1500);
  console.log('TOASTS2', JSON.stringify(await frToasts()).slice(0, 1200));
}
console.log('RESPS', JSON.stringify(frResps.filter(x => !/GET \/compliance\/filings/.test(x)), null, 1).slice(0, 6000));
