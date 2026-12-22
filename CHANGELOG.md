# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/). Versionado: [SemVer](https://semver.org/lang/es/); política en `docs/operacion/releases-y-reversion.md`.

No se ha publicado ninguna versión: el repositorio no tiene etiquetas `v*`.

## [Sin publicar]

### Añadido
- Facturación electrónica:
  - estado `UNKNOWN` para un envío cuyo resultado no se conoce;
  - registro de intentos de envío (`fiscal_submission_attempts`) e historial de transiciones (`fiscal_submission_transitions`), solo de inserción;
  - conciliación manual con verificación reforzada: registrar el Track ID, autorizar el reenvío.
- Métrica `fiscal_submission_attempts_stale_open`; alertas `FiscalOutcomeUnknown`, `FiscalOutcomeUnknownBacklog` y `FiscalAttemptsLeftOpen`; runbook `docs/operacion/conciliacion-fiscal-unknown.md`.
- Protocolo de certificación e-CF ejecutable por el titular: `tools/dgii/protocolo-certificacion.ts`.
- Verificador de las reglas de `main`: `npm run verify:governance` y el workflow `governance.yml`.
- Prueba de carga y concurrencia de POS y asientos: `tools/verify/load-pos-ledger.ts`.
- Borrador del IR-1 (personas físicas), ejercicios 2017 a 2026, con la aritmética de la plantilla oficial IR-1 Versión 2018. Formularios IR-1 2018 e IR-2 2018 archivados con su vigencia en `docs/fiscal/do-republica-dominicana/12-declaraciones/`.

### Corregido
- Un envío a la DGII ya no se repite a ciegas cuando se perdió la respuesta: primero se consulta a la DGII.
- Una venta POS cuya respuesta se perdió ya no queda bloqueada ni se duplica al reintentarla (P-01).
- Un asiento contable cuya respuesta se perdió tampoco queda bloqueado ni se duplica al reintentarlo (P-01).
- Tarjeta «Autoridad fiscal»: nombra la autoridad (antes «—»), el historial se lee en palabras y con el formato de fecha de la empresa, y una venta de resultado desconocido muestra su motivo vigente.
- Bajo carga, las ventas POS, las devoluciones y la emisión de facturas consultaban la contingencia por una segunda conexión del pool mientras tenían el turno bloqueado. Con tantas ventas simultáneas como conexiones, se bloqueaban 120 s y fallaban (P-02).
- El mismo patrón se corrigió en la lectura de clientes (cotizaciones, facturas, notas de débito, retenciones) y en el conteo de movimientos del plan de cuentas.
- Con tantas ventas POS electrónicas simultáneas como conexiones tiene el pool, la API dejaba de responder a todas las empresas: cada tarea de sellado retenía una conexión y esperaba otra (P-03). Dentro de una tarea en segundo plano, `dataSource.query`, `dataSource.manager` y `dataSource.createQueryBuilder()` usan ahora la conexión de la tarea.
- Con muchas ventas electrónicas simultáneas, cada una esperaba los 5 s completos y el ticket salía sin código de seguridad (P-04). El sello se hace ahora con la conexión de la propia venta, y la transmisión a la DGII va después, en segundo plano: a concurrencia 20, la mediana baja de 5,9 s a 2,1 s y 300 de 300 tickets salen sellados.
- Configuración fiscal → tarjeta de la autoridad: cada documento en revisión indica si es factura, venta POS o devolución POS, muestra su historial (intercambios con la autoridad y cambios de estado) y, si su resultado es desconocido, permite registrar el Track ID o autorizar el reenvío, con motivo y reautenticación, como el detalle de factura.
- Alta pagada: cuando el webhook de Stripe y el navegador coincidían, la llamada que perdía cancelaba la suscripción de la cuenta recién creada. Lo mismo hacía una entrega de Stripe repetida días después.
- Alta pagada: si la cuenta no se podía crear, la devolución no llegaba a pedirse y el correo decía que sí. Ahora se pide, y se reintenta mientras Stripe no responda; el correo sale cuando el cobro ya está deshecho.
- Alta pagada: un fallo pasajero de la base ya no anula el alta. El evento queda sin procesar y Stripe lo entrega de nuevo.
- `verify:load` usa comprobantes E32 firmados (rango, certificado autofirmado y endpoints de la DGII en un puerto local cerrado) y añade varios terminales simultáneos y aperturas concurrentes del mismo terminal. Antes no asignaba números fiscales, así que la comprobación de duplicados era vacía.

### Migraciones
- `1790131400000-FiscalSubmissionUnknownStatus`.
- `1790131500000-FiscalSubmissionDeliveryLedger`: su `down()` se niega a revertir si ya hay registros.
- `1790131600000-PosSaleIdempotencyKey`.
- `1790131700000-PendingRegistrationChargeUndone`.
- La imagen anterior funciona sobre este esquema: ver la tabla de compatibilidad en `docs/operacion/releases-y-reversion.md`.
