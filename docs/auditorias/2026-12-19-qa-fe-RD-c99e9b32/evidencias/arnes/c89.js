await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/new?fromReceived=74e89e94-7908-40a4-b531-19f9921cdd3d', { waitUntil: 'domcontentloaded' });
let seen = [];
for (let i = 0; i < 15; i++) { await p.waitForTimeout(400); const t = await p.locator('[role=alert], [role=status]').allInnerTexts().catch(() => []); for (const x of t) if (x && !/Periodo 2026-12/.test(x) && !seen.includes(x)) seen.push(x); if (i === 6) await shot(p, '73c-recibido-no-encontrado-dgii'); }
console.log('TOASTS', JSON.stringify(seen).slice(0, 1500));
const banner = await p.locator('#main-content .banner-warning, #main-content [role=alert], #main-content .alert').allInnerTexts().catch(() => []); console.log('BANNERS', JSON.stringify(banner).slice(0, 800));
