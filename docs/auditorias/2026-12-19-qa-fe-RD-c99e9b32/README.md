# QA en ejecución de facturación electrónica y obligaciones fiscales RD sobre `c99e9b32` (19-dic-2026)

- **Informe:** [INFORME.md](INFORME.md): copia archivada de la revisión 50 del documento publicado, con sus 77 figuras enlazadas a `evidencias/capturas/`.
- **Resultado:** 5.8/10 y clasificación «MVP EN DESARROLLO», con hallazgos QA-01 a QA-28. QA-08 y QA-09 se consolidaron en otros hallazgos.
- **Auditoría que esta QA repite en ejecución:** [`../2026-12-18-auditoria-integral-fe-RD-c99e9b32/`](../2026-12-18-auditoria-integral-fe-RD-c99e9b32/).
- **Montaje:** API, web y POS levantados en local sobre una base PostgreSQL propia (`virtex_qa`).
- **Autoridad fiscal:** un **simulador local de la DGII**, no la DGII. Ningún resultado de esta QA es una respuesta real de la DGII. El simulador valida contra los XSD oficiales y verifica la firma, como lo haría ella.

Toda la evidencia de la QA está en `evidencias/`. Se verifica con `cd evidencias && sha256sum -c SHA256SUMS.txt`.

## Contenido de `evidencias/`

| Carpeta o archivo | Qué es |
| --- | --- |
| `INDICE-FIGURAS.md` | Cada figura del informe con su captura y su pie, y la lista de las capturas sin figura |
| `capturas/` | Las 171 capturas originales en PNG, tomadas con Playwright y Chromium sobre la web y el POS. 77 son figuras del informe |
| `arnes/` | El arnés de QA que operó la aplicación como un usuario: `lib.cjs` y `step.cjs` abren una sesión del navegador por paso; `cNN.js` son los pasos; `pos*.cjs`, el POS; `rNN.js`, las repeticiones finales. Incluye además `render*.cjs`, que convierte los archivos descargados en imágenes con las líneas en cuestión resaltadas; `qr.cjs`, que lee el QR del PDF; `gen-recv.ts`, que genera los e-CF de un proveedor para el receptor; `dgii_sim.py`, el simulador; y `routes.txt`, las 922 rutas que registró la API |
| `resultados-de-pasos/` | El JSON que dejó cada paso: respuestas de la API observadas, errores y URL |
| `simulador-dgii/` | `requests.jsonl` registra cada llamada que la API hizo al simulador, con su resultado. `recibidos/` guarda cada documento que la API le envió: semillas firmadas, e-CF y la anulación. `control.json` fija los escenarios (rechazo, caída, 401) y `state.json` es su estado final |
| `descargas/` | Lo que la aplicación entregó al usuario: los PDF y XML de E310000000001 y E310000000006, los archivos de los formatos 606, 607, 608 y 609 y los borradores del IT-1, IR-17, IR-2 y anticipo del ISR (`returns/`), el volcado de los asientos y de la consola, y la prueba del receptor |
| `receptor/` | El e-CF de un proveedor recibido por la empresa, el ARECF firmado que respondió y, en `tamper/`, los documentos manipulados con que se probó el rechazo: firma alterada, XML mal formado y XXE/DOCTYPE |
| `verificacion-firma/` | El e-CF y el certificado con que se verificó la firma fuera del producto |
| `certificados/` | El certificado público de «otra empresa», usado para probar el rechazo de un certificado ajeno (figura 4) |
| `base-de-datos/` | `consultas.sql` y su salida, `estado-final-virtex_qa.txt`: el estado final de los 19 e-CF con intentos, mensajes, transiciones, contingencias, eventos, rangos, comprobantes recibidos y formatos generados. Sostiene QA-05, QA-19 y QA-25 |
| `logs/` | Los logs de la API, la web, el POS y el simulador durante las pruebas, y la salida de cada paso (`sNN.out`) |
| `entorno/api.env.redactado` | Las variables con que se levantó la API. Las contraseñas están redactadas; las de la base son las mismas de `.github/workflows/ci.yml` |

### Lo que no se archivó y por qué

- **Las claves privadas y los PKCS#12** de los certificados de prueba de la QA: el vencido, el de otro RNC y el válido. Son autofirmados y desechables. Para reproducir, se vuelven a generar con OpenSSL o se usan los de `tools/fixtures/signing-certificates/`.
- **El estado de sesión del navegador** (`state.json` y `pos-state.json` del arnés): son cookies con *refresh tokens* de la sesión de prueba.
- **La contraseña del usuario de desarrollo** que creó la semilla: se redactó en todos los archivos. Los scripts la leen de la variable `QA_SEED_PASSWORD`.
- **Las copias reducidas de las capturas** (`thumbs/`, `v/`), que solo sirvieron para revisarlas, y los archivos que se usaron para montar el documento (lotes de subida, identificadores de bloques).
- **Datos personales.** Se omitió la firma con el nombre de la persona que encargó el informe, porque este repositorio es público.

## Cómo reproducir

1. Haz checkout de `c99e9b32`, crea `virtex_qa` y corre las migraciones. Levanta la API con las variables de `entorno/api.env.redactado`, poniendo tus propias contraseñas.
2. Levanta el simulador: `python3 -I evidencias/arnes/dgii_sim.py 8090 <carpeta>`. Luego apunta `EINVOICE_DO_BASE_URL` y `EINVOICE_DO_CONSUMO_BASE_URL` a él.
3. Levanta la web y el POS, define `QA_SEED_PASSWORD` y ejecuta cada paso con `node evidencias/arnes/step.cjs <nombre> evidencias/arnes/cNN.js`. Las rutas absolutas dentro de los scripts apuntan a la carpeta de trabajo de la sesión original; ajústalas a la tuya.
