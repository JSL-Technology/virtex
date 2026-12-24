# Auditoría integral de Virtex: preparación técnica, fiscal, contable y comercial (República Dominicana)

18 de diciembre de 2026 · Copia archivada del informe publicado en Claude Docs (revisión 70), exportada el 19 de diciembre de 2026. La versión viva está en https://claude.ai/artifact/FX9ocUrKYXpJQyMyEF4SKj (acceso restringido al propietario). Las imágenes y los archivos citados están en `evidencias/`.

## Resumen ejecutivo

Virtex tiene un motor de facturación electrónica técnicamente sólido, pero hoy no está listo para venderse como software de facturación electrónica en República Dominicana. Ningún e-CF ha completado un intercambio real con la DGII y la contingencia no tiene pantalla. Además, tres tipos de comprobante (E41, E43 y E47) no tienen flujo de emisión. **Clasificación: MVP EN DESARROLLO (avanzado). Calificación global: 6.7 de 10.**

La auditoría revisó el código de `main` (commit `c99e9b32`, 14 de diciembre de 2026) contra la normativa vigente al 9 de diciembre de 2026. Se ejecutaron 3,098 pruebas con PostgreSQL y Redis y se validaron 14 comprobantes con herramientas independientes del producto.

| # | Pregunta | Respuesta |
| --- | --- | --- |
| 1 | ¿Qué tan desarrollado está realmente? | Mucho: 245,605 líneas de backend en 77 módulos, 272 migraciones y 3,098 pruebas con base de datos que pasan. Es un ERP multiempresa, no un prototipo. |
| 2 | ¿Qué tan completo está? | Cubre facturación con NCF serie B y e-CF, contabilidad, CxC, CxP, inventario, POS, nómina y formatos DGII. Faltan la emisión de E41, E43 y E47, la pantalla de contingencia, el RST y la percepción de ITBIS. |
| 3 | ¿Qué tan robusto y maduro es? | El código es robusto: la partida doble se impone en la base de datos y la cola fiscal reconcilia antes de reenviar. El producto es inmaduro: sin versiones publicadas, `main` sin protección y sin operación real. |
| 4 | ¿Qué tan seguro es? | Buen diseño: aislamiento por empresa con RLS verificado, certificados cifrados con AES-256-GCM, CSRF y CSP. No hay pentest externo, hay 51 avisos moderados en dependencias y el repositorio es público. |
| 5 | ¿Puede escalar como SaaS? | La arquitectura lo permite: multiempresa, colas, bloqueos entre réplicas y concurrencia acotada. No hay prueba de carga en infraestructura de producción. |
| 6 | ¿Está adaptado fiscalmente a RD? | Sí, en profundidad: ITBIS 18/16/0, ISC, propina legal, retenciones con fechas de la Ley 30-26 y la NG 02-26. Quedan huecos puntuales: RST, percepción de ITBIS y retención de alquileres a personas físicas. |
| 7 | ¿Cumple las exigencias actuales de la DGII? | Cumple lo verificable sin la DGII: XML válido contra los XSD oficiales, firma conforme y reglas de contingencia del instructivo, aunque sin pantalla para declararla. El cumplimiento real no es verificable hasta que la DGII acepte comprobantes. |
| 8 | ¿Está preparado para generar los formularios fiscales? | Genera 606, 607, 608, 609 y 623 con la estructura de las herramientas oficiales, y borradores de IT-1, IR-17, IR-3, IR-1, IR-2 y anticipos. Ningún archivo ha pasado la prevalidación de la DGII. |
| 9 | ¿Está preparado para facturación electrónica? | En lo técnico sí para 7 de 10 tipos (31, 32, 33, 34, 44, 45 y 46) y el RFCE. Falta probar la transmisión real y crear los flujos E41, E43 y E47. |
| 10 | ¿Puede operar como emisor electrónico? | Técnicamente casi: faltan la pantalla de contingencia y la venta electrónica sin conexión en el POS. Legalmente, cada empresa usuaria debe certificarse ante la DGII con este software, y antes hace falta un intercambio exitoso en TesteCF. |
| 11 | ¿Puede operar como proveedor de servicios FE? | No. Además de la autorización de la NG 10-21, le faltan servicios mínimos (E41, E43, E47), niveles de servicio, mesa de ayuda y conservación garantizada ante la baja de un cliente. |
| 12 | ¿Está listo para venderse en RD? | No como facturación electrónica. Puede ofrecerse en piloto controlado como sistema contable con NCF serie B a contribuyentes aún no obligados al e-CF. |
| 13 | ¿Qué impide su comercialización? | Transmisión a la DGII sin probar, contingencia sin pantalla, tres tipos de e-CF sin flujo, ningún proceso de versiones y formatos sin prevalidar. |
| 14 | ¿Qué debe corregirse primero? | Proteger `main` y publicar versiones; completar un intercambio en TesteCF; dar pantalla a la contingencia; crear los flujos E41, E43 y E47; reenviar en orden cronológico tras una contingencia. |
| 15 | ¿Cuál es su calificación global? | 6.7 de 10, media de 19 áreas calificables; el rendimiento queda como no verificable. |

![Notas por área de la auditoría](evidencias/graficos/notas.png)

*Chart: Cuatro áreas puntúan 5 o menos, bajo la media global de 6.7 (matriz de puntuaciones de este informe · 20 áreas, nota de 1 a 10)*

Las notas más bajas miden la madurez, la operación y la venta del producto, no su motor fiscal; cada nota se justifica en la sección Matriz de puntuaciones.

**Diagnóstico final.** La calidad del núcleo fiscal y contable está por encima de lo habitual en un producto sin clientes: lo que falta no es rehacer, sino probar contra la DGII, completar tres flujos y la contingencia, y profesionalizar la entrega. Con la Fase 1 del roadmap cumplida, el producto puede pasar a COMERCIALIZABLE CON LIMITACIONES.

## Alcance y limitaciones

La auditoría cubre el código, la base de datos, las pruebas y la documentación del repositorio. No cubre la operación real con la DGII ni una prueba de penetración.

**Alcance**

- Repositorio `jsl-technology/virtex`, rama `main` en el commit `c99e9b32` del 14 de diciembre de 2026. La rama de trabajo de esta auditoría es idéntica a `main`.
- Backend NestJS (`apps/backend/api`), aplicación POS (`apps/pos`), plantillas de impresión, 272 migraciones y los scripts `verify:*`.
- Expediente oficial archivado en `docs/fiscal/do-republica-dominicana/`: 141 documentos con su hash SHA-256 en `INDICE-CONTROL-DOCUMENTAL.csv`.
- Auditorías previas de `docs/auditorias/`, usadas solo como contraste y nunca como evidencia.
- Normativa vigente al 9 de diciembre de 2026, contrastada con dgii.gov.do y con prensa cuando hizo falta.

**Exclusiones pedidas por el cliente**

- Trámites administrativos: certificación como emisor o como proveedor, autorización de la DGII y compra del certificado digital. Se mencionan solo cuando condicionan la operación legal.

**Limitaciones**

- Sin certificado digital real ni credenciales: no se transmitió a TesteCF, CerteCF ni producción. Las respuestas reales de la DGII quedan como no verificables.
- Sin pentest, sin pruebas en la infraestructura de producción y sin pruebas de interfaz de extremo a extremo.
- Módulos no auditados a fondo: IA, manufactura, proyectos, HCM, BI y la aplicación de escritorio Electron.
- Las dependencias de la aplicación de escritorio no se instalaron; por eso fallan aquí 4 pruebas de su política de seguridad.
- La configuración de protección de ramas de GitHub respondió 403; se usaron el indicador `protected` de la rama y el resultado del flujo Gobernanza.
- La Ley 32-23, el Decreto 587-24 y el Aviso 14-26 no tienen capa de texto en el repositorio; sus artículos se tomaron de los instructivos que los citan.
- El código auditado es del 14 de diciembre, posterior a la fecha de corte: se evalúa el código tal como está frente a la normativa del 9 de diciembre.

La auditoría no modificó código ni subió cambios al repositorio.

## Metodología

Cada conclusión descansa en una de cinco clases de evidencia, citada con su ruta o fuente en la matriz de evidencias. Las afirmaciones de documentos internos y auditorías previas se trataron como hipótesis a verificar.

1. **Lectura del código y la configuración**: servicios, entidades, migraciones, plantillas de impresión y flujos de CI.
2. **Ejecución local**: PostgreSQL 16 y Redis en el contenedor de la auditoría, las 272 migraciones sobre una base vacía, pruebas unitarias y de integración, scripts `verify:*` y `npm audit`.
3. **Verificación independiente del e-CF**: un generador propio produjo 14 documentos (los 10 tipos, variantes y un RFCE) con el código del producto y un certificado autofirmado. Se validaron con libxml2 contra los XSD oficiales, se verificó la firma con otra biblioteca criptográfica y se recalcularon los totales con las tolerancias de la DGII.
4. **Contraste con las herramientas oficiales**: se extrajeron las macros VBA de las plantillas 606, 607 y 608 de la DGII y se comparó su cabecera y orden de campos con los generadores del producto.
5. **Investigación normativa**: expediente oficial del repositorio, verificación en línea y prensa para comunicados. La NG 02-2026 descargada de dgii.gov.do es idéntica, por SHA-256, a la copia del repositorio.

**Estados de implementación** usados en las matrices: Completa y verificable · Parcial · Documentada sin evidencia · Implementada sin pruebas suficientes · Con errores o limitaciones · Inexistente · No verificable.

**Escala de puntuación**: 1-2 inexistente o muy deficiente · 3-4 implementación muy limitada · 5-6 parcial, con carencias importantes · 7-8 buen nivel, con mejoras pendientes · 9 muy alto, con detalles menores · 10 plenamente demostrado con evidencia suficiente. Un área sin evidencia suficiente queda como No verificable.

**Gravedad de los riesgos**: CRÍTICO impide operar legal, segura o funcionalmente en algo esencial · ALTO puede causar incumplimientos, pérdidas o fallos importantes · MEDIO es una deficiencia relevante con alternativa o mitigación · BAJO es una mejora sin impacto inmediato.

## Inventario de módulos verificados

El backend suma 77 módulos, 245,605 líneas de TypeScript y 466 archivos de prueba. La tabla cubre los módulos que sostienen la facturación, la contabilidad y los impuestos. Las cifras salen del commit `c99e9b32` y excluyen los archivos de prueba.

| Módulo | Función | Líneas | Archivos de prueba | Estado | Evidencia o limitación |
| --- | --- | --- | --- | --- | --- |
| `database` | Migraciones, RLS, invariantes del mayor, retención fiscal | 27,517 | 6 | Completa y verificable | 272 migraciones aplicadas en una base vacía; `verify:rls` y `verify:rls-runtime` pasan |
| `einvoicing` | e-CF: XML, firma, envío, receptor, contingencia, ANECF | 21,059 | 48 | Parcial | XML válido y firma verificada por separado; envío a la DGII nunca probado; E41, E43 y E47 sin flujo de emisión |
| `auth` | Sesión, MFA, WebAuthn, SSO, step-up, bloqueo por intentos | 16,145 | 42 | Completa y verificable | Contraseñas con Argon2; secretos JWT y CSRF obligatorios fuera de desarrollo |
| `procurement` e `inventory` | Compras y kárdex | 11,016 | 13 | Completa y verificable | `verify:purchasing` pasa: mayor y kárdex cuadran |
| `pos` y app POS | Punto de venta, turnos, devoluciones | 10,844 | 17 | Con errores o limitaciones | No firma e-CF sin conexión; mediana de 2.3 s por venta con 20 ventas simultáneas |
| `fixed-assets` | Activos, depreciación contable y fiscal | 9,415 | 11 | Completa y verificable | `verify:fixed-assets` pasa |
| `invoices` | Facturas de venta, representación impresa, anulación | 8,460 | 18 | Completa y verificable | `verify:invoicing` pasa; un e-CF solo se anula con nota de crédito |
| `journal-entries` | Asientos y diario | 7,652 | 17 | Completa y verificable | 300 asientos simultáneos cuadran, sin números repetidos |
| `accounts-payable` | Cuentas por pagar y facturas de proveedor | 7,052 | 11 | Parcial | Registra NCF de terceros; no emite E41, E43 ni E47 |
| `accounting` | Períodos, cierre, revaluación cambiaria | 6,411 | 10 | Completa y verificable | `verify:ledger` pasa: cierre y revaluación |
| `markets/do` | Impuestos, retenciones, plan de cuentas, formatos DGII y TSS | 5,634 | 11 | Parcial | 606 y 607 coinciden con las macros oficiales; faltan IR-18, RST y percepción |
| `saas` y `payment` | Planes, cuotas, suscripciones | 4,749 | 12 | Parcial | Cobro solo con Stripe; sin pasarelas locales |
| `payroll` | Nómina, archivos TSS, IR-3 | 4,671 | 11 | Implementada sin pruebas suficientes | Archivos SUIR según el instructivo de la TSS; no contrastados con una muestra oficial |
| `reconciliation` | Conciliación bancaria | 4,431 | 7 | Completa y verificable | Importa CSV, OFX y camt.053; pruebas pasan |
| `chart-of-accounts` | Plan de cuentas jerárquico | 3,537 | 10 | Completa y verificable | Pruebas unitarias y de integración pasan |
| `audit` | Bitácora de cambios y accesos | 1,715 | 5 | Completa y verificable | Cada cambio a un documento financiero deja una fila en la misma transacción |
| `financial-reporting` | Balance, resultados, comprobación, flujo de efectivo | 1,518 | 1 | Implementada sin pruebas suficientes | Solo el flujo de efectivo (NIC 7) tiene pruebas propias |
| Otros 58 módulos y 18 países de `markets` | ERP ampliado, IA, infraestructura | 101,155 | 225 | No verificable | Fuera del foco; no evaluados a fondo |
| `client-web` (Angular 20) | Interfaz web | 137,127 | 277 | No verificable | No se ejecutó en un navegador en esta auditoría |
| `desktop` (Electron) | Aplicación de escritorio | 1,525 | 5 | No verificable | Sus pruebas no corrieron por dependencias ausentes aquí; su publicación del 14-dic falló |
| `ai-engine` (Python) | Motor de IA | 4,733 | 8 | No verificable | Fuera del alcance |

