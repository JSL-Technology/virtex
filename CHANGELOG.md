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
- CI ejecuta esa prueba de carga, con un límite de procesador y de consultas por venta y con ventas, facturas, notas de crédito y devoluciones cruzadas. `npm run measure:pos-capacity` mide cuánto venden varias instancias juntas (R-15).
- Borrador del IR-1 (personas físicas), ejercicios 2017 a 2026, con la aritmética de la plantilla oficial IR-1 Versión 2018. Formularios IR-1 2018 e IR-2 2018 archivados con su vigencia en `docs/fiscal/do-republica-dominicana/12-declaraciones/`.
- Compras electrónicas:
  - la empresa emite sus E41, E43 y E47 desde la factura de proveedor;
  - registrar una factura desde un e-CF recibido la trae completa, con líneas, tasas y proveedor;
  - retenciones propuestas con su norma, y las del régimen simplificado (RST), alquileres y servicios técnicos;
  - aprobación o rechazo comercial (ACECF) de los e-CF recibidos.
- Venta sin conexión: una caja autorizada firma y emite el e-CF en el punto de venta y lo envía al volver la conexión, dentro de las 72 horas. Se autoriza en Configuración, caja por caja.
- Contingencia declarada en la web y en la caja: comprobantes en papel, su reemplazo electrónico y el envío ordenado de lo pendiente cuando la DGII vuelve.
- Anulación de secuencias e-NCF sin usar (ANECF) desde Configuración.
- Los mensajes de la DGII se leen en el idioma de la interfaz, con el texto original al lado.
- Conservación fiscal: una empresa con comprobantes en plazo de conservación no se puede borrar, y puede descargar su archivo fiscal completo.
- Integraciones:
  - API pública `/api/v1/public` (clientes, productos y facturas) con contrato OpenAPI; CI impide romperlo;
  - claves de API con permisos, caducidad, rotación y revocación;
  - webhooks firmados, con reintentos durante 72 horas, registro y reenvío.
- Alerta cuando la pasada que transmite a la DGII deja de ejecutarse, y cuando se acaba el catálogo de montos del impuesto selectivo.
- `DB_SSL_CA` y `SIGNING_TRUSTED_CA_BUNDLE_<país>` admiten el PEM como texto, además de la ruta de su archivo. El motor de IA comprueba con `DB_SSL_CA` al servidor de la base.
- Cada versión publica también la imagen del motor de previsiones, que antes no se podía desplegar.
- La versión que corre se ve en Configuración, en los ajustes de la caja y en la métrica `virtex_build_info`.
- Publicar una versión exige etiqueta firmada, notas, y «CI required» en verde en `main` (`tools/ci/release-check.mjs`). Reglas para que nadie mueva ni borre una etiqueta de versión (`.github/rulesets/`).
- CI ejecuta la versión anterior sobre el esquema nuevo (`npm run verify:previous-version`).
- Recuperación ante desastres: procedimiento (`docs/operacion/recuperacion-ante-desastres.md`) y simulacro semanal que pierde una base en plena venta, la recupera y mide cuánto se perdió y cuánto tardó (`tools/db/recovery-drill.sh`).
- `npm run db:role-passwords` cambia las contraseñas con las que el producto entra en la base, sin escribir SQL.
- Infraestructura en AWS como código (`deploy/terraform/`), en dos regiones: base con réplica, copias inmutables durante 10 años, secretos fuera del estado, cortafuegos, alarmas y paso a la otra región. Probada con AWS simulado; **sin aplicar en ninguna cuenta**.
- Al restaurar la base, los números fiscales emitidos en los minutos perdidos se apartan y no se repiten (`npm run db:after-recovery`). La empresa los ve en Configuración y decide si los anula.

- Registro de contribuyentes de la DGII dentro del producto (ADR-0034):
  - al escribir un RNC o una cédula se ve de quién es y en qué estado está, en clientes, proveedores, ventas, compras, alta de la empresa y caja, también sin conexión;
  - se revisan de una vez los clientes y proveedores que no están activos, y se avisa cuando uno cambia;
  - los operadores de la plataforma suben el archivo publicado, en Maestros; el que cambia más de lo normal espera a una segunda persona, y se puede volver a uno anterior.
- Los e-CF de una empresa que la DGII no tiene activa se guardan en vez de enviarse, hasta que se regularice o un administrador lo autorice con un motivo.

