await frOpen();
await frCell(3);
await frClick(0, 'Comprobar'); await p.waitForTimeout(2500);
console.log('== 609', (await frDetail()).replace(/\n/g, ' | ').slice(0, 900));
console.log('TOASTS', JSON.stringify(await frToasts()).slice(0, 1200));
await p.locator('section.fr-detail').first().evaluate(e => e.scrollIntoView());
await shot(p, '69-609-generado');
await frDownload(0, '609-202612.txt');
console.log('RESPS', JSON.stringify(frResps.filter(x => !/GET \/compliance\/filings/.test(x)), null, 1).slice(0, 3000));