En esta auditoría corrieron 3,098 pruebas de 291 suites, con PostgreSQL y Redis, sobre 34 módulos. Ninguna falló.

## Auditoría funcional por módulo

Ventas, compras, inventario, contabilidad y activos funcionan de punta a punta en las pruebas. Los huecos funcionales que afectan la facturación son tres: la contingencia no tiene pantalla, el POS no firma sin conexión y no se emiten e-CF de compras ni de gastos.

| Área | Estado | Qué existe (verificado en código o pruebas) | Qué falta o limita | Integración |
| --- | --- | --- | --- | --- |
| Facturación de ventas | Completa y verificable | Facturas, notas de crédito y débito; plantilla con QR, código de seguridad y leyenda de contingencia; un e-CF solo se anula con nota de crédito | El envío a la DGII nunca se probó de punta a punta | Asienta en el mayor; alimenta CxC, 607 y e-CF |
| Contingencia e-CF | Con errores o limitaciones | Declaración total o parcial, máximo de 15 días, sustitución en 30 días, reenvío en 72 horas; bloquea el papel fuera de una declaración | Ni la web ni el POS llaman a `einvoicing/contingencies`; el error pide «registra la contingencia» y no hay pantalla para hacerlo | Sin declaración, el servidor rechaza las ventas de papel del POS |
| Punto de venta | Con errores o limitaciones | Turnos, ventas, devoluciones, varias cajas; idempotencia probada con 300 ventas simultáneas | No firma e-CF sin conexión; usa B02 preimpresos, que exigen una contingencia declarada | Descuenta el kárdex, asienta y emite E32 |
| Cotizaciones, ventas y CRM | Implementada sin pruebas suficientes | Prospectos, oportunidades, cotizaciones que pasan a factura, casos, portal de clientes, cobranza | Solo 3 archivos de prueba en `sales`; no se evaluó a fondo | La cotización genera la factura |
| Clientes y cuentas por cobrar | Completa y verificable | Clientes, contactos, grupos, cobros, antigüedad de saldos; RNC con dígito verificador y cédula con Luhn | — | Los cobros asientan y saldan facturas |
| Proveedores y cuentas por pagar | Parcial | Proveedores, cuentas bancarias, facturas con NCF de terceros, pagos, retenciones | No emite E41, E43 ni E47, aunque su XML existe | Alimenta 606, 609, IR-17 y 623 |
| Compras | Completa y verificable | Órdenes, recepciones y facturas de proveedor | — | `verify:purchasing`: mayor y kárdex cuadran |
| Inventario, almacenes y productos | Completa y verificable | Productos y servicios, categorías, listas de precios, almacenes, ubicaciones, transferencias, ajustes, costo de aterrizaje | El WMS tiene un solo archivo de prueba | Ventas y compras mueven el kárdex |
| Bancos y tesorería | Completa y verificable | Bancos, cuentas, transferencias, métodos de pago; conciliación con CSV, OFX y camt.053 | Sin conexión directa con bancos dominicanos | Concilia contra el mayor |
| Contabilidad | Completa y verificable | Plan de cuentas, asientos, diario, mayor, períodos, cierre, revaluación, dimensiones, presupuestos, consolidación | Consolidación e intercompañía con pocas pruebas | Un solo motor de asientos para todos los módulos |
| Impuestos y formularios | Parcial | ITBIS, ISR y retenciones con vigencias; 606, 607, 608, 609, 623, IR-1, IR-2, IR-3, anticipos | Faltan IR-18, RST y percepción; IT-1 e IR-17 son borradores; ningún formato prevalidado por la DGII | Lee facturas, compras, nómina y activos |
| Nómina | Implementada sin pruebas suficientes | Conceptos, corridas, volantes, AFP, SFS, SRL, INFOTEP, ISR de asalariados, IR-3, archivos SUIR | Archivos SUIR no contrastados con una muestra oficial de la TSS | La corrida asienta en el mayor |
| Recursos humanos | Parcial | Empleados, departamentos, compensación | Solo esas tres entidades | Alimenta la nómina |
| Activos fijos | Completa y verificable | Altas, depreciación contable y fiscal (categorías 1 a 3 y acelerada de la Ley 30-26), bajas, conciliación con el mayor | — | `verify:fixed-assets` pasa |
| Reportes y tableros | Implementada sin pruebas suficientes | Balance, resultados, comprobación, flujo de efectivo, antigüedad, tablero, BI de ventas, reportes analíticos con SQL saneado | Balance y resultados sin pruebas propias | Leen el mayor |
| Gestión documental | Implementada sin pruebas suficientes | Carpetas y archivos, adjuntos de facturas de proveedor | Un solo archivo de prueba en `documents` | Adjuntos ligados a documentos fiscales |
| Usuarios, roles y permisos | Completa y verificable | Invitaciones, roles, autorización por ruta financiera, MFA, passkeys, SSO, acceso por sucursal | — | Guardas comunes a todo el API |
| Empresa, sucursales y multiempresa | Completa y verificable | Empresa, sucursales, marca, formato regional, filiales, un usuario en varias empresas, aislamiento por RLS; alta guiada en seis pasos | El alta guiada no se ejecutó en un navegador | `verify:tenancy` y `verify:rls` pasan |
| SaaS, planes y licencias | Parcial | Planes, cuotas, derechos por plan, historial de suscripción, cobro con Stripe | Sin pasarelas locales como Azul o CardNet | Restringe funciones por plan |
| Integraciones y APIs | Parcial | API REST `api/v1`, OpenAPI solo en desarrollo, servidor MCP con OAuth, importación y exportación, correo entrante | Sin claves de API para terceros; los webhooks salientes se retiraron por no estar conectados | — |

**Funciones desconectadas.** La API de contingencia existe sin pantalla, y los constructores XML de E41, E43 y E47 existen sin flujo que los use. Esta es la contradicción funcional más relevante para la facturación.

**Posible duplicidad.** Conviven dos motores de flujo: `workflows`, para aprobaciones, y `workflow-engine`, genérico. Conviene decidir cuál es el canónico.

## Auditoría técnica

La base de datos y la arquitectura son lo más sólido del producto. La debilidad técnica está en la entrega: `main` sin protección, la gobernanza fallando a diario y ninguna versión publicada.

| Aspecto | Hallazgo | Evidencia |
| --- | --- | --- |
| Arquitectura | Monorepo Nx con NestJS 11 sobre Fastify, Angular 20, POS en Angular y Electron. Cada régimen fiscal es un adaptador por país y cada mercado, un paquete | `einvoicing/regimes/do`, `markets/do` |
| Esquema | 272 migraciones aplican sobre una base vacía. RLS en 199 tablas con un rol sin `BYPASSRLS` | `verify:rls`, `verify:rls-runtime` |
| Invariantes contables | La base rechaza asientos descuadrados con un trigger diferido; un asiento contabilizado no se edita ni se borra | `1789000000000-LedgerInvariants.ts` |
| Retención fiscal | Triggers impiden borrar registros fiscales durante 10 años. La baja de un inquilino aún los borra en cascada, salvo que se active `virtex.fiscal_retention_tenant` | `1790080000000-FiscalRecordRetention.ts` |
| Precisión monetaria | 333 columnas numéricas con transformador verificado; redondeo monetario verificado | `verify:numeric-transformers`, `verify:money-rounding` |
| Concurrencia | 25 solicitudes con la misma clave crean una venta y las otras 24 reciben 409; 5 aperturas simultáneas dejan un solo turno; tras una caída, el reintento devuelve la misma venta | `verify:load` |
| Trabajos programados | El reconciliador corre cada 5 minutos con candado exclusivo, presupuesto de 4.5 minutos y 4 inquilinos en paralelo, máximo 16 | `fiscal-submission.reconciler.ts` |
| Integración DGII | Reutiliza el token, aplica backoff acotado y consulta el estado del servicio antes de vaciar la cola. El reenvío ordena por próximo intento, no por fecha de emisión, y no verifica los primeros antes de seguir | `fiscal-submission.service.ts`, `findDue` |
| Transacciones | La anulación de rangos (ANECF) mantiene abierta la transacción y el candado del rango durante la llamada HTTP a la DGII | `dgii-document-events.service.ts`, `voidRange` |
| Calidad del código | Código tipado que cita la base legal de cada regla; 466 archivos de prueba en el backend. Quedan comentarios desactualizados, como el de `taxes.ts` sobre el texto de la Ley 30-26 | `markets/do/taxes.ts` |
| Dependencias | `npm audit --omit=dev`: 51 avisos moderados, 0 altos, 0 críticos. La política de cadena de suministro pasa 35 de 35 controles | `verify:supply-chain-policy` |
| Observabilidad | Métricas Prometheus y 12 alertas fiscales, entre ellas envíos atascados, resultado desconocido y certificado por vencer. Los registros ocultan cookies y token CSRF | `deploy/monitoring/fiscal-alerts.yml` |
| Contenedores | Dockerfiles multietapa con usuario sin privilegios y healthcheck. No hay manifiestos de despliegue de producción | `apps/backend/api/Dockerfile` |
| Entrega y gobierno | CI con PostgreSQL, pruebas de RLS y CodeQL. Pero `main` no está protegida, el ruleset no está aplicado, Governance falla a diario desde el 15-dic y no hay releases ni tags | API de GitHub; `docs/operacion/gobierno-de-main.md` |

**Rendimiento medido en local.** Las cifras salen de un solo proceso con `fastify.inject`, con PostgreSQL y Redis en el mismo contenedor. Sirven para comparar, no para dimensionar producción.

