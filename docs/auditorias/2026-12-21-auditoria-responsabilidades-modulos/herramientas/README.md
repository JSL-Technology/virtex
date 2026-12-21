# Herramientas de la auditoría

Los scripts que produjeron cada medición y cada captura del informe. No contienen rutas de la
máquina donde se ejecutaron: las rutas se pasan como argumentos o con la variable de entorno
`AUDITORIA_DIR`, que por defecto es `<tmp>/auditoria-33`.

Reglas comunes:

- Python siempre con `-I` (modo aislado).
- Los guiones de TypeScript se ejecutan desde la raíz del repositorio:
  ```bash
  TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json \
    npx ts-node -r tsconfig-paths/register <guion.ts>
  ```
- Solo usan datos `QA-`. El correo va al buzón de desarrollo.

## Medición

| Script | Uso | Produce |
|---|---|---|
| `analizar_modulos.py` | `python3 -I analizar_modulos.py <repo> <boundaries-config.json> <salida.json>` | Grafo de carpetas del backend, ciclos, repositorios, escrituras, creaciones y SQL sobre tablas ajenas, tamaños y módulos globales |
| `analizar_frontend.py` | `python3 -I analizar_frontend.py <repo> <salida.json>` | Imports entre features y de la base hacia features (composición, barriles y estáticos), tamaños y recursos HTTP |
| `matriz_por_modulo.py` | `python3 -I matriz_por_modulo.py <backend.json> <frontend.json> <boundaries-config.json> <salida.md>` | `05-matriz-por-modulo.md` |

`boundaries-config.json` se exporta desde la raíz del repositorio con:

```bash
node --input-type=module -e "import * as m from './tools/verify/module-boundaries.config.mjs'; console.log(JSON.stringify({MODULE_OF_FOLDER:m.MODULE_OF_FOLDER, ALLOWED_DEPENDENCIES:m.ALLOWED_DEPENDENCIES}))" > boundaries-config.json
```

## Capturas de código

| Script | Uso |
|---|---|
| `evidencia_codigo.py` | `python3 -I evidencia_codigo.py <repo> <carpeta-del-informe> <carpeta-html> [prefijos]`. Genera una página HTML por captura. `prefijos` es una lista de prefijos numéricos separados por comas (`18,19,25`); sin ella genera todas. |
| `fotografiar-html.js` | `node fotografiar-html.js <carpeta-html> <carpeta-png>`. Fotografía cada página completa a escala 2 y bloquea toda petición que no sea `file://`. |

Las PNG se comprimen con `sharp`
(`png({ palette: true, quality: 90, effort: 10, compressionLevel: 9 })`).

## Pruebas y capturas en vivo

Necesitan la API (puerto 3000), el cliente (puerto 4200), PostgreSQL, Redis y, para las subidas,
`clamd`.

| Script | Qué hace |
|---|---|
| `seed-33.ts` | Siembra la empresa `QA-DOCS33`: carpetas, archivos (por la API real, con su análisis antivirus), una factura emitida y un miembro lector |
| `shots-33.js` | Capturas 01 a 09: repositorio, subidas EICAR (422) y con el antivirus parado (503), lector antes de H-02 y factura reimpresa. Recibe el PID de `clamd` como argumento para pararlo y reanudarlo. |
| `shots-h02-despues-33.js` | Capturas 06b y 06c, tras corregir H-02 |
| `handlebars-vivo-33.ts` | H-01 de punta a punta: arranca la aplicación completa, emite un aviso de cobro, imprime una factura y emite otro aviso. Deja los correos en el buzón de desarrollo. |
| `handlebars-global-helper.repro.ts` | La reproducción aislada de H-01 con el código real del correo y de la factura |
| `shots-correo-33.js` / `shots-correo-corregido-33.js` | Capturas 10 y 10b: los dos avisos lado a lado |
| `usuarios-borrado-33.ts` | H-07, primera parte: Pasante33 (200) y Vendedora33 (409) |
| `usuarios-borrado-2-33.ts` | H-07, segunda parte: Consultora33 (200, porque pertenece a otra empresa) y Auditora33 (400; tras quitar la evidencia, 200) |
| `shots-h07-33.js` | Capturas 30a a 30c: el borrado rechazado en la interfaz |
