# Auditoría integral de facturación electrónica RD sobre `c99e9b32` (18-dic-2026)

- **Informe:** [INFORME.md](INFORME.md): copia archivada de la revisión 70 del documento publicado.
- **Resultado:** 6.7/10 y clasificación «MVP EN DESARROLLO», con 24 riesgos (R-01 a R-24).
- **Objeto auditado:** rama `main`, commit `c99e9b32`, con la normativa vigente al 9-dic-2026.
- **Auditoría que la continúa:** la QA en ejecución, en [`../2026-12-19-qa-fe-RD-c99e9b32/`](../2026-12-19-qa-fe-RD-c99e9b32/).

Aquí está toda la evidencia que el informe usó y que no estaba en el repositorio. Lo que ya estaba
(las normas, los XSD y las herramientas oficiales de la DGII en `docs/fiscal/do-republica-dominicana/`)
no se duplica: el informe cita esas rutas. La integridad se comprueba con
`cd evidencias && sha256sum -c SHA256SUMS.txt`.

## Contenido de `evidencias/`

| Carpeta o archivo | Qué es | Qué sostiene en el informe |
| --- | --- | --- |
| `instruccion-de-la-auditoria.txt` | El encargo de la auditoría, tal como se recibió | Alcance, criterios y formato del informe |
| `verificaciones/` | La salida de los `npm run verify:*` ejecutados sobre `c99e9b32`, entre ellos `verify:ecf`, `verify:invoicing`, `verify:purchasing`, `verify:security`, `verify:rls`, `verify:rls-runtime`, `verify:tenancy`, `verify:ledger`, `verify:journal-api`, `verify:fixed-assets`, `verify:markets`, `verify:money-rounding` y `verify:numeric-transformers` | «Metodología», «Auditoría técnica» y «Matriz de evidencias» |
| `pruebas/` | La instalación (`npm-ci.log`), las migraciones sobre una base vacía (`migrate.log`) y las corridas de Jest del backend con PostgreSQL y Redis | Las 3,098 pruebas del backend y las de e-CF citadas |
| `dependencias/npm-audit.json` | `npm audit --json` del árbol instalado | R-20 (avisos moderados) |
| `carga/` | El escenario de carga (`carga.json`) y su salida (`verify-load.out`) | R-15: son mediciones locales de un proceso, no de producción |
| `ecf-generados/` | 14 e-CF (los 10 tipos, variantes en USD, propina, retención y un RFCE) firmados con el código del producto y un certificado autofirmado de prueba, más el informe de la verificación independiente (XSD con libxml2, firma con otra biblioteca y totales recalculados) | «Auditoría de facturación electrónica» |
| `scripts/` | El generador de esos e-CF (`gen-ecf.ts`), el verificador independiente (`check_ecf.py`) y los scripts de depuración de la firma | Reproducción de lo anterior |
| `macros-formatos-dgii/` | El código VBA extraído de las herramientas oficiales de los formatos 606, 607, 608, 609 y 623, guardadas en `docs/fiscal/do-republica-dominicana/10-formatos-envio/` | La comparación campo a campo de los formatos (R-10) |
| `normativa-texto/` | El texto que se extrajo de las normas del expediente para citarlas: Código Tributario, Ley 30-26 (OCR propio), NG 01-20, 02-05, 02-26, 05-19, 10-18 y 10-21, avisos, formatos XML, instructivos y documentación técnica | Las citas normativas. El documento legal es el PDF del expediente; el `.txt` solo sirve para buscar |
| `graficos/` | Los dos gráficos del informe, notas por área y hoja de ruta, en PNG, SVG y HTML, con sus fuentes JSX y el script que los dibujó | «Resumen ejecutivo» y «Roadmap de correcciones por fases» |
| `FUENTES-WEB.md` | Las páginas y búsquedas web consultadas, con fecha, resultado y dónde quedó cada copia | La sección «Fuentes» |

### Lo que no se archivó y por qué

- **Extracciones vacías.** Estos PDF del expediente son escaneos sin capa de texto, así que la extracción salió vacía y no aporta nada: `Ley32-23_facturacion-electronica.pdf`, `Decreto587-24.pdf` y `Aviso14-26.pdf`. Los PDF siguen en `docs/fiscal/do-republica-dominicana/07-marco-legal/`.
- **Borradores del propio informe.** Las copias intermedias del documento (`doc_rev68`) quedan sustituidas por `INFORME.md`.
- **Datos personales.** Se omitió la firma con el nombre de la persona que encargó el informe, porque este repositorio es público.

## Cómo reproducir

1. Haz checkout de `c99e9b32`, ejecuta `npm ci` y levanta PostgreSQL 16 y Redis, como en `docker-compose.test.yml`.
2. Corre las migraciones y luego cada `npm run verify:*` de `verificaciones/`, comparando la salida.
3. Ejecuta `npx ts-node evidencias/scripts/gen-ecf.ts` y `python3 -I evidencias/scripts/check_ecf.py`. Usan los certificados de prueba de `tools/fixtures/signing-certificates/`. Las rutas absolutas dentro de los scripts apuntan a la carpeta de trabajo de la sesión original; ajústalas a la tuya.
