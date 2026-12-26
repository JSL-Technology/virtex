await frOpen();
await frReq(/^607 · Resumen/, '607FC-202612.txt');
await frReq(/^IT-1/, null);
await frReq(/^IR-17/, null);
await frReq(/^IR-3/, null);
console.log('RESPS', JSON.stringify(frResps.filter(x => !/GET \/compliance\/filings/.test(x)).map(x => x.slice(0, 700)), null, 1).slice(0, 5000));