### Cambiado
- Un RNC o una cédula que la DGII asignó con otro dígito verificador se acepta: antes se rechazaban 45 contribuyentes reales.
- Las consultas de RNC ya no salen a `api.digital.gob.do`.
- Un e-CF se valida entero antes de asignarle número. Uno rechazado, o que la DGII nunca recibió, dice «Sin validez fiscal» y tiene salida: corregirlo y emitirlo de nuevo.
- Las aprobaciones corren en el motor de procesos, que ahora es el único.
- El inventario ofrece un solo método de costo, el promedio ponderado: los demás se podían elegir y no se calculaban. El IR-2 y el IR-1 avisan a quien declara UEPS.
- La factura de proveedor calcula el impuesto por línea, con la misma aritmética en el servidor y en los clientes.
- Un e-CF se valida contra los XSD de la DGII en un hilo que conserva el esquema compilado: medio milisegundo por documento, antes unos 60 (R-15).
- Quien espera el mismo producto o la misma secuencia fiscal pasa por orden de llegada.
- Una venta de caja hace unas 100 consultas a la base, antes unas 145: los datos de la empresa, sus diarios y su período se leen una vez por transacción (R-15).

### Corregido
- Dos documentos con los mismos productos en distinto orden, o una venta a la vez que una factura, una nota de crédito o una devolución, se bloqueaban entre sí: PostgreSQL cancelaba uno y la venta se perdía con un error 409. Todos toman ahora primero la mercancía, después el número y al final los diarios (R-15).
- Una compra con un comprobante propio en papel (B11, B13 o B17) se aceptaba aunque la empresa ya emitiera e-CF y no hubiera contingencia. Ahora se ofrece emitir el electrónico.
- Un e-CF subido o recibido por correo a nombre de otra empresa se registraba como compra propia. El formulario lo advierte, y el del correo queda para que lo revise una persona.
- El XML de un e-CF se lee sin IA: llena la factura de proveedor al adjuntarlo, y el que llega por correo se registra aunque el plan no incluya IA. Su PDF queda como evidencia de la misma factura.
- El calendario de declaraciones, y otras ocho pantallas con una tabla junto a otros bloques, ya no la encogen hasta hacerla desaparecer.
- Configuración no se desplaza fuera de su marco al recorrerla con el teclado.
- En la factura impresa, cada cabecera numérica cae sobre su columna.
- La lista de facturas ya no tacha las notas de crédito vigentes.
- En una factura sin validez fiscal, «Registrar cobro» sigue disponible, pero ya no es la acción destacada: antes hay que corregirla.
- El país se lee por su nombre en ocho pantallas que mostraban su código («DO»).
- Ninguna cifra de un texto separa los miles con punto, que en República Dominicana es el signo decimal: «RD$1.000 millones» se leía como un millón.
- «Documentos recibidos» mostraba los 500 más recientes sin avisar de que había más, y las compras por registrar más antiguas no aparecían. Ahora se leen por páginas y el filtro lo aplica el servidor.
- Cuatro listas de compras decían «true» en lugar de explicar que no se pudieron cargar.
- Decidir una tarea de un proceso mientras otra persona lo cancelaba podía bloquear a las dos.
- Quince variables de configuración, como el tamaño del pool de conexiones o la duración de la sesión, se leían sin validar. Un valor imposible detiene ahora el arranque y dice cuál es.
- Declaraciones y formatos de la DGII:
  - 606, 607, 608, 609, 623 e IT-1 en la moneda de los libros, cada documento a su tasa;
  - el IT-1 separa lo aceptado de lo pendiente y deja declarar lo que solo tiene el contribuyente;
  - las casillas 29 y 31 del IT-1 suman también lo retenido este mes sobre facturas de meses anteriores, que había que sumar a mano;
  - los archivos se escriben como los escribe la herramienta oficial;
  - la dispensa de los formatos se decide antes de generar el archivo.
