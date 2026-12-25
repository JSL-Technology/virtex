# Registro de lo probado y lo pendiente

Auditoría QA de la facturación electrónica (e-CF) · commit auditado `de0f62de` · entorno local, `EXTERNAL_EFFECTS=none`, sin transmitir nada a la DGII · del 23 al 25/12/2026.

**Estado: terminada.** 152 casos: 149 ejecutados y 3 no. 45 hallazgos: 1 crítico, 13 altos, 21 medios y 10 bajos. El resultado está en [INFORME.md](INFORME.md) y en [INFORME.pdf](INFORME.pdf), con el mismo contenido.

## Etapas

| Etapa | Estado | Qué se hizo |
|---|---|---|
| 0. Entorno | Hecho | PostgreSQL 16, Redis, 301 migraciones, API (3000), portal (4200), POS (4300), certificados de prueba |
| 1. Configuración inicial | Hecho | RNC, perfil, 6 certificados (1 correcto y 5 negativos), rangos válidos, vencidos, superpuestos, agotados, de otra serie y de 11 dígitos, relevo de rango, paso a producción (dos veces) |
| 2. Emisión por tipo | Hecho | E31, E32, E33, E34, E41, E43, E44, E45, E46 y E47 emitidos; entrega gratuita; fechas pasadas y futuras |
| 3. Cálculos | Hecho | 18 %, 16 %, 0 %, exento, descuentos, ISC, CDT, propina, USD, retenciones, redondeo |
| 4. Documento | Hecho | XSD (xmllint), firma (xmlsec1), código de seguridad, QR, PDF y ticket |
| 5. Notas | Hecho | Parcial, total, excesiva, repetida, más de 30 días, USD, ISC, retención, corrección, rebaja |
| 6. Ciclo de vida | Hecho | Estados sembrados, reenvío, Track ID, reemisión, anulación, contingencia, anulación de números, archivo |
| 7. Recepción | Hecho | Válido, duplicado, firma mala, otro RNC, XML malicioso, comentarios, aprobación y rechazo |
| 8. POS | Hecho | Venta, pago mixto, crédito fiscal, devolución, reimpresión, cierre, sin conexión, respuesta perdida, simultáneas |
| 9. Robustez | Hecho | Doble clic, respuesta perdida, recarga, dos pestañas, sesión vencida, caída real de la API con 15 emisiones en vuelo, rango de 3 números con 6 ventas a la vez |
| 10. Seguridad | Hecho | 29 rutas contra otra empresa, 24 acciones por perfil, secretos en respuestas y registros, CSRF, límites del receptor, validaciones saltadas por la API |
| 11. Experiencia de uso | Hecho | Observaciones de cada etapa, pantalla de 390 px, factura solo con teclado, axe-core en 11 pantallas y el POS, textos sin traducir |
| 12. Calidad técnica y pruebas automatizadas | Hecho | `verify:ecf`, `verify:invoicing`, `verify:load`, ESLint y 1,855 pruebas jest del área, sin fallos; lectura del código detrás de cada hallazgo |
| 13. Contraste con auditorías previas | Hecho | Se leyeron al final, a propósito: 37 hallazgos nuevos, 5 reaparecen y 3 ya se conocían |
| 14. Informe y PDF | Hecho | Nueve secciones; revisión visual de todas las páginas, los enlaces y las capturas |

## Lo que no se pudo ejecutar

| Caso | Qué lo impidió | Qué haría falta |
|---|---|---|
| CP-6.16 · Enviar a la DGII, recibir Track ID y consultar el estado | No se transmitió nada, por indicación tuya | Tu autorización y credenciales de TesteCF |
| CP-6.17 · Reintentos y consultas automáticas | El bloqueo de salidas los detiene. Solo se leyó el código | Un ambiente de la DGII |
| CP-8.17 · Imprimir en una impresora térmica | No hay impresora en el entorno | El equipo real |

La sección 9 del informe reúne lo que depende de la respuesta de la DGII.

## Incidencias del entorno

- **24/12, 09:30 UTC.** El contenedor se reinició. La base de datos se conservó, se volvieron a levantar las aplicaciones y las pruebas siguieron con los mismos datos.
- **Primera ejecución de `verify:invoicing`.** Falló por el rol de base de datos que elegí (`virtex_app`), no por el producto. Con el rol que espera la prueba terminó sin fallos.

## Archivos de esta carpeta

| Archivo | Contenido |
|---|---|
| `INFORME.md` | El informe |
| `INFORME.pdf` | El mismo informe, con las capturas incrustadas y enlaces a las originales |
| `evidencias/` | Capturas completas. El número indica la etapa: `C8-…` son del POS |
| `evidencias/recortes/` | Recortes y composiciones que se ven en el informe |
