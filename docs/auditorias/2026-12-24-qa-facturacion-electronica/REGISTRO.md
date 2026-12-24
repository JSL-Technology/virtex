# Registro de lo probado y lo pendiente

Auditoría QA de la facturación electrónica (e-CF) · commit auditado `de0f62de` · entorno local, `EXTERNAL_EFFECTS=none`, sin transmitir nada a la DGII.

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
| 12. Calidad técnica y pruebas automatizadas | Pruebas hechas; lectura de código en curso | `verify:ecf`, `verify:invoicing`, `verify:load` y 1,855 pruebas jest del área, todas en verde |
| 13. Contraste con auditorías previas | Pendiente | Se hace al final, a propósito |
| 14. Informe y PDF | Pendiente | |