- URL de recepción de e-CF con el prefijo de la API repetido.
- Una respuesta 401 de la DGII renueva el token y repite la petición.
- «Hoy» se calcula en el calendario de la empresa en todas las pantallas y fechas límite.
- El estado de resultados y el balance general se prueban contra libros calculados a mano; el gasto de impuesto sobre la renta tiene su cuenta y su categoría.
- Una pestaña abierta durante un despliegue dejaba de abrir pantallas, sin decir nada. Ahora la pantalla se abre en la versión nueva.
- `boot.js` y los logos se guardaban un año en el navegador y no se actualizaban con una versión nueva. También se guardaba un año la respuesta «no existe» de un archivo que otra réplica ya tenía.
- Un cursor de paginación falsificado en la API pública daba error 500.
- Textos: nombres internos en pantalla, denominaciones oficiales de los comprobantes y rutas que se pueden seguir.
- Seguridad: ningún XML externo con DOCTYPE o entidades; ningún aviso crítico en las dependencias, ni uno sin justificar, con revisión diaria.
- Un envío a la DGII ya no se repite a ciegas cuando se perdió la respuesta: primero se consulta a la DGII.
- Una venta POS cuya respuesta se perdió ya no queda bloqueada ni se duplica al reintentarla (P-01).
- Un asiento contable cuya respuesta se perdió tampoco queda bloqueado ni se duplica al reintentarlo (P-01).
- Tarjeta «Autoridad fiscal»: nombra la autoridad (antes «—»), el historial se lee en palabras y con el formato de fecha de la empresa, y una venta de resultado desconocido muestra su motivo vigente.
- Al desplegar o retirar una réplica, la API cortaba las peticiones en curso y dejaba sin respuesta los intercambios abiertos con la DGII. Ahora deja de recibir, termina lo que tiene entre manos y cierra (`SHUTDOWN_WAIT_MS`).
- Con varias réplicas, solo la que hizo la última pasada fiscal publicaba métricas al día. Las demás repetían las viejas, y las alertas contaban cada comprobante una vez por réplica.
- **Seguridad**: detrás de un proxy, cualquiera podía elegir la dirección IP con la que se le veía enviando `X-Forwarded-For`. Con eso eludía el límite de intentos de inicio de sesión, el bloqueo por intentos y la detección de viaje imposible. `TRUST_PROXY=N` confiaba en N+1 saltos.
- Las migraciones exigían un superusuario, así que no se podía instalar en ningún PostgreSQL gestionado (RDS, Cloud SQL, Azure). Basta ahora un propietario con `CREATEROLE`, sin `BYPASSRLS`, y también puede hacer y restaurar copias con `tools/db/backup.sh`.
- Bajo carga, las ventas POS, las devoluciones y la emisión de facturas consultaban la contingencia por una segunda conexión del pool mientras tenían el turno bloqueado. Con tantas ventas simultáneas como conexiones, se bloqueaban 120 s y fallaban (P-02).
- El mismo patrón se corrigió en la lectura de clientes (cotizaciones, facturas, notas de débito, retenciones) y en el conteo de movimientos del plan de cuentas.
- Con tantas ventas POS electrónicas simultáneas como conexiones tiene el pool, la API dejaba de responder a todas las empresas: cada tarea de sellado retenía una conexión y esperaba otra (P-03). Dentro de una tarea en segundo plano, `dataSource.query`, `dataSource.manager` y `dataSource.createQueryBuilder()` usan ahora la conexión de la tarea.
- Con muchas ventas electrónicas simultáneas, cada una esperaba los 5 s completos y el ticket salía sin código de seguridad (P-04). El sello se hace ahora con la conexión de la propia venta, y la transmisión a la DGII va después, en segundo plano: a concurrencia 20, la mediana baja de 5,9 s a 2,1 s y 300 de 300 tickets salen sellados.
- Configuración fiscal → tarjeta de la autoridad: cada documento en revisión indica si es factura, venta POS o devolución POS, muestra su historial (intercambios con la autoridad y cambios de estado) y, si su resultado es desconocido, permite registrar el Track ID o autorizar el reenvío, con motivo y reautenticación, como el detalle de factura.
- `verify:load` usa comprobantes E32 firmados (rango, certificado autofirmado y endpoints de la DGII en un puerto local cerrado) y añade varios terminales simultáneos y aperturas concurrentes del mismo terminal. Antes no asignaba números fiscales, así que la comprobación de duplicados era vacía.

### Migraciones
- `1790131400000-FiscalSubmissionUnknownStatus`.
- `1790131500000-FiscalSubmissionDeliveryLedger`: su `down()` se niega a revertir si ya hay registros.
- `1790131600000-PosSaleIdempotencyKey`.
- De `1790131700000-ReturnDispensationPolicy` a `1790134400000-SchemaOwnerMaintainsEveryRow`: 29 migraciones.
- La versión anterior funciona sobre este esquema, y CI lo comprueba (`npm run verify:previous-version`): ver la tabla de compatibilidad en `docs/operacion/releases-y-reversion.md`.