| Escenario | Solicitudes | Concurrencia | Por segundo | p50 (ms) | p95 (ms) | p99 (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| Ventas POS en una caja | 300 | 20 | 8.1 | 2,284 | 3,882 | 4,769 |
| Ventas POS en cuatro cajas | 300 | 20 | 9.5 | 1,720 | 4,222 | 6,666 |
| Asientos contables | 300 | 20 | 25.1 | 648 | 1,794 | 2,944 |
| Misma clave de idempotencia | 25 | 25 | 103.9 | 39 | 47 | 240 |

Las 600 ventas se aceptaron sin números fiscales repetidos y con el kárdex exacto. Cuatro cajas apenas superan a una, así que el cuello de botella no es el turno de caja; su causa no se identificó.

**Escalabilidad.** Las sesiones viajan en cookies y los trabajos programados toman un candado, lo que permite varias instancias de la API. No se probó con varias instancias, réplicas de lectura ni volumen de producción.

## Auditoría de seguridad (referencia OWASP Top 10 2021)

Los controles de aplicación son buenos en las diez categorías de OWASP; el riesgo de seguridad mayor está fuera del código: `main` acepta cambios sin revisión y nunca hubo una prueba de penetración.

| Categoría | Control encontrado | Brecha o riesgo | Evidencia |
| --- | --- | --- | --- |
| A01 Control de acceso | RLS por empresa verificada en la base y a través de la API; autorización por ruta financiera; acceso por sucursal | Sin prueba de penetración externa | `verify:rls-runtime`, `finance-route-authorization.spec.ts` |
| A02 Criptografía | Certificados de firma cifrados con AES-256-GCM, claves de datos envueltas por KMS o scrypt y rotación de llavero; contraseñas con Argon2 | Con clave local, la protección depende de un secreto del entorno | `certificate-vault.service.ts` |
| A03 Inyección | Consultas parametrizadas con TypeORM; el SQL dinámico de reportes pasa por `sanitizeColumnName` y `quoteLiteral`; XML leído con @xmldom/xmldom, que no resuelve entidades externas | El receptor no rechaza `DOCTYPE` de forma explícita | `analytical-reporting.service.ts`, `dgii-receptor.service.ts` |
| A04 Diseño inseguro | Idempotencia, step-up para operaciones sensibles, candados en secuencias fiscales | — | `verify:load` |
| A05 Configuración | Helmet con CSP, CORS por lista, Swagger solo en desarrollo y con autenticación básica; secretos JWT y CSRF obligatorios fuera de desarrollo; limitador con Redis obligatorio | Límite de cuerpo de 10 MB en todas las rutas | `main.ts`, `auth.config.ts`, `app.module.ts` |
| A06 Componentes | Dependabot, CodeQL y política de cadena de suministro | 51 avisos moderados en dependencias transitivas | `npm audit --omit=dev` |
| A07 Autenticación | MFA, WebAuthn, SSO y step-up; 5 intentos por minuto en rutas de acceso y bloqueo tras 5 fallos | — | `auth/auth.config.ts` |
| A08 Integridad | Verificación de cadena de suministro en CI | `main` sin protección ni ruleset: quien tenga escritura publica sin revisión; no hay versiones firmadas | API de GitHub |
| A09 Registro y monitoreo | Cada cambio financiero deja una fila en la misma transacción; registro de accesos; 12 alertas fiscales | — | `audit/financial-audit.subscriber.ts` |
| A10 SSRF | Guardas de URL en acciones de flujo y extensiones; las URL de receptores salen del directorio de la DGII | — | `workflow-engine/actions/builtin-actions.ts` |

**Exposición del repositorio.** El repositorio es público, no tiene archivo de licencia y publica auditorías internas con detalle de debilidades. Eso facilita el trabajo de un atacante y deja sin definir los derechos de uso del código.

**Fuera del alcance.** No se hizo análisis dinámico (DAST) ni prueba de penetración. Tampoco se evaluó el cumplimiento de la Ley 172-13 de protección de datos personales.

## Auditoría fiscal dominicana

Los cinco formatos de envío (606, 607, 608, 609 y 623) reproducen campo por campo las macros oficiales de la DGII, y las tasas de la Ley 30-26 están fechadas. Faltan el RST, la percepción de ITBIS en aduanas y una regla para alquileres a personas físicas. Ningún archivo se ha presentado todavía a la DGII.

**Impuestos y retenciones**

| Impuesto | Implementación | Base normativa | Estado | Brecha |
| --- | --- | --- | --- | --- |
| ITBIS | 18 %, 16 % y exento; régimen especial (E44) | Código Tributario, título III; Reglamento 293-11 | Completa y verificable | — |
| ISC | Tabla I del formato e-CF: porcentuales 002 a 005 y específicos 006 a 022, con el monto vigente en la fecha de emisión | Formato e-CF v1.0 | Completa y verificable | Los montos específicos se ajustan por inflación y hay que mantenerlos |
| Retención de ITBIS | Regímenes de la NG 02-05 y 30 % del Estado; sin retención a emisores electrónicos personas jurídicas desde el 16-sep-2026 | NG 02-05; NG 02-2026 | Completa y verificable | — |
| ISR retenido a residentes | Servicios de personas físicas: 10 % hasta el 30-jun-2026 y 15 % desde el 1-jul-2026; el 5 % del Estado se dispensa a beneficiarios electrónicos | Ley 30-26, art. 309; Ley 32-23, art. 34; Decreto 587-24, art. 44 | Parcial | Alquileres a personas físicas (15 %, pago único y definitivo) sin régimen propio |
| ISR de pagos al exterior | 27 %; 15 % para regalías y servicios digitales desde el 1-jul-2026; 30 % en 2026–2028 para pagos de más de RD$1,000 millones | Ley 30-26, arts. 305-1, 305-2 y 297 párrafo II | Completa y verificable | — |
| ISR de sociedades | 27 %; 30 % transitorio en 2026–2028 para ingresos de RD$1,000 millones o más | Ley 30-26, art. 297 párrafo II | Completa y verificable | — |
| Anticipos | Desde el ejercicio 2027: umbral de tasa efectiva de 1.5 %, escala 50/30/20 para pequeños; micro y agropecuarios exentos | Ley 30-26, art. 314 | Completa y verificable | — |
| Depreciación fiscal | Categorías 1 (5 %), 2 (25 %) y 3 (15 % sobre saldo decreciente), más la acelerada | Código Tributario, art. 287; Ley 30-26, art. 24 | Completa y verificable | — |
| Notas de crédito y débito | Referencia obligatoria al comprobante; E34 con `IndicadorNotaCredito` | Formato e-CF v1.0 | Completa y verificable | — |
| RST | No existe | Régimen Simplificado de Tributación | Inexistente | El producto no sirve a contribuyentes del RST |
| Percepción de ITBIS en aduanas | No existe | Ley 30-26, art. 354-1 | Inexistente | El importador registra a mano lo percibido |

**Formularios y formatos de envío**

| Formulario | Qué genera | Contraste con la estructura oficial | Estado | Brecha |
| --- | --- | --- | --- | --- |
| 606 Compras | Archivo de 23 campos; rechaza RNC ausente, notas de crédito sin factura y compras sin clasificar | Mismo orden de campos que la macro oficial; el producto escribe dos decimales y la macro el valor de la celda | Completa y verificable | Nunca recibido ni prevalidado por la DGII |
| 607 Ventas | Archivo de 23 casillas; el consumo menor de RD$250,000 va resumido | Mismo orden que la macro oficial | Completa y verificable | La dispensa a emisores 100 % electrónicos se apoya en comunicados, no en una norma |
| 608 Anulados | Comprobantes de papel anulados, códigos 01 a 10 | Igual a la macro oficial: NCF, fecha y tipo | Completa y verificable | Los e-CF no van aquí: se anulan con nota de crédito o ANECF |
| 609 Pagos al exterior | 13 campos por pago | Igual a la macro `Formato609-NG-7-18` v2018.5.0 | Completa y verificable | No se emite el E47 de esos pagos |
| 623 Retenciones del Estado | Archivo posicional | Igual a la macro v1.5.1 | Completa y verificable | — |
| IT-1 | Borrador casilla por casilla con Anexo A, que se teclea en la OFV | Numeración del instructivo IT-1 2020, edición de julio de 2026 | Parcial | Deja vacías las casillas que no puede derivar |
| IR-17 | Borrador de las casillas 1 a 37 con los anexos IR-9 y R9C, que se teclea en la OFV | Plantilla «IR-17 versión 2026» | Implementada sin pruebas suficientes | No se recalculó contra la plantilla oficial |
| IR-3 | Cifras por volante para conciliar; la DGII genera el IR-3 desde la TSS | Instructivo de envío del IR-3 (22-jul-2026) | Implementada sin pruebas suficientes | Depende de archivos SUIR no contrastados |
| IR-1 | Borrador para persona física con negocio, con gastos educativos de la Ley 179-09 | Plantilla IR-1 2018, vigente según el índice documental | Implementada sin pruebas suficientes | No se recalculó contra la plantilla oficial |
| IR-2 | Borrador de sociedades desde los libros del ejercicio | Plantilla IR-2 versión 2026 | Implementada sin pruebas suficientes | No se recalculó contra la plantilla oficial |
| IR-18 | No existe | Es la declaración del asalariado para deducir gastos educativos | No aplica | La presenta el empleado, no la empresa |
| IR-13 | No existe | — | No verificable | No se confirmó si sigue exigible al agente de retención |

La DGII aclaró en septiembre de 2025 que el IR-18 «corresponde únicamente a aquellos que perciben ingresos por concepto de salarios» ([consulta DGII](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202025/Septiembre/Consulta%2023-Declaraci%C3%B3n%20IR-18.pdf)). Por eso su ausencia no es una brecha del ERP.

La dispensa del 607 y el 608 para emisores 100 % electrónicos se apoya en declaraciones de la DGII del 2-dic-2026 ([Listín Diario](https://listindiario.com/economia/20261202/nuevos-plazos-facturacion-electronica-seran-anunciados-primer-trimestre-2027_932330.html)). Si la DGII la formaliza de otro modo, el producto deberá ajustarse.

## Auditoría contable

La contabilidad es de nivel profesional: la propia base de datos protege el mayor y todos los módulos asientan por un mismo motor. Las debilidades son menores: estados financieros sin pruebas propias y métodos de costo declarados que no existen.

| Requisito | Estado | Evidencia | Observación |
| --- | --- | --- | --- |
| Plan de cuentas | Completa y verificable | Plan jerárquico con paquete dominicano: AFP, SFS, SRL, INFOTEP y propina legal | Pruebas de jerarquía con base de datos pasan |
| Asientos automáticos | Completa y verificable | Facturas, POS, compras, nómina, depreciación y revaluación asientan solos | `verify:invoicing` y `verify:purchasing` lo comprueban de punta a punta |
| Diario y mayor | Completa y verificable | Diario, mayor, plantillas, asientos recurrentes e importación por lotes | — |
| Integridad del mayor | Completa y verificable | La base exige débito igual a crédito por asiento y libro; prohíbe editar o borrar asientos contabilizados; la corrección es por reverso | 300 asientos simultáneos: 0 descuadrados y 0 números repetidos |
| Balance de comprobación, resultados y balance general | Implementada sin pruebas suficientes | Endpoints en `financial-reporting.controller.ts` | Sin pruebas propias; se apoyan en las del mayor |
| Flujo de efectivo | Completa y verificable | Conforme a NIC 7: flujos brutos, transacciones no monetarias, efecto cambiario | Pruebas propias pasan |
| Períodos y cierre | Completa y verificable | Cierre de período y de ejercicio | `verify:ledger` pasa |
| Moneda extranjera | Completa y verificable | Revaluación cambiaria; libros con moneda propia; fuentes de tasa oficial | `verify:ledger` pasa |
| Cuentas por cobrar y por pagar | Completa y verificable | Antigüedad de saldos; cobros y pagos asientan y saldan documentos | — |
| Conciliación bancaria | Completa y verificable | Importa CSV, OFX y camt.053 y casa movimientos contra el mayor | — |
| Activos fijos | Completa y verificable | Depreciación contable y fiscal separadas; conciliación del auxiliar con el mayor | `verify:fixed-assets` pasa |
| Inventario y costos | Con errores o limitaciones | El kárdex cuadra con el mayor; costo promedio ponderado móvil | FIFO, LIFO y estándar existen en el enum `CostingMethod` sin implementación ni forma de elegirlos |
| Integración con facturación e impuestos | Completa y verificable | Los formatos fiscales leen los mismos documentos que se asientan | — |
| Trazabilidad y auditoría de cambios | Completa y verificable | Cada asiento cita su documento; cada cambio financiero deja una fila de auditoría en la misma transacción | — |
| Consolidación e intercompañía | Implementada sin pruebas suficientes | Corridas de consolidación, mapeos y transacciones intercompañía | 2 y 1 archivos de prueba |
| Ajuste por inflación | No verificable | Existen pantalla y servicio | No se evaluó en esta auditoría |

El flujo de efectivo sigue la NIC 7. No se verificó la presentación completa de los estados bajo NIIF para PYMES.

## Auditoría de facturación electrónica (e-CF, Ley 32-23)

Lo que depende del software está bien hecho: 14 de 14 comprobantes de prueba validan contra los XSD oficiales y su firma se verifica con una herramienta independiente. Lo que depende de la DGII no está probado: autenticación con un certificado real, envío, TrackID y aceptación.

**Tipos de comprobante.** Se generaron 14 archivos con el propio código y se revisaron con lxml y una verificación de firma escrita aparte. Los 14 pasan el XSD v1.0, la firma RSA-SHA256 con C14N inclusiva y las cuentas, dentro de las tolerancias de la DGII.

| Tipo | Escenarios generados | Emisión desde el producto | Nota |
| --- | --- | --- | --- |
| E31 Crédito fiscal | Con retención, mixto, con propina en USD | Completa y verificable | Facturación |
| E32 Consumo | Anónimo, mayor de RD$250,000 y su RFCE | Completa y verificable | Facturación y POS; exige comprador desde RD$250,000 |
| E33 Nota de débito | Débito | Completa y verificable | Referencia obligatoria |
| E34 Nota de crédito | Crédito a 45 días | Completa y verificable | También devoluciones del POS |
| E41 Compras | Compra a un proveedor informal | Inexistente | El XML existe; ningún flujo lo emite |
| E43 Gastos menores | Gasto menor | Inexistente | El XML existe; ningún flujo lo emite |
| E44 Régimen especial | Zona franca | Completa y verificable | Facturación |
| E45 Gubernamental | Venta al Estado | Completa y verificable | Facturación |
| E46 Exportaciones | Exportación en USD | Completa y verificable | Exige comprador extranjero |
| E47 Pagos al exterior | Pago a no residente | Inexistente | El XML existe; ningún flujo lo emite |

**Ciclo de vida y servicios de la DGII**

| Requisito | Implementación | Estado | Evidencia |
| --- | --- | --- | --- |
| Autenticación por semilla y token | Semilla, `validarsemilla` y token reutilizado; recuerda los rechazos | Implementada sin pruebas suficientes | Nunca probada con un certificado real; el intento previo en TesteCF paró en `validarsemilla` con código 400 y un certificado autofirmado |
| Firma XMLDSig | RSA-SHA256, C14N inclusiva, firma envuelta, `URI=""` | Completa y verificable | Verificación independiente de los 14 archivos |
| Código de seguridad y QR | Seis primeros caracteres del `SignatureValue`; QR a ConsultaTimbre y ConsultaTimbreFC | Completa y verificable | `einvoicing/fiscal-qr.ts` |
| Representación impresa | QR de 34 mm en la factura y de 26 mm en el ticket, código de seguridad, fecha de firma, leyenda de contingencia | Completa y verificable | `invoice-document.hbs`, `apps/pos/src/app/domain/receipt.ts` |
| Envío y TrackID | Recepción, consulta por TrackID, estado desconocido sin reenvío a ciegas, `secuenciaUtilizada` | Implementada sin pruebas suficientes | Sin ningún TrackID real obtenido |
| RFCE | Resumen firmado de los E32 menores de RD$250,000 | Completa y verificable | Archivo válido; envío no probado |
| Receptor: ARECF y ACECF | Endpoints `/fe/recepcion/api/ecf`, `/fe/aprobacioncomercial/api/ecf` y `/fe/autenticacion/api/semilla`; valida XSD y firma del acuse | Implementada sin pruebas suficientes | No probado con un emisor real |
| Entrega a otro contribuyente | Directorio de la DGII en caché (6 h si existe, 1 h si no); hasta 10 intentos; decide por el Estado del ARECF | Implementada sin pruebas suficientes | `dgii-counterparty-delivery.service.ts` |
| Anulación de secuencias (ANECF) | XSD, firma y envío; cierra los números solo cuando la DGII acepta | Completa y verificable | `verify:ecf` |
| Reintentos y cola | Consultas de 2 a 240 minutos, máximo 20 y 72 horas; 12 errores antes de revisión manual | Con errores o limitaciones | El reenvío no sigue el orden de emisión |
| Estándares de comportamiento (06-nov-2026) | Reutiliza el token, backoff con tope y consulta el estado del servicio antes de vaciar la cola | Parcial | Faltan el orden cronológico y verificar los primeros envíos antes de seguir |
| Conservación por 10 años | Triggers que impiden borrar registros fiscales | Con errores o limitaciones | La baja de un inquilino los borra en cascada por defecto |
| Certificado de firma | Bóveda AES-256-GCM con KMS, rotación y alerta de vencimiento | Completa y verificable | `certificate-vault.service.ts` |

**Detalles menores.** Las consultas de estado y la anulación de rangos se construyen también para CerteCF, aunque la documentación solo las lista para TesteCF y producción. El constructor pone `FechaHoraFirma` a las 00:00:00 si nadie la fija, aunque el adaptador siempre la fija. `IndicadorMontoGravado` sale siempre en 0.

## Evaluación como emisor electrónico

Como emisor de ventas (E31 a E34 y E44 a E46), Virtex está técnicamente listo para entrar al ambiente de pruebas de la DGII, pero no para producción. Antes de producción falta probar el envío real, dar pantalla a la contingencia y resolver el POS sin conexión.

| Requisito del emisor | Estado | Evidencia | Pendiente |
| --- | --- | --- | --- |
| Generar los e-CF de venta | Completa y verificable | 10 escenarios de venta válidos en XSD, firma y cuentas | — |
| Emitir E41, E43 y E47 cuando el negocio los necesite | Inexistente | Solo el constructor XML | Flujo en compras y cuentas por pagar |
| Firmar con el certificado del contribuyente | Completa y verificable | Firma verificada de forma independiente; bóveda cifrada | — |
| Autenticarse y transmitir a la DGII | Implementada sin pruebas suficientes | Código completo; ningún TrackID real | Probar en TesteCF con un certificado válido |
| Recibir e-CF de proveedores y responder ARECF y ACECF | Implementada sin pruebas suficientes | Endpoints y validación de acuses | Probar con un emisor real |
| Representación impresa con QR | Completa y verificable | Factura y ticket con QR, código de seguridad y fecha de firma | — |
| Resumen RFCE de consumos menores | Completa y verificable | Archivo válido | Probar el envío |
| Contingencia por imposibilidad técnica | Con errores o limitaciones | Reglas de 15 y 30 días en el servidor | Pantalla para declarar, cerrar y sustituir |
| Venta sin conexión en el POS | Con errores o limitaciones | Tickets B02 preimpresos bajo contingencia declarada | Firma local o modalidad de 72 horas en la caja |
| Anulación de secuencias (ANECF) | Completa y verificable | Archivo válido y firmado | — |
| Integración según los estándares de la DGII | Parcial | Token reutilizado, backoff con tope, consulta del estado del servicio | Orden cronológico y verificación de los primeros envíos |
| Formatos 606, 607 y 608 | Completa y verificable | Coinciden con las macros oficiales | Prevalidación en la OFV |

**Contexto de mercado.** Todos los contribuyentes están obligados o lo estarán pronto. El 2-dic-2026 la DGII anunció nuevos plazos para el primer trimestre de 2027 y dijo que por ahora no aplicará sanciones ([Listín Diario](https://listindiario.com/economia/20261202/nuevos-plazos-facturacion-electronica-seran-anunciados-primer-trimestre-2027_932330.html)).

La capacidad técnica no es autorización legal. Cada cliente que emita con Virtex debe completar su propia certificación como emisor ante la DGII, trámite que esta auditoría no evalúa.

## Evaluación como proveedor de servicios de facturación electrónica

Virtex no está listo para operar como proveedor de servicios de facturación electrónica. La arquitectura multiempresa es una buena base, pero faltan la prueba real con la DGII, la conservación garantizada tras la baja de un cliente y los compromisos de servicio que pide la [NG 10-21](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-21.pdf) del 25-oct-2021.

| Requisito | Base | Estado | Evidencia | Brecha |
| --- | --- | --- | --- | --- |
| Emitir y recibir e-CF por cuenta del cliente | NG 10-21, art. 5 | Implementada sin pruebas suficientes | El mismo motor del emisor | Sin TrackID real |
| ARECF, ACECF y RFCE | NG 10-21, art. 5 | Implementada sin pruebas suficientes | Endpoints y archivos válidos | Sin prueba con terceros |
| Representación impresa | NG 10-21, art. 5 | Completa y verificable | QR y código de seguridad | — |
| Conservación por 10 años | NG 10-21, art. 5; NG 01-20, art. 16; Código Tributario, art. 50 | Con errores o limitaciones | Triggers de retención; respaldos con `tools/db/backup.sh` probados en CI | La baja de un cliente borra sus registros en cascada, salvo un ajuste manual de la base |
| Firmar con el certificado de cada cliente | NG 10-21, art. 14 | Completa y verificable | Bóveda por empresa con claves envueltas por KMS | — |
| Confidencialidad y aislamiento | NG 10-21, art. 14 | Completa y verificable | RLS verificado en la base y a través de la API | Sin prueba de penetración |
| Almacenamiento seguro y recuperación | NG 10-21, art. 14 | Documentada sin evidencia | Objetivos de RPO de 5 minutos y RTO de 4 horas en `docs/operacion/conservacion-fiscal.md` | No demostrados en un entorno real |
| Acuerdo de nivel de servicio | NG 10-21, art. 14 | Inexistente | Los términos dicen que el servicio se presta «tal cual» | Falta un SLA con disponibilidad y tiempos de respuesta |
| Mesa de ayuda | NG 10-21, art. 14 | Parcial | Formulario de contacto con tema de soporte | Sin proceso de soporte documentado |
| Operación a escala de muchos clientes | Buena práctica, no obligación legal | No verificable | 8 a 10 ventas por segundo por proceso, medidas en local | Sin prueba con varias instancias |

La capacidad técnica no equivale a autorización. Operar como proveedor exige la autorización de la DGII y que el propio proveedor sea emisor electrónico certificado (NG 10-21, art. 4); esos trámites quedan fuera de esta auditoría.

## Matriz de cumplimiento normativo

De 20 fuentes revisadas, el software cumple 8 y cumple en parte otras 8; solo incumple la NG 10-21, que regula a los proveedores. Las brechas parciales comparten dos causas: el envío a la DGII sin probar y la contingencia sin pantalla.

| Norma o documento | Fecha | Institución | Tipo | Requisito para el software | Efecto en el software | Cumplimiento |
| --- | --- | --- | --- | --- | --- | --- |
| [Ley 32-23 de Facturación Electrónica](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/32-23.pdf) | 16-may-2023 | Congreso Nacional | Legislación vigente | Emitir e-CF en el plazo que toca a cada contribuyente | Todo el módulo e-CF | Cumple parcialmente |
| [Decreto 587-24, reglamento de la Ley 32-23](https://dgii.gov.do/legislacion/decretos/Documents/2024/Decreto587-24.pdf) | Anunciado el 17-oct-2024 | Poder Ejecutivo | Legislación vigente | Contingencia (arts. 40 a 42); dispensa del 5 % del Estado (art. 44) | Contingencia y retenciones | Cumple parcialmente |
| [NG 01-20, emisión y uso de e-CF](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma01-20.pdf) | 09-ene-2020 | DGII | Legislación vigente | Emisión y conservación (art. 16) | Emisión y retención de registros | Cumple parcialmente |
| [NG 10-21, proveedores de servicios de FE](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-21.pdf) | 25-oct-2021 | DGII | Legislación vigente | Servicios mínimos (art. 5) y responsabilidades (art. 14) | Rol de proveedor | No cumple |
| [Ley 126-02 de comercio electrónico y firma digital](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/126-02.pdf) | 04-sep-2002 | Congreso Nacional | Legislación vigente | Firmar con un certificado de una entidad autorizada | Firma de e-CF | No verificable |
| [Ley 11-92, Código Tributario](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Codigo%20Tributario%20y%20Leyes%20que%20lo%20modifican%20y%20complementan/11-92.pdf) | 16-may-1992 | Congreso Nacional | Legislación vigente | Conservación por 10 años (art. 50); ITBIS (título III); depreciación (art. 287) | Impuestos y registros | Cumple parcialmente |
| Ley 30-26 de medidas pro-crecimiento y simplificación fiscal | 18-jun-2026 | Congreso Nacional | Legislación vigente | Retenciones (art. 309), pagos al exterior (arts. 305-1 y 305-2), tasa transitoria (art. 297), anticipos desde 2027 (art. 314), percepción (art. 354-1) | Motor de impuestos | Cumple parcialmente |
| [Reglamento 293-11 del ITBIS](https://dgii.gov.do/legislacion/reglamentos/Documents/2011/293-11.pdf) | 12-may-2011 | Poder Ejecutivo | Legislación vigente | Aplicación del ITBIS | Facturación e IT-1 | Cumple |
| [NG 02-05, retenciones de ITBIS](<https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/norma02-05.pdf>) | 17-ene-2005 | DGII | Legislación vigente | Retención del 30 % o del 100 % según el caso | Retenciones | Cumple |
| [NG 02-2026, excepción para emisores electrónicos](<https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/Norma02-26.pdf>) | 16-sep-2026 | DGII | Legislación vigente | No retener ITBIS a personas jurídicas emisoras electrónicas | Retenciones | Cumple |
| [NG 10-18, facturas de consumo en el 607](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-18.pdf) | 05-jul-2018 | DGII | Legislación vigente | Resumir los consumos menores de RD$250,000 | 607 | Cumple |
| [Formato e-CF v1.0](<https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Formatos%20XML/Formato%20Comprobante%20Fiscal%20Electr%C3%B3nico%20(e-CF)%20V1.0.pdf>) | 30-oct-2025 | DGII | Documentación técnica | Campos y fórmulas del comprobante | Constructor XML | Cumple |
| Esquemas XSD v1.0 de e-CF, RFCE, ARECF, ACECF y ANECF | E33 y E34 del 01-abr-2026 | DGII | Documentación técnica | Estructura válida | Validación antes del envío | Cumple |
| [Informe Técnico e-CF v1.0](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf) | 16-oct-2025 | DGII | Documentación técnica | Autenticación, servicios web y QR | Integración con la DGII | Cumple parcialmente |
| [Instructivo de Contingencia de FE](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Instructivos%20sobre%20Facturaci%C3%B3n%20Electr%C3%B3nica/Instructivo%20de%20Contingencia%20de%20FE.pdf) | 15-oct-2026 | DGII | Documentación técnica | Envío en 72 horas, papel por 15 días, sustitución en 30 días | Contingencia | Cumple parcialmente |
| [Estándares de Comportamiento Esperado en la Integración](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Estandares%20de%20Comportamiento%20Esperado%20en%20la%20Integracion.pdf) | 06-nov-2026 | DGII | Documentación técnica | Orden cronológico, verificar los primeros envíos, backoff | Cola de envío | Cumple parcialmente |
| Formatos de envío 606, 607, 608, 609 y 623 | Versiones vigentes | DGII | Documentación técnica | Estructura de cada archivo | Exportación | Cumple |
| [Aviso 06-26](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/06-26.pdf) | 06-may-2026 | DGII | Disposición con plazo vencido | Prórroga hasta el 15-nov-2026 para pequeños, micro y no clasificados | Calendario de los clientes | Informativa |
| Declaraciones de la DGII en prensa ([Listín Diario](https://listindiario.com/economia/20261202/nuevos-plazos-facturacion-electronica-seran-anunciados-primer-trimestre-2027_932330.html)) | 02-dic-2026 | DGII | Comunicación sin rango normativo | Nuevos plazos en 2027; sin 607 ni 608 para emisores 100 % electrónicos | Dispensa del 607 y 608 | Cumple |
| Ley 172-13 de protección de datos personales | 2013 | Congreso Nacional | Legislación vigente | Tratamiento lícito y seguro de datos personales | Toda la plataforma | No verificable |

Las normas se leyeron en las copias del repositorio, descargadas de dgii.gov.do entre el 9 y el 14-dic-2026 según su índice documental. La NG 02-2026 y la consulta sobre el IR-18 se abrieron además en dgii.gov.do el 18-dic-2026; la NG 02-2026 coincide byte a byte con la copia. La Ley 30-26 no tiene enlace público descargable: se usó la copia firmada del repositorio.

## Matriz de evidencias

Cada fila enlaza un requisito con la evidencia que lo sostiene: archivo y función para lo técnico, norma para lo fiscal. Las filas sin deficiencia no llevan riesgo.

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente oficial o técnica | Deficiencia | Riesgo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EV-01 | e-CF | XML válido contra el XSD | Completa y verificable | 14 de 14 archivos válidos; `einvoicing/regimes/do/ecf-xml-builder.service.ts` | XSD v1.0 de la DGII | — | — |
| EV-02 | e-CF | Firma XMLDSig | Completa y verificable | Verificación independiente; `einvoicing/regimes/xml-signature.service.ts`, `crypto.createSign('RSA-SHA256')` | Instructivo de firmado de e-CF (22-nov-2023) | — | — |
| EV-03 | e-CF | Transmisión y TrackID | Implementada sin pruebas suficientes | `einvoicing/services/fiscal-submission.service.ts`; ningún TrackID real | Informe Técnico e-CF v1.0 | Nunca probada contra la DGII | Alto |
| EV-04 | e-CF | Emisión de E41, E43 y E47 | Inexistente | Solo el constructor XML; ningún flujo de compras llama a `FiscalSubmissionService` | Formato e-CF v1.0 | Sin flujo de emisión | Alto |
| EV-05 | e-CF | Venta sin conexión en el POS | Con errores o limitaciones | `pos/pos-offline-numbers.service.ts`; `OFFLINE_RESERVE = 20` en `apps/pos/src/app/state/till.store.ts` | Instructivo de Contingencia (15-oct-2026) | La caja no firma sin conexión | Alto |
| EV-06 | e-CF | Declarar la contingencia desde la interfaz | Con errores o limitaciones | `einvoicing/fiscal-contingency.controller.ts` sin llamadas desde `client-web` ni `apps/pos` | Decreto 587-24, arts. 40 a 42 | Sin pantalla | Alto |
| EV-07 | e-CF | Reenvío en orden tras una contingencia | Con errores o limitaciones | `findDue`: `ORDER BY next_attempt_at NULLS FIRST, created_at` | Estándares de comportamiento (06-nov-2026) | No sigue la fecha de emisión ni verifica los primeros envíos | Medio |
| EV-08 | e-CF | Anulación de rangos | Completa y verificable | `dgii-document-events.service.ts`, `voidRange` | Esquema ANECF v1.0 | Transacción abierta durante la llamada HTTP | Bajo |
| EV-09 | e-CF | Conservación por 10 años | Con errores o limitaciones | `database/migrations/1790080000000-FiscalRecordRetention.ts` | Código Tributario, art. 50; NG 01-20, art. 16 | Cascada al borrar un inquilino | Medio |
| EV-10 | e-CF | Representación impresa | Completa y verificable | `invoice-document.hbs`, `apps/pos/src/app/domain/receipt.ts`, `einvoicing/fiscal-qr.ts` | Informe Técnico e-CF v1.0 | — | — |
| EV-11 | Fiscal | Formato 606 | Completa y verificable | `markets/do/returns/purchases-606.ts` frente a la macro oficial | Formato de envío 606 | Decimales distintos de la macro; sin prevalidación | Medio |
| EV-12 | Fiscal | Formato 607 y su dispensa | Completa y verificable | `sales-607.ts`, `electronic-issuer-dispensation.ts` | Formato 607; NG 10-18 | Dispensa basada en comunicados | Bajo |
| EV-13 | Fiscal | Formatos 608, 609 y 623 | Completa y verificable | `annulled-608.ts`, `foreign-609.ts`, `state-withholdings-623.ts` frente a las macros | Formatos 608, 609 v2018.5.0 y 623 v1.5.1 | — | — |
| EV-14 | Fiscal | Retenciones de la Ley 30-26 | Parcial | `markets/do/taxes.ts` | Ley 30-26, art. 309 | Alquileres a personas físicas sin régimen | Medio |
| EV-15 | Fiscal | Excepción de la NG 02-2026 | Completa y verificable | `markets/do/taxes.ts`, vigente desde el 16-sep-2026 | NG 02-2026 | — | — |
| EV-16 | Fiscal | RST y percepción de ITBIS | Inexistente | Sin código | Ley 30-26, art. 354-1 | No soportados | Medio |
| EV-17 | Contable | Partida doble en la base | Completa y verificable | `database/migrations/1789000000000-LedgerInvariants.ts` | Buena práctica contable | — | — |
| EV-18 | Contable | Métodos de costo | Con errores o limitaciones | `CostingMethod` en `inventory/entities/product.entity.ts`; `inventory.service.ts` solo promedia | NIC 2 (buena práctica) | FIFO, LIFO y estándar sin implementación | Bajo |
| EV-19 | Seguridad | Aislamiento por empresa | Completa y verificable | `verify:rls` (199 tablas) y `verify:rls-runtime` | OWASP A01 | — | — |
| EV-20 | Seguridad | Custodia del certificado | Completa y verificable | `einvoicing/services/certificate-vault.service.ts`, AES-256-GCM | Ley 126-02 | — | — |
| EV-21 | DevOps | Protección de `main` | Inexistente | API de GitHub: `protected: false`, rulesets vacíos; Governance falla desde el 15-dic | `docs/operacion/gobierno-de-main.md` | Cambios sin revisión y sin versiones | Alto |
| EV-22 | Dependencias | Vulnerabilidades conocidas | Parcial | `npm audit --omit=dev`: 51 moderadas, 0 altas | OWASP A06 | Transitivas sin corregir | Bajo |
| EV-23 | Documentación | Coherencia con el código | Con errores o limitaciones | `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` afirma «e-CF / DGII end-to-end» con E41, E43 y E47 y cita `dr-reports.ts`, `ecf-reconciler.service.ts` y `adoptExistingTrackId`, que no existen | — | Contradicciones | Medio |
| EV-24 | Rendimiento | POS bajo carga | No verificable | `verify:load`: 8.1 ventas por segundo, p50 de 2,284 ms | — | Sin medición en producción | Medio |
| EV-25 | Propiedad intelectual | Licencia del código | Inexistente | Repositorio público sin archivo de licencia | — | Derechos de uso indefinidos | Medio |

## Matriz de puntuaciones

La media de las 19 áreas calificables es 6.7 de 10. El rendimiento queda como No verificable: solo hay mediciones locales de un proceso.

| # | Área | Nota | Justificación | Evidencias | Deficiencias | Riesgos | Recomendación |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Completitud funcional | 7 | ERP completo para ventas, compras, inventario, contabilidad, nómina, activos y POS | Inventario y auditoría funcional; 3,098 pruebas con base de datos | E41, E43 y E47 sin flujo; contingencia sin pantalla; RST y percepción ausentes | Clientes que necesitan esos comprobantes no pueden operar | Completar los flujos de la Fase 1 y la Fase 2 |
| 2 | Robustez | 8 | Invariantes en la base, idempotencia probada bajo carga, reconciliación antes de reenviar | `verify:load`; `LedgerInvariants`; `FiscalRecordRetention` | Transacción abierta durante la llamada a la DGII en ANECF; reenvío no cronológico | Bloqueos largos si la DGII responde lento | Liberar la transacción antes de llamar a servicios externos |
| 3 | Madurez del producto | 5 | Sin clientes, sin versiones publicadas y sin un intercambio real con la DGII | 0 releases y 0 tags; Governance falla a diario | Proceso de entrega sin cerrar | Regresiones en producción sin forma de volver atrás | Publicar versiones y operar un piloto controlado |
| 4 | Calidad de arquitectura | 8 | Módulos por dominio, adaptadores por país, multiempresa con RLS | `einvoicing/regimes/do`, `markets/do` | Dos motores de flujo; 19 países en `markets` | Esfuerzo disperso fuera de RD | Fijar a RD como mercado prioritario |
| 5 | Calidad del código | 8 | Código tipado que cita la base legal de cada regla | 466 archivos de prueba en el backend | Comentarios desactualizados; opciones muertas en `CostingMethod` | Decisiones tomadas sobre información falsa | Limpiar comentarios y opciones sin implementación |
| 6 | Seguridad | 7 | Controles sólidos en las diez categorías de OWASP | `verify:rls-runtime`; bóveda AES-256-GCM; Argon2 | Sin pentest; `main` sin protección; repositorio público con auditorías | Cambio malicioso o accidental sin revisión | Pentest, proteger `main` y privatizar el repositorio |
| 7 | Escalabilidad | 6 | El diseño admite varias instancias, pero nadie lo probó | Candados en trabajos programados; concurrencia por inquilino | Cuatro cajas apenas superan a una; cuello de botella sin identificar | Degradación con muchos clientes simultáneos | Prueba con varias instancias y perfilado del POS |
| 8 | Rendimiento | No verificable | Solo hay mediciones locales en un proceso | `verify:load`: 8.1 ventas por segundo, p50 de 2,284 ms | Sin medición en infraestructura representativa | Cajas lentas en horas pico | Medir en un entorno igual al de producción |
| 9 | Mantenibilidad | 7 | Buena estructura y pruebas | 245,605 líneas de backend y 137,127 de web | Tamaño grande para el equipo; documentación contradictoria | Costo creciente de cada cambio | Reducir alcance y corregir la documentación |
| 10 | Calidad de base de datos | 9 | Esquema migrado, RLS, invariantes y retención en la propia base | 272 migraciones; 199 tablas con política; 333 columnas numéricas verificadas | La baja de un inquilino borra registros fiscales por defecto | Pérdida de documentos antes de 10 años | Activar la retención por defecto |
| 11 | Calidad de APIs e integraciones | 6 | API REST con idempotencia y límites; integración DGII bien diseñada pero sin probar | `fiscal-submission.service.ts`; OpenAPI solo en desarrollo | Sin claves de API ni webhooks; solo Stripe; bancos por archivo | Integradores sin forma estable de conectarse | Claves de API, webhooks y pasarelas locales |
| 12 | Automatización y DevOps | 5 | CI fuerte, pero el gobierno de `main` no se aplica | CI con PostgreSQL, RLS, CodeQL y prueba de respaldo | Governance falla desde el 15-dic; publicación de escritorio fallida; sin releases | Nadie sabe qué versión está en producción | Aplicar el ruleset y publicar versiones firmadas |
| 13 | Calidad contable | 8 | Partida doble en la base, asientos automáticos, cierre y NIC 7 | `verify:ledger`, `verify:invoicing`, `verify:purchasing` | Estados financieros sin pruebas propias; métodos de costo inexistentes | Estados con errores no detectados | Pruebas de balance y resultados |
| 14 | Cumplimiento tributario dominicano | 7 | ITBIS, ISC y retenciones con vigencias de la Ley 30-26 y la NG 02-2026 | `markets/do/taxes.ts` | RST, percepción y alquileres a personas físicas | Retenciones mal calculadas en alquileres | Completar los regímenes faltantes |
| 15 | Preparación para formularios fiscales | 7 | 606, 607, 608, 609 y 623 iguales a las macros oficiales; borradores de declaraciones | Comparación con las macros oficiales | Ninguno prevalidado; IT-1 incompleto | Rechazo en la OFV | Prevalidar cada formato con datos reales |
| 16 | Preparación para facturación electrónica | 7 | XML, firma, QR, RFCE, ANECF y receptor verificados en local | 14 de 14 archivos válidos | Transmisión sin probar; E41, E43 y E47 sin flujo | Rechazos al entrar a producción | Intercambio completo en TesteCF |
| 17 | Preparación como emisor electrónico | 6 | Listo para el ambiente de pruebas, no para producción | Matriz del emisor | Contingencia sin pantalla; POS sin venta electrónica fuera de línea | Ventas sin respaldo fiscal durante un corte | Pantalla de contingencia y modalidad de 72 horas en la caja |
| 18 | Preparación como proveedor de servicios FE | 4 | Hay base multiempresa, pero faltan casi todas las obligaciones del proveedor | Matriz del proveedor | Sin SLA, mesa de ayuda ni retención garantizada | Incumplimiento de la NG 10-21 | Abordarlo solo después de operar como emisor |
| 19 | Adaptación al mercado dominicano | 8 | Español, DOP, RNC y cédula con dígito verificador, NCF y e-CF, TSS, plan de cuentas local | Paquete `markets/do` | Sin pasarelas ni bancos locales; sin RST | Fricción en el cobro y la conciliación | Integrar Azul o CardNet y formatos de bancos locales |
| 20 | Preparación comercial | 4 | Hay alta guiada y planes, pero no un producto vendible hoy | Registro en seis pasos; planes con Stripe | Sin licencia, versiones, clientes de referencia ni SLA | Reclamos legales y de soporte | Completar la Fase 5 |

## Análisis de riesgos

Se identificaron 24 riesgos: ninguno CRÍTICO, 5 ALTOS, 12 MEDIOS y 7 BAJOS. Ninguno llega a CRÍTICO porque cada carencia tiene una mitigación temporal o afecta solo a una parte del producto. Los cinco ALTOS, sin embargo, impiden venderlo hoy como software de facturación electrónica.

| ID | Gravedad | Riesgo y evidencia | Consecuencia | Probabilidad | Impacto | Prioridad | Solución recomendada |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | Alto | **Transmisión a la DGII sin probar.** `fiscal-submission.service.ts` cubre semilla, token, envío, TrackID y consulta, pero no existe ningún TrackID real. La prueba en TesteCF se detuvo en `validarsemilla` (HTTP 400) con un certificado autofirmado. | Un fallo de autenticación, de envío o de lectura de respuestas aparecería con el primer cliente. | Media | Alto | Inmediata | Intercambio completo en TesteCF con un certificado de una entidad autorizada (T1.2). |
| R-02 | Alto | **E41, E43 y E47 sin flujo de emisión.** El constructor genera XML válidos de los tres tipos, pero ningún flujo de compras, gastos menores o pagos al exterior llama a `FiscalSubmissionService`. | Quien compra a informales, registra gastos menores o paga al exterior no puede respaldarlo con e-CF desde Virtex. | Alta | Alto | Inmediata | Crear los tres flujos con retenciones, asientos y su efecto en 606 y 609 (T1.3). |
| R-03 | Alto | **Contingencia sin pantalla.** `fiscal-contingency.controller.ts` permite declarar, cerrar y reemplazar, pero ni `client-web` ni `apps/pos` lo llaman. Sin declaración, el servidor rechaza al sincronizar las ventas en papel hechas sin conexión. | Durante un corte, el emisor no puede usar papel con respaldo ni emitir los e-CF de reemplazo dentro de 30 días. | Media | Alto | Inmediata | Pantallas para declarar, cerrar y reemplazar, en la web y en el POS (T1.4). |
| R-04 | Alto | **`main` sin protección y sin versiones.** GitHub informa `protected: false` y rulesets vacíos; hay 0 releases y 0 tags. Governance falla a diario desde el 15-dic y la publicación de escritorio falló el 14-dic. | Un cambio llega a producción sin revisión, y no se sabe qué versión usa cada cliente ni cómo volver atrás. | Alta | Alto | Inmediata | Aplicar `docs/operacion/gobierno-de-main.md`, publicar versiones firmadas y documentar la reversión (T1.1). |
| R-05 | Alto | **El POS no emite e-CF sin conexión.** La caja no firma fuera de línea y solo reserva 20 números B02 (`OFFLINE_RESERVE` en `till.store.ts`); agotada la reserva, rechaza la venta. | En un corte largo, una caja con mucho movimiento deja de vender, y cada venta en papel exige luego un e-CF de reemplazo. | Media | Alto | Alta | Modalidad fuera de línea de 72 horas con firma local protegida y reserva configurable (T2.1). |
| R-06 | Medio | **Borrar una empresa borra sus registros fiscales.** `FiscalRecordRetention` impide borrar comprobantes durante 10 años, pero deja pasar la cascada al borrar la empresa si no se activa `virtex.fiscal_retention_tenant`. | Se pierden e-CF y XML que el contribuyente debe conservar 10 años (Código Tributario, art. 50; NG 01-20, art. 16). | Baja | Alto | Inmediata | Activar la protección por defecto y entregar la exportación antes de cerrar la cuenta (T1.6). |
| R-07 | Medio | **Documentación que contradice el código.** `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` declara «e-CF / DGII end-to-end» con E41, E43 y E47, y cita tres archivos que no existen. | Decisiones de venta o inversión basadas en capacidades que no existen. | Alta | Medio | Inmediata | Reescribir el estado desde el código y validar en CI las rutas citadas (T1.5). |
| R-08 | Medio | **Repositorio público sin licencia.** El código y las auditorías internas, con debilidades detalladas, son públicos, y no hay archivo de licencia. | Facilita ataques dirigidos y deja sin definir los derechos de uso del código. | Alta | Medio | Inmediata | Hacer privado el repositorio o definir una licencia, y retirar las auditorías internas (T1.1). |
| R-09 | Medio | **Reenvío no cronológico.** `findDue` ordena por `next_attempt_at NULLS FIRST, created_at` y no envía antes un lote de prueba. Los Estándares de Comportamiento de la DGII (06-nov-2026) describen ambas cosas como lo esperado. | Tras una contingencia, los e-CF llegan fuera de orden o un error se repite en todo el lote. | Media | Medio | Alta | Ordenar por fecha de emisión y eNCF, y verificar un primer lote antes de continuar (T2.2). |
| R-10 | Medio | **Formatos sin prevalidación oficial.** 606, 607, 608, 609 y 623 siguen las macros oficiales, pero ninguno pasó el prevalidador; el 606 difiere de la macro en los decimales. El IT-1 deja casillas sin derivar. | Rechazo en la Oficina Virtual o casillas completadas a mano con errores. | Media | Medio | Alta | Prevalidar cada formato con datos de un piloto y completar el IT-1 (T2.3). |
| R-11 | Medio | **Regímenes fiscales ausentes.** Falta la retención del 15 % por alquileres a personas físicas (Código Tributario, art. 309, modificado por la Ley 30-26). Tampoco hay RST ni percepción de ITBIS a importadores informales (art. 354-1). | Retenciones de alquiler mal calculadas, con recargos para el agente de retención, y clientes del RST sin soporte. | Media | Medio | Alta | Implementar los tres regímenes con sus tasas, vigencias y efecto en IR-17, 606 e IT-1 (T2.4). |
| R-12 | Medio | **Estados financieros con una sola prueba.** `financial-reporting` tiene un único spec, el del flujo de efectivo (NIC 7); balance y resultados no tienen pruebas propias. | Un error de clasificación llegaría sin detectarse a los estados y a la declaración IR-2. | Media | Medio | Media | Pruebas con un conjunto contable conocido y totales calculados a mano (T2.6). |
| R-13 | Medio | **Sin prueba de penetración.** Solo hay análisis estático (CodeQL, `verify:security`) y la revisión de esta auditoría; no hubo DAST. | Vulnerabilidades sin descubrir en un sistema que guarda certificados de firma y datos fiscales. | Media | Alto | Alta | Pentest externo de web, API y POS, con nueva prueba tras corregir (T3.2). |
| R-14 | Medio | **Infraestructura de producción sin definir.** Solo existe `docker-compose.test.yml`, sin infraestructura como código. El RPO de 5 minutos y el RTO de 4 horas son objetivos, no mediciones. | Tiempo de recuperación desconocido si se pierde un servidor o la base de datos. | Media | Alto | Alta | Infraestructura como código y un simulacro de recuperación medido (T3.5). |
| R-15 | Medio | **Rendimiento del POS sin explicar.** En local, 4 cajas logran 9.5 ventas por segundo y una sola 8.1; no se probó con varias instancias. | Capacidad por servidor desconocida y costos de escala imposibles de estimar. | Media | Medio | Media | Perfilar la venta y medir con varias instancias en un entorno como el de producción (T3.1). |
| R-16 | Medio | **Integraciones limitadas.** No hay claves de API ni webhooks (migración `DropUnwiredWebhookSubscriptions`); el único cobro es Stripe y los bancos entran por archivo. | Integradores y comercios no pueden conectarse de forma estable, y el cobro con tarjeta local queda fuera. | Alta | Medio | Media | Claves de API con permisos, webhooks firmados y pasarelas locales como Azul o CardNet (T4.1, T4.2). |
| R-17 | Medio | **Sin SLA ni mesa de ayuda.** Los términos, en su sección 7, prestan el servicio «tal cual»; el soporte es un formulario de contacto sin proceso documentado. | Las empresas medianas y grandes no pueden contar con disponibilidad ni tiempos de respuesta. | Alta | Medio | Media | SLA, canales y horarios de soporte, y un procedimiento de incidentes (T5.1). |
| R-18 | Bajo | **Transacción abierta durante la llamada a la DGII.** `voidRange`, en `dgii-document-events.service.ts`, mantiene la transacción durante la petición HTTP de anulación de rangos. | Bloqueos y conexiones ocupadas si la DGII responde lento. | Baja | Medio | Media | Confirmar la transacción antes de llamar y registrar el resultado después (T3.3). |
| R-19 | Bajo | **Dispensa del 607 y el 608 sin norma publicada.** `electronic-issuer-dispensation.ts` se apoya en declaraciones de la DGII del 2-dic-2026. | Si la DGII la formaliza de otro modo, los clientes omitirían formatos exigibles. | Baja | Medio | Baja | Hacer la dispensa configurable, citar su base y permitir generar los formatos igual (T2.5). |
| R-20 | Bajo | **51 avisos moderados en dependencias.** `npm audit --omit=dev` no muestra avisos altos ni críticos. | Exposición a vulnerabilidades conocidas de alcance limitado. | Baja | Bajo | Media | Actualizar las dependencias transitivas y automatizar las actualizaciones (T3.4). |
| R-21 | Bajo | **Detalles menores del e-CF.** La consulta de estado y la anulación también se construyen para CerteCF; `FechaHoraFirma` vale 00:00:00 si nadie la fija; `IndicadorMontoGravado` sale siempre en 0. | Observaciones de la DGII en casos poco comunes. | Baja | Bajo | Baja | Corregir los tres puntos con sus pruebas (T2.5). |
| R-22 | Bajo | **Métodos de costo sin implementar.** `CostingMethod` incluye FIFO, LIFO y estándar, pero `inventory.service.ts` solo calcula el promedio ponderado; la NIC 2 no admite LIFO. | Opciones que confunden a quien mantiene el código; un valor cargado en la base se ignoraría sin aviso. | Baja | Bajo | Baja | Retirar las opciones sin implementar o implementar FIFO (T3.6). |
| R-23 | Bajo | **Sin rechazo explícito de DOCTYPE.** El receptor analiza XML de terceros con `@xmldom/xmldom` sin rechazar las declaraciones DOCTYPE. | Superficie innecesaria ante un XML malicioso enviado por un emisor externo. | Baja | Medio | Baja | Rechazar todo documento con DOCTYPE antes de analizarlo (T3.3). |
| R-24 | Bajo | **Dos motores de flujo.** Conviven `workflows`, para aprobaciones, y `workflow-engine`, genérico. | Mantenimiento duplicado y comportamiento distinto según el módulo. | Baja | Bajo | Baja | Unificar en un solo motor (T3.6). |

La gravedad sigue la escala de la metodología: un riesgo con mitigación disponible queda en MEDIO aunque su impacto sea alto, como R-06, R-13 y R-14. Probabilidad e impacto son juicios del auditor sobre la evidencia citada, no mediciones. Cada solución remite a la tarea del roadmap que la cierra.

## Roadmap de correcciones por fases

Cerrar la Fase 1, en unas 6 a 8 semanas de calendario, lleva el producto a COMERCIALIZABLE CON LIMITACIONES; cerrar la Fase 5 lo deja LISTO PARA COMERCIALIZACIÓN. El esfuerzo estimado suma de 49 a 70 semanas-persona, unos 4 a 6 meses con tres desarrolladores.

![Hoja de ruta por fases](evidencias/graficos/roadmap.png)

*Diagram: La Fase 1 permite vender con limitaciones; la Fase 5 deja el producto listo (roadmap · 5 fases, 26 tareas y 5 puertas)*

Cada puerta exige la evidencia de sus tareas antes de pasar a la fase siguiente; solo la primera y la última cambian la clasificación del producto.

El primer número de cada ID es su fase; la columna Resuelve remite al análisis de riesgos.

| ID | Prioridad | Tarea | Resuelve | Depende de | Complejidad | Criterio de aceptación | Evidencia de cierre | Esfuerzo (semanas-persona) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1.1 | Inmediata | Proteger `main`, publicar versiones firmadas y hacer privado el repositorio | R-04, R-08 | — | Baja | Ruleset activo, Governance en verde 10 días seguidos y repositorio privado o con licencia | Respuesta de la API de GitHub y primera versión publicada con su changelog | 1 |
| T1.2 | Inmediata | Probar en TesteCF cada tipo, el RFCE, ARECF, ACECF y ANECF | R-01 | Certificado de una entidad autorizada | Media | Un TrackID aceptado por tipo y cada respuesta leída sin error | TrackID y respuestas guardados y convertidos en pruebas de regresión | 2–3 |
| T1.3 | Inmediata | Flujos de emisión E41 (compras a informales), E43 (gastos menores) y E47 (pagos al exterior) | R-02 | T1.2, para la validación final | Alta | Cada tipo se emite desde la interfaz con retenciones y asiento, y aparece en el 606 o el 609 | Pruebas con base de datos y un TrackID de TesteCF por tipo | 4–6 |
| T1.4 | Inmediata | Pantallas de contingencia en web y POS: declarar, cerrar, listar y reemplazar | R-03 | — | Media | Una prueba declara la contingencia, vende en papel, sincroniza y reemplaza dentro de 30 días | Prueba de extremo a extremo en CI | 2–3 |
| T1.5 | Inmediata | Reescribir el estado del producto a partir del código | R-07 | — | Baja | Cada capacidad citada remite a un archivo y una prueba que existen | Chequeo de CI que falla si una ruta citada no existe | 0.5–1 |
| T1.6 | Inmediata | Proteger por defecto los registros fiscales al cerrar una empresa | R-06 | — | Baja | Borrar una empresa con comprobantes en conservación falla sin ajustes manuales | Prueba con base de datos y procedimiento de exportación al cliente | 0.5–1 |
| T2.1 | Alta | POS: e-CF fuera de línea con envío dentro de 72 horas | R-05 | T1.2, T1.4 | Alta | Una venta sin conexión produce un e-CF firmado y válido que se envía al volver la red | Prueba con corte simulado; el certificado nunca queda en claro en la caja | 4–6 |
| T2.2 | Alta | Reenvío cronológico y lote de prueba tras una contingencia | R-09 | T1.2 | Baja | La cola envía por fecha de emisión y eNCF, y espera el resultado del primer lote | Prueba de la cola con documentos desordenados | 1 |
| T2.3 | Alta | Prevalidar 606, 607, 608, 609 y 623, y completar el IT-1 | R-10 | Datos de un piloto | Media | Cada archivo pasa la herramienta oficial sin errores | Informes del prevalidador archivados por período | 2–3 |
| T2.4 | Alta | Retención de alquileres a personas físicas, RST y percepción de ITBIS | R-11 | — | Media | Tasas y vigencias de la Ley 30-26, con efecto en IR-17, 606 e IT-1 | Pruebas por régimen con montos calculados a mano | 3–4 |
| T2.5 | Media | Corregir los detalles del e-CF y hacer configurable la dispensa del 607 y el 608 | R-19, R-21 | T1.2 | Baja | Los tres detalles corregidos y la dispensa activable por empresa | Pruebas unitarias y XML válidos contra el XSD | 1 |
| T2.6 | Media | Pruebas de balance general y estado de resultados | R-12 | — | Media | Totales iguales a los de un conjunto contable calculado a mano | Pruebas con base de datos en CI | 2 |
| T3.1 | Media | Perfilar la venta del POS y medir con varias instancias | R-15 | Entorno parecido al de producción | Media | Capacidad por instancia medida y cuello de botella identificado | Informe de carga reproducible desde CI | 2–3 |
| T3.2 | Alta | Prueba de penetración externa y corrección | R-13 | T1.1 | Media | Ningún hallazgo alto o crítico abierto tras la nueva prueba | Informes de la prueba inicial y de la nueva prueba | 2–4 |
| T3.3 | Media | Sacar las llamadas externas de las transacciones y rechazar DOCTYPE | R-18, R-23 | — | Baja | Ninguna transacción abierta durante una petición HTTP y todo XML con DOCTYPE rechazado | Pruebas unitarias | 1 |
| T3.4 | Media | Actualizar dependencias y automatizar sus avisos | R-20 | — | Baja | Ningún aviso alto ni moderado sin justificar | Salida de `npm audit` en CI | 1 |
| T3.5 | Alta | Infraestructura como código y simulacro de recuperación | R-14 | T1.1 | Alta | RPO y RTO medidos dentro de sus objetivos | Acta del simulacro con los tiempos | 3–4 |
| T3.6 | Baja | Retirar los métodos de costo sin implementar y unificar los motores de flujo | R-22, R-24 | — | Media | Un solo motor de flujo y solo métodos de costo implementados | Pruebas en verde tras el cambio | 1–2 |
| T4.1 | Media | API pública con claves por permisos y webhooks firmados | R-16 | T3.2 | Media | Un integrador externo crea facturas y recibe eventos firmados | OpenAPI publicada y pruebas de contrato | 3–4 |
| T4.2 | Media | Pasarelas y bancos locales: Azul, CardNet y extractos bancarios | R-16 | Contratos con los adquirentes | Alta | Cobro con tarjeta y conciliación automática con un banco local | Transacciones de prueba conciliadas | 4–6 |
| T4.3 | Media | Pruebas de uso con contadores, cajeros y administradores dominicanos | — | Fase 1 | Media | Cinco o más usuarios completan las tareas clave sin ayuda | Informe de las sesiones y cambios aplicados | 2–3 |
| T4.4 | Baja | Costeo FIFO por lotes, si el mercado lo pide | R-22 | T3.6 | Alta | Costo de ventas por lotes igual a un cálculo manual | Pruebas con base de datos | 2–3 |
| T5.1 | Alta | SLA, mesa de ayuda y gestión de incidentes | R-17 | T3.5 | Media | Disponibilidad, tiempos de respuesta y canales publicados | Términos actualizados y registro de incidentes | 2 |
| T5.2 | Alta | Licencia comercial, términos y manuales de usuario | R-08 | T1.1 | Media | Contrato de licencia y manual de cada módulo publicados | Revisión legal firmada | 2–3 |
| T5.3 | Alta | Piloto controlado con clientes de referencia | — | Fases 1 y 2 | Media | Tres o más empresas cierran dos meses seguidos sin incidentes graves | Informe del piloto con métricas de soporte | 1–2, más 8 a 12 semanas de calendario |
| T5.4 | Baja | Decidir si operar como proveedor de servicios FE | — | T5.3 | Alta | Decisión documentada con el costo de cumplir la NG 10-21 | Plan aprobado por la dirección | Sin estimar |

**Supuestos.** Tres desarrolladores que ya conocen el código y un responsable de operaciones a tiempo parcial; no se incluyen trámites ante la DGII, la compra del certificado ni esperas de terceros como el pentest o los adquirentes. Son estimaciones preliminares, con más incertidumbre en T1.3, T2.1 y T4.2. Los umbrales de aceptación, como los 10 días en verde o los cinco usuarios, son recomendaciones del auditor, no exigencias normativas.

## Evaluación de preparación comercial

Hoy Virtex solo puede ofrecerse en piloto controlado, como sistema administrativo, contable o ERP con NCF serie B. No debe venderse como facturación electrónica, como plataforma SaaS empresarial ni como proveedor de servicios. Tras la Fase 1, cinco de las siete categorías pasan a comercializables con limitaciones.

**Por categoría.** Cada categoría se evaluó por separado; «Tras la Fase 1» supone cerradas las tareas T1.1 a T1.6.

| Categoría | Hoy | Tras la Fase 1 | Fundamento | Qué falta |
| --- | --- | --- | --- | --- |
| Software de facturación (NCF serie B) | Solo piloto controlado | Con limitaciones | Facturas, notas de crédito y débito, NCF serie B, ITBIS, ISC y propina legal completos y probados; 607 generado | Versiones publicadas (T1.1). Como todos los contribuyentes deben pasar al e-CF, su vigencia depende de la categoría de facturación electrónica |
| Sistema administrativo | Solo piloto controlado | Con limitaciones | Ventas, compras, inventario, CxC, CxP, bancos, nómina y POS integrados; 3,098 pruebas pasan | Versiones, licencia y soporte con horario (T1.1, T5.1, T5.2) |
| Sistema contable | Solo piloto controlado | Con limitaciones | Partida doble impuesta en la base, asientos automáticos, cierre de períodos y flujo de efectivo según NIC 7 | Pruebas de balance y resultados (T2.6) y formatos prevalidados (T2.3) |
| ERP | Solo piloto controlado | Con limitaciones | 77 módulos enlazados por asientos automáticos, con multiempresa, sucursales y roles | API pública, pasarelas locales y rendimiento medido (T3.1, T4.1, T4.2) |
| Software de facturación electrónica | No comercializable | Con limitaciones | XML, firma, QR y RFCE verificados; transmisión sin probar y tres tipos sin flujo | T1.2, T1.3 y T1.4; después, la limitación es el POS sin e-CF fuera de línea (T2.1) |
| Plataforma SaaS empresarial | No comercializable | Solo piloto controlado | Multiempresa con RLS verificado, planes con límites, cobro con Stripe y alta en seis pasos | SLA, infraestructura de producción, recuperación medida y pentest (T3.2, T3.5, T5.1) |
| Proveedor de servicios de facturación electrónica | No comercializable | No comercializable | Requiere autorización de la DGII y obligaciones de servicio que no existen (NG 10-21, arts. 4, 5 y 14) | Operar primero como emisor y decidir después (T5.4) |

**Afirmaciones comerciales.** De 16 afirmaciones habituales en el mercado, 4 son legítimas hoy, 4 necesitan matiz y 8 no deben usarse hasta cerrar las tareas indicadas.

| Afirmación | Uso | Base o matiz necesario |
| --- | --- | --- |
| «ERP multiempresa con contabilidad, inventario, compras, ventas, nómina y POS integrados» | Legítima | Inventario de módulos y 3,098 pruebas con base de datos |
| «Los datos de cada empresa están aislados» | Legítima | `verify:rls` en 199 tablas y `verify:rls-runtime` a través de la API |
| «La partida doble está garantizada por la base de datos» | Legítima | Migración `LedgerInvariants` y `verify:ledger` |
| «Genera y firma e-CF conforme al formato v1.0 de la DGII» | Legítima | 14 de 14 XML válidos contra el XSD y firmas verificadas con herramientas independientes |
| «Adaptado a la fiscalidad dominicana: ITBIS, ISC y retenciones de la Ley 30-26» | Con matiz | Añadir «salvo RST, percepción de ITBIS y retención de alquileres a personas físicas» |
| «Genera los formatos 606, 607, 608, 609 y 623» | Con matiz | Decir «con la estructura de las herramientas oficiales» hasta prevalidarlos (T2.3) |
| «Prepara IT-1, IR-17, IR-3, IR-1 e IR-2» | Con matiz | Son borradores para transcribir en la Oficina Virtual, no declaraciones presentadas |
| «Conserva los comprobantes durante 10 años» | Con matiz | Protegidos ante borrados sueltos, no ante el cierre de la empresa (R-06) |
| «Facturación electrónica integrada con la DGII de extremo a extremo» | No usar | Ningún TrackID real; E41, E43 y E47 sin flujo (T1.2, T1.3) |
| «Software certificado por la DGII» | No usar | Ninguna certificación ante la DGII respalda la frase |
| «Proveedor autorizado de servicios de facturación electrónica» | No usar | Exige autorización de la DGII (NG 10-21, art. 4) |
| «Sigue vendiendo sin internet» | No usar | El POS no firma fuera de línea y la contingencia no tiene pantalla (T1.4, T2.1) |
| «Seguridad auditada» o «cumple OWASP» | No usar | Sin pentest; usar «controles revisados frente a OWASP» hasta cerrar T3.2 |
| «Disponibilidad garantizada» o cualquier porcentaje de servicio | No usar | Los términos prestan el servicio «tal cual» (T5.1) |
| «Escala a miles de empresas» | No usar | Sin prueba con varias instancias (T3.1) |
| «API abierta para integradores» | No usar | Sin claves de API ni webhooks (T4.1) |

**Mercado dominicano.** Nueve de 17 aspectos están completos y verificados. Los huecos están sobre todo en el cobro local, el soporte, los manuales y la prueba real del e-CF.

| Aspecto | Estado | Evidencia |
| --- | --- | --- |
| Idioma español | Completa y verificable | 5,716 claves en español y 19 propias de RD, como «regalía pascual» y «RNC» (`translate-loader.ts`) |
| Moneda DOP y formatos de fecha y número | Completa y verificable | `markets/do/profile.ts` con DOP y `es-DO`; 43 pruebas de formato y campos fiscales pasan en esta auditoría |
| RNC y cédula | Completa y verificable | Dígito verificador del RNC y Luhn de la cédula en `markets/do/identity.ts`; `verify:markets` pasa |
| Tipos de contribuyente | Parcial | `TaxpayerType`: persona física, empresa, agente de retención, Estado y extranjero; falta el RST |
| Sucursales | Completa y verificable | `branches.controller.ts`, acceso por usuario y sucursal en facturas y en la reserva del POS |
| Secuencias NCF y e-CF | Completa y verificable | Rangos autorizados, reserva por caja y anulación de rangos; ningún número repetido en la prueba de carga |
| Nómina y TSS | Completa y verificable | Archivo SUIR AM, AR y NV según el instructivo de la TSS, probado en `returns.spec.ts` |
| Reportes financieros | Implementada sin pruebas suficientes | Balance, resultados y flujo de efectivo; solo el flujo tiene prueba propia |
| Facturación electrónica e integración con la DGII | Implementada sin pruebas suficientes | Motor completo y consulta del directorio de la DGII; sin intercambio real |
| Configuración inicial | Completa y verificable | Registro en seis pasos con verificación de correo y teléfono; certificado, ambiente y rangos en Ajustes, Fiscal |
| Multiempresa y administración de empresas | Completa y verificable | RLS en 199 tablas; `verify:tenancy` y `verify:rls-runtime` pasan |
| Planes, suscripciones y control de licencias | Completa y verificable | Planes con Stripe y límites por plan (`saas_plan_limits`) aplicados por una guardia global |
| Soporte técnico | Parcial | Formulario de contacto con tema de soporte; sin SLA ni horarios |
| Documentación comercial y de usuario | Parcial | Términos, privacidad, seguridad y contacto publicados; no hay manuales de usuario en el repositorio |
| Pasarelas de pago locales | Inexistente | Solo Stripe |
| Bancos locales | Parcial | Importación de extractos por archivo y conciliación; sin conexión directa |
| Experiencia de usuario | No verificable | Sin pruebas con usuarios; esta auditoría no midió la usabilidad |

## Calificación global

La calificación global es **6.7 de 10**, media simple de las 19 áreas calificables; el rendimiento queda como no verificable. La clasificación comercial es **MVP EN DESARROLLO**, en su tramo avanzado.

| Bloque | Áreas incluidas | Media |
| --- | --- | --- |
| Ingeniería | Robustez, arquitectura, código, seguridad, escalabilidad, mantenibilidad, base de datos, APIs y DevOps | 7.1 |
| Fiscal, contable y e-CF | Calidad contable, cumplimiento tributario, formularios, facturación electrónica, emisor y proveedor | 6.5 |
| Producto y mercado | Completitud funcional, madurez, adaptación al mercado y preparación comercial | 6.0 |

Bajan la nota la madurez del producto y DevOps, con 5, y la preparación comercial y el papel de proveedor, con 4. El núcleo técnico y fiscal está entre 7 y 9. Sin el papel de proveedor, que no es el objetivo inmediato, el bloque fiscal sube a 7.0.

**Por qué no es PROTOTIPO.** Tiene 245,605 líneas de backend y 3,098 pruebas con base de datos que pasan. Las invariantes contables viven en la propia base, y sus comprobantes superan validaciones independientes.

**Por qué no es COMERCIALIZABLE CON LIMITACIONES.** Siguen abiertos cinco riesgos ALTOS, entre ellos la transmisión a la DGII sin probar y la ausencia de versiones. Todos los contribuyentes deben pasar al e-CF, así que vender la facturación sin cerrarlos no sería responsable.

**Qué cambia la clasificación.** Cerrar la Fase 1 justifica COMERCIALIZABLE CON LIMITACIONES, y cerrar la Fase 5, LISTO PARA COMERCIALIZACIÓN. LISTO PARA OPERACIÓN EMPRESARIAL AVANZADA exige además escala medida, API pública, SLA y un historial de operación real.

## Conclusión y dictamen final

**Dictamen: MVP EN DESARROLLO (avanzado).** Virtex todavía no debe venderse como software de facturación electrónica en la República Dominicana. Sí puede usarse en un piloto controlado con NCF serie B.

**Para facturar, el software está más avanzado de lo que su madurez sugiere.** Calcula ITBIS, ISC, propina legal y retenciones con las vigencias de la Ley 30-26, y emite NCF serie B. Sus e-CF validan contra los XSD oficiales y llevan una firma conforme, comprobada con herramientas independientes.

**Lo que impide facturar con e-CF en producción no es la calidad del código.** Falta probar el intercambio real con la DGII y completar los flujos E41, E43 y E47, la pantalla de contingencia y el POS sin conexión. Ninguna de esas carencias exige rehacer la arquitectura.

**Lo que impide venderlo es la operación del producto.** `main` no tiene protección, no hay versiones publicadas, faltan el SLA y la licencia, y la documentación promete más de lo que existe. Son correcciones de bajo costo técnico y mucho efecto.

**Capacidad técnica no es autorización legal.** Cada empresa que emita con Virtex debe certificarse como emisor ante la DGII, y operar como proveedor exige la autorización de la NG 10-21. Ambos trámites quedan fuera de esta auditoría.

**Recomendación.** Ejecutar la Fase 1 antes de cualquier venta, con un piloto de NCF serie B en paralelo. Repetir esta auditoría al cerrar la Fase 2, ya con TrackID reales y formatos prevalidados.

Este dictamen vale para el commit `c99e9b32` de `main` y para la normativa vigente al 9-dic-2026; un cambio posterior en cualquiera de los dos exige revisarlo.

## Fuentes

Las fuentes se consultaron entre el 9 y el 18-dic-2026, con corte normativo al 9-dic-2026. Las copias del repositorio están en `docs/fiscal/do-republica-dominicana/`, con sus sumas en `SHA256SUMS.txt`.

**Legislación y normas**

- [Ley 32-23 de Facturación Electrónica](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/32-23.pdf), Congreso Nacional, 16-may-2023
- [Decreto 587-24, reglamento de la Ley 32-23](https://dgii.gov.do/legislacion/decretos/Documents/2024/Decreto587-24.pdf), Poder Ejecutivo, anunciado el 17-oct-2024
- [Ley 11-92, Código Tributario](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Codigo%20Tributario%20y%20Leyes%20que%20lo%20modifican%20y%20complementan/11-92.pdf), Congreso Nacional, 16-may-1992
- Ley 30-26 de medidas pro-crecimiento y simplificación fiscal, Congreso Nacional, 18-jun-2026: sin enlace público descargable; copia firmada en `09-normativa-complementaria/Ley30-26_oficial.pdf`
- [Ley 126-02 de comercio electrónico y firma digital](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/126-02.pdf), Congreso Nacional, 04-sep-2002
- [Reglamento 293-11 del ITBIS](https://dgii.gov.do/legislacion/reglamentos/Documents/2011/293-11.pdf), Poder Ejecutivo
- [NG 01-20](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma01-20.pdf), [NG 10-21](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-21.pdf) y [NG 10-18](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-18.pdf), DGII
- [NG 02-05](<https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/norma02-05.pdf>) y [NG 02-2026](<https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/Norma02-26.pdf>), DGII
- [Aviso 06-26](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/06-26.pdf), DGII, 06-may-2026

**Documentación técnica de la DGII**

- [Formato e-CF v1.0](<https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Formatos%20XML/Formato%20Comprobante%20Fiscal%20Electr%C3%B3nico%20(e-CF)%20V1.0.pdf>)
- [Informe Técnico e-CF v1.0](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf)
- [Instructivo de Contingencia de FE](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Instructivos%20sobre%20Facturaci%C3%B3n%20Electr%C3%B3nica/Instructivo%20de%20Contingencia%20de%20FE.pdf)
- [Estándares de Comportamiento Esperado en la Integración](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Estandares%20de%20Comportamiento%20Esperado%20en%20la%20Integracion.pdf)
- Esquemas XSD v1.0 de e-CF, RFCE, ARECF, ACECF y ANECF: copias en `05-xsd/`
- Herramientas oficiales de los formatos 606, 607, 608, 609 y 623: copias en `10-formatos-envio/`, cuyas macros se extrajeron para la comparación campo a campo

**Consultas y servicios de la DGII**

- [Consulta técnica sobre la declaración IR-18](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202025/Septiembre/Consulta%2023-Declaraci%C3%B3n%20IR-18.pdf), septiembre de 2025, abierta el 18-dic-2026
- [Presentación de la declaración IR-18 para asalariados](https://dgii.gov.do/servicios/Paginas/det-TRA-DEC-FORM-REC-Presentacion-Declaracion-Jurada-ISR-Asalariados-IR-18.aspx), página de servicio de la DGII

**Fuente secundaria**

- [Listín Diario, 2-dic-2026: nuevos plazos de facturación electrónica en el primer trimestre de 2027](https://listindiario.com/economia/20261202/nuevos-plazos-facturacion-electronica-seran-anunciados-primer-trimestre-2027_932330.html)

**Evidencia del software**

- Repositorio `jsl-technology/virtex`, rama `main`, commit `c99e9b32` del 14-dic-2026
- Ejecuciones de esta auditoría: 3,098 pruebas del backend con PostgreSQL y Redis, 43 pruebas de formato en `client-web`, los scripts `verify:*` y la validación independiente de 14 comprobantes
