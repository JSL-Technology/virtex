await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/my-profile', { waitUntil: 'networkidle' });
await p.waitForTimeout(1200);
await p.getByRole('dialog').getByText('Perfil de la empresa', { exact: true }).click();
await p.waitForTimeout(2000);
console.log(p.url());
await shot(p, '06-perfil-empresa');
const main = p.locator('[role=dialog] main, [role=dialog] .settings-content, [role=dialog] section').first();
const txt = await p.getByRole('dialog').innerText();
console.log(txt.slice(0, 3000));
