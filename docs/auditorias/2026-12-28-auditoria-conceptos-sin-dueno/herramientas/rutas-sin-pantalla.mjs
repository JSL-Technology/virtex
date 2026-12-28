/**
 * Rutas del servidor que no llama ninguna pantalla: ni el cliente web ni la caja.
 *   node rutas-sin-pantalla.mjs [salida.json]            (desde la raíz del repositorio)
 *
 * Lee las rutas y las llamadas con las piezas de `verify:wire-contracts`: el compilador resuelve la dirección de cada llamada, también
 * la que se arma por partes. Se apartan las que llama otro: la API pública, Stripe, la DGII, el navegador (imágenes, SSO), la
 * infraestructura y el portal del cliente. Lo que queda es una función sin puerta.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { readApiRoutes } from '../../../../tools/verify/support/api-routes.mjs';
import { openClient } from '../../../../tools/verify/support/client-program.mjs';

const raiz = process.cwd();
const ts = createRequire(path.join(raiz, 'package.json'))('typescript');
const { endpoints, matchEndpoint } = readApiRoutes(raiz, ts);
const llamadas = new Set();
for (const app of ['apps/core/client-web', 'apps/pos']) {
  for (const llamada of openClient(raiz, ts, app).httpCalls())
    for (const url of llamada.urls) for (const ruta of matchEndpoint(llamada.verb, url)) llamadas.add(ruta);
}
const DE_OTRO = [
  [/public-api|\/public\//, 'API pública'],
  [/webhook|inbound-mail.*receiv|stripe/i, 'aviso de otro sistema'],
  [/regimes\/|dgii|receptor/i, 'autoridad fiscal'],
  [/health|metrics|control-plane|platform/i, 'infraestructura y plataforma'],
  [/mcp|oauth|sso|desktop|passkey|webauthn/i, 'protocolo de identidad'],
  [/customer-portal|supplier-portal/, 'portal de terceros'],
  [/storage-objects/, 'archivo que pide el navegador'],
  // Las llama el cliente con una dirección que solo existe al ejecutarse.
  [/\/choices$/, 'campo de elegir registros (`RecordChoices`)'],
  [/^\/auth\/(google|microsoft)|well-known/, 'navegación del navegador'],
  [/^\/ai\/copilot\/conversations\/:id\/messages$/, 'respuesta en flujo, con `fetch`'],
];
const modulos = new Map();
for (const ruta of endpoints) {
  const modulo = ruta.file.split('/src/app/')[1].split('/')[0];
  const cuenta = modulos.get(modulo) ?? { rutas: 0, llamadas: 0, deOtro: 0, sin: [] };
  cuenta.rutas += 1;
  if (llamadas.has(ruta)) cuenta.llamadas += 1;
  else if (DE_OTRO.some(([forma]) => forma.test(ruta.file) || forma.test(ruta.path))) cuenta.deOtro += 1;
  else cuenta.sin.push(`${ruta.verb} ${ruta.path}  ${ruta.file.split('/src/app/')[1]}:${ruta.line}`);
  modulos.set(modulo, cuenta);
}
const todas = [...modulos.values()];
const suma = (campo) => todas.reduce((total, uno) => total + (Array.isArray(uno[campo]) ? uno[campo].length : uno[campo]), 0);
console.log(`rutas: ${suma('rutas')}; las llama una pantalla: ${suma('llamadas')}; las llama otro: ${suma('deOtro')}; nadie: ${suma('sin')}`);
for (const [modulo, cuenta] of [...modulos].sort()) {
  if (!cuenta.sin.length) continue;
  console.log(`${modulo}: ${cuenta.sin.length} de ${cuenta.rutas}`);
  for (const linea of cuenta.sin) console.log('  ' + linea);
}
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(modulos), null, 1));
