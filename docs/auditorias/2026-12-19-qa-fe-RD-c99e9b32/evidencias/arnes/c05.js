await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/my-profile', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
const modal = p.locator('[role=dialog]').first();
const items = await modal.locator('aside a, aside button, nav a, nav button').allInnerTexts();
console.log(JSON.stringify(items.map(t => t.trim().replace(/\s+/g,' ')).filter(Boolean)));
const heads = await modal.locator('aside h2, aside h3, aside h4, aside .section-title, nav h3, nav h4').allInnerTexts();
console.log(JSON.stringify(heads));
