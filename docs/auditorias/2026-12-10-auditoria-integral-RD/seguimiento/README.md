# Seguimiento de la auditoría integral RD (2026-12-10)

Rama: `claude/software-audit-dominican-republic-usb7d0`. Estado de cada hallazgo crítico tras los cambios de código.

| Hallazgo | Estado | Commit | Qué se hizo / qué falta |
|---|---|---|---|
| C-01 / C-02 / C-10 | **Resuelto** (C-10 parcial) | `1700756f` | Constructor e-CF conforme al XSD de los 10 tipos, catálogos oficiales y `verify:ecf` honesto. Detalle en [`fase-1/`](fase-1/README.md). |
| CI en rojo | **Corregido en código; resultado remoto sin confirmar** | `48301121` | Timestamp de migración duplicado (impedía `migration:run` y causaba todos los fallos «relation does not exist»), decorador `@InModule`, import mal escrito, tokens de diseño, justificaciones de rutas, advisories (`unzipper`, `tar`, `css-what`) y una supresión de CodeQL sin uso. Localmente: migraciones desde cero, `verify:rls`, `verify:boot`, `verify:upgrade-path` en verde. No se vio una ejecución de Actions sobre esta rama. |
| C-05 ANECF | **Resuelto** | `b65b9df0` | Estructura `ANECF` del XSD (encabezado con total, detalle por tipo con rangos). ACECF y ANECF se validan contra el XSD antes de firmar; `verify:ecf` los firma y valida. |
| C-03 RFCE | **Resuelto** | `3823547f` | E32 por debajo de RD$250 000: resumen RFCE al host `fc.dgii.gov.do` (`recepcionfc`), consulta `consultarfce`, QR `ConsultaTimbreFC` de 4 parámetros. Rutas oficiales de la *Descripción Técnica* para los tres ambientes. El E32 completo se conserva para el envío posterior que exige la norma. |
| C-04 Receptor | **Resuelto** (autenticación opcional no implementada) | `1e7a83d9` | `POST …/fe/recepcion/api/ecf` devuelve ARECF firmado (motivos 1–4: esquema, firma, duplicado, RNC comprador); `POST …/fe/aprobacioncomercial/api/ecf` recibe ACECF. Tabla `received_fiscal_documents` con RLS. Consulta `GET einvoicing/received`. |
| C-07 Ley 30-26 / NG 02-2026 | **Resuelto** (citas a confirmar con Gaceta Oficial) | `e1e01cec` | Retención de ISR a personas físicas por servicios: 10 % hasta 30-jun-2026, 15 % desde 1-jul-2026. NG 02-2026: sin cambio de comportamiento, porque la retención de ITBIS entre empresas de la NG 02-05 nunca se aplicó automáticamente. |
| C-08 Salario mínimo cotizable | **Falso positivo de la auditoría** | — | La migración `1789390000000` ya tenía RD$23 223 desde 1-feb-2026. Errata en `INFORME.md`. |
| C-06 e-CF en el POS | **Resuelto** (sin nota de crédito ni contingencia desde la caja) | `eef589b4` | La caja emite E32 cuando hay rango e-NCF vigente (B02 solo sin él), comprueba certificado y transmisión antes de gastar el número, y deja el envío en el outbox con la venta. El e-CF se construye desde la propia venta con el mismo adaptador DGII (sin duplicar asientos ni el 607), con cada forma de pago. Una venta con e-CF ya no se anula desde la caja: requiere E34. |
| Ley 30-26: escala ISR asalariados 2027 | **Resuelto** (cifras a confirmar con Gaceta / Aviso 10-26) | `44ca2c8a` | Exento RD$480 000; 15/20/25 %; nuevo 27 % sobre RD$4 800 000; desde 1-ene-2027. Prueba que cruza el cambio de año con los datos sembrados. |
| Formato 609 | **Resuelto** | `5ac5a778` | Reescrito con los 13 campos de la herramienta oficial de la DGII (antes 5, ilegibles por la herramienta). Tres datos nuevos en la factura de proveedor del exterior; códigos de país de la propia herramienta; rechazo con los campos que faltan. |
| C-09 Certificación DGII | **No se resuelve con código** | — | Ver abajo. |

## C-06: lo que falta

- Nota de crédito electrónica (E34) desde la caja, para revertir una venta con e-CF.
- Modo sin conexión de la caja (numeración reservada por terminal y envío diferido; contingencia de 72 h).
- Mostrar en el ticket el código de seguridad y el QR (hoy quedan en el envío fiscal, no en la reimpresión).
- Comprador con RNC en caja (E31): la caja no captura RNC, así que siempre emite consumo.

## C-09: certificación

Requiere el RNC del contribuyente, su certificado digital real, el portal de certificación de la DGII y el set de
pruebas que la DGII asigna (TesteCF → CerteCF → declaración jurada). Es un proceso administrativo con interacción
humana; el código deja el producto listo para empezarlo, pero ninguna prueba local lo sustituye.

## Otros pendientes detectados

- Autenticación opcional del receptor (`/fe/autenticacion/api/semilla` y `validacioncertificado`).
- Convertir un e-CF recibido aceptado en factura de proveedor (cuentas por pagar).
- Confirmar en Gaceta Oficial las citas de la Ley 30-26 (art. 17, escala 2027) y del Decreto 293-11 (régimen ITBIS 100 %).
- Ley 30-26, resto: la retención del 15 % a pagos al exterior por software, publicidad en línea y almacenamiento (art. 305-2) se introduce a mano en la factura; ISR 30 % transitorio, anticipos y depreciación acelerada no modelados.
- Confirmar que CI queda en verde en la próxima ejecución sobre `main` o un PR.
