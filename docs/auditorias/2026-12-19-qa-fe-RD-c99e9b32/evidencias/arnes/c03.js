await p.goto('http://localhost:4200/e/virtex-dev/overview', { waitUntil: 'networkidle' });
await p.getByText('Dev User').click();
await p.waitForTimeout(600);
await shot(p, '03-menu-usuario');
const items = await p.locator('[role=menu] [role=menuitem], .cdk-overlay-pane button, .cdk-overlay-pane a').allInnerTexts();
console.log(JSON.stringify(items.map(t => t.trim()).filter(Boolean)));
