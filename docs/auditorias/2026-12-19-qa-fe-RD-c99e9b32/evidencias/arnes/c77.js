await frOpen();
// regenerate 606
await frCell(0);
await frClick(0, 'Comprobar'); await p.waitForTimeout(2500);
console.log('TOASTS606', JSON.stringify(await frToasts()).slice(0, 600));
await frDownload(0, '606-202612-v2.txt');
// on-request filings: find sections by heading
const heads = await p.locator('section.fr-detail h2').allInnerTexts(); console.log('HEADS', JSON.stringify(heads));
