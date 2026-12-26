// node api.cjs METHOD PATH [jsonBody]  — calls the API with the browser session (cookies from state.json)
const { request } = require('playwright');
(async () => {
  const [method, path, body] = process.argv.slice(2);
  const ctx = await request.newContext({ baseURL: 'http://localhost:3000', storageState: '/tmp/claude-0/s/257092491820/scratchpad/qa/state.json', extraHTTPHeaders: { Origin: 'http://localhost:4200' } });
  const st = require('/tmp/claude-0/s/257092491820/scratchpad/qa/state.json');
  const xsrf = (st.cookies.find(c => c.name === 'XSRF-TOKEN') || {}).value;
  const headers = { 'X-Organization-Id': '3398d0d5-2252-4b9f-8a19-2adf2013b3e0' };
  if (xsrf) headers['X-XSRF-TOKEN'] = decodeURIComponent(xsrf);
  const t0 = Date.now();
  const r = await ctx.fetch('/api/v1' + path, { method: method || 'GET', headers, data: body ? JSON.parse(body) : undefined });
  const ct = r.headers()['content-type'] || '';
  const out = ct.includes('json') ? JSON.stringify(await r.json(), null, 1) : (await r.text());
  console.log(r.status(), (Date.now() - t0) + 'ms', ct);
  console.log(out.slice(0, +(process.env.MAX || 4000)));
  await ctx.dispose();
})();
