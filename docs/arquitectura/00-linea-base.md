# 00 · Línea base de decisiones

Versión de referencia: 29 de noviembre de 2026. Objetivo: una plataforma empresarial global,
segura, modular, escalable y extensible, capaz de soportar productos verticales especializados y
operaciones multinacionales.

Superar a los líderes de la industria **no** significa incorporar todas las tecnologías posibles.
Significa diseñar bien los dominios, la seguridad, los datos, la operación, la extensibilidad y la
experiencia de uso, y demostrarlo con pruebas y métricas.

## 1. Decisiones

| # | Tema | Resolución | ADR |
|---|---|---|---|
| 1 | Backend | NestJS (TypeScript) | [0002](adr/0002-stack.md) |
| 2 | Frontend | Angular (componentes standalone, signals) | [0002](adr/0002-stack.md) |
| 3 | Arquitectura de despliegue | Monolito modular, sin microservicios por ahora, con fronteras que permitan extraer servicios | [0003](adr/0003-monolito-modular.md) |
| 4 | Arquitectura interna | DDD + hexagonal: módulos con propiedad de datos, contratos y dependencias explícitas | [0008](adr/0008-ddd-hexagonal-y-propiedad-de-datos.md) |
| 5 | Comunicación interna | Llamadas tipadas + eventos de dominio; outbox transaccional para los eventos persistentes; RabbitMQ como broker inicial | [0009](adr/0009-integracion-interna-y-outbox.md), [0022](adr/0022-rabbitmq-broker-inicial.md) |
| 6 | Base de datos | PostgreSQL como núcleo transaccional; Redis como caché; almacenamiento de objetos; analítica separada | [0004](adr/0004-datos-postgresql.md) |
| 7 | Multi-tenancy | Organization → Tenant → Legal Entity → Branch, conservando la RLS actual | [0005](adr/0005-modelo-de-tenencia.md) |
| 8 | Registros financieros | Inmutables una vez contabilizados; corrección por reverso o ajuste auditable | [0010](adr/0010-inmutabilidad-financiera.md) |
| 9 | Identidad | Proveedor de identidad central con OIDC; una cuenta VIRTEX; SSO entre productos; proveedor sustituible: Keycloak autogestionado | [0006](adr/0006-identidad-central-oidc.md), [0021](adr/0021-keycloak-proveedor-de-identidad.md) |
| 10 | Autorización | RBAC + ABAC + políticas contextuales por organización, empresa, sucursal, producto y recurso | [0007](adr/0007-autorizacion.md) |
| 11 | Seguridad | Zero Trust (NIST SP 800-207), OWASP ASVS y API Top 10 como requisitos; programa SOC 2 e ISO 27001 | [0012](adr/0012-seguridad-zero-trust.md), [0023](adr/0023-programa-de-cumplimiento.md) |
| 12 | Infraestructura | AWS con IaC (Terraform) y portabilidad razonable, plano de control global, celdas regionales, niveles pool/bridge/silo | [0011](adr/0011-infraestructura-celdas.md), [0020](adr/0020-aws-proveedor-cloud.md) |
| 13 | Localización | Framework internacional con paquetes de país versionados y vigencia temporal de las reglas; portugués de Brasil | [0013](adr/0013-localizacion.md), [0024](adr/0024-portugues-de-brasil.md) |
| 14 | Experiencia web | Aplicaciones especializadas por vertical con diseño y navegación propios sobre componentes compartidos | [0014](adr/0014-aplicaciones-por-vertical.md) |
| 15 | Calidad | Pruebas automatizadas y controles de arquitectura; seguridad, rendimiento, integridad y recuperación como criterios de salida | [0015](adr/0015-calidad-y-criterios-de-salida.md) |
| 16 | Disponibilidad | SLO por producto y servicio, presupuestos de error, OpenTelemetry; ningún SLA sin evidencia operativa | [0016](adr/0016-confiabilidad-y-observabilidad.md) |
| 17 | Integraciones | API pública versionada y marketplace gobernado: OAuth, scopes, webhooks firmados, SDK, auditoría | [0017](adr/0017-api-publica-y-marketplace.md) |
| 18 | Analítica e IA | Plataforma de datos independiente de la transaccional; la IA asiste y recomienda, no ejecuta operaciones críticas | [0018](adr/0018-datos-analitica-e-ia.md) |
| 19 | Mercado y producto iniciales | República Dominicana y VIRTEX Retail; localización de todos los países objetivo diseñada e implementada desde el principio | [0019](adr/0019-mercado-y-producto-iniciales.md) |
| 20 | Productos verticales | Cada vertical es un producto completo sobre capacidades compartidas con un solo dueño; ninguno se vende sin todas sus capacidades | [0025](adr/0025-marco-de-producto-vertical.md) |
| 21 | Prioridad de los verticales | Retail, Farmacia (Pharma), Restaurantes (Food) y Real Estate (Estate); los otros ocho son placeholders | [0027](adr/0027-prioridad-de-los-verticales.md) |
| 22 | Idioma | Cada país con su variante (es-DO, es-MX, …, pt-BR, en-US) sobre catálogos base neutros; la variante la da el país de la empresa | [0028](adr/0028-idioma-por-pais.md), [0024](adr/0024-portugues-de-brasil.md) |
| 23 | Gobierno de las decisiones | El responsable del producto se reserva productos, mercados y lo comercial; lo demás lo decide la dirección técnica con un criterio obligatorio | [0026](adr/0026-delegacion-de-decisiones-tecnicas.md) |
| 24 | VIRTEX Accounting | Un producto para firmas contables, quinto en la prioridad: la gestión de la firma y el trabajo en las empresas de sus clientes por acceso delegado (explícito, acotado, revocable y auditado), nunca por pertenencia | [0029](adr/0029-virtex-accounting.md) |
| 25 | Numeración documental | Una sola numeración de plataforma (`number_series`), configurable por empresa, tomada en la transacción del documento tras el contrato `DocumentNumbering`: sin huecos ni repetidos | [0030](adr/0030-numeracion-documental-unica.md) |
| 26 | Impuestos y dinero | Un solo motor fiscal (`TaxCalculation`) para ventas, compras y caja, y una sola aritmética de dinero en `@virtex/shared/types`: tasas vigentes en la fecha del documento, redondeo por línea a los decimales de la moneda | [0031](adr/0031-motor-fiscal-unico.md) |
| 27 | Permisos | Vocabulario en `@virtex/shared/types`, un archivo por contexto, que tipa la API y el cliente; compras con un permiso por recurso; un permiso retirado se migra en los roles y se expande por alias para las sesiones anteriores | [0032](adr/0032-vocabulario-de-permisos.md) |
| 28 | Términos de pago | Maestro de términos en Finanzas (cuotas que suman 100 %, descuento por pronto pago, un predeterminado) tras el contrato `PaymentTerms`; cada factura y factura de proveedor guarda su calendario, y antigüedad, cobranza y avisos leen cuotas | [0033](adr/0033-terminos-de-pago.md) |
| 29 | Identidad solo autentica | El alta de una empresa es de `control-plane/onboarding` y pide a Identidad solo lo suyo (`SignupIdentityService`); la sesión la componen sus dueños por `SessionContributorRegistry`; las imágenes las enlaza `storage` por declaración (`STORED_PICTURES`). `AuthModule` no importa plano de control, suscripciones, pagos ni localización | [0034](adr/0034-alta-de-tenants-y-sesion-compuesta.md) |
| 30 | Capas sin ciclos | Ningún módulo importa a uno de una capa superior: el alta de una empresa la componen sus dueños por `TenantProvisioningRegistry` (impuestos, plan, libros) en la transacción del alta; la bitácora de auditoría es plataforma; lo que plataforma necesita de identidad lo declara como puerto o símbolo. `verify:boundaries` mide 0 ciclos de módulo | [0035](adr/0035-capas-sin-ciclos.md) |
| 31 | Contabilización por contrato | Ningún módulo operativo contabiliza con el interior de Contabilidad: facturación, compras, cobros, inventario, nómina, tesorería y conciliación usan `contracts/ledger-posting`, y la cuenta de cada concepto la decide una sola regla (`contracts/accounting/account-determination`: la columna de ajustes, si no el rol del plan). Inventario y nómina no importan nada de Contabilidad | [0036](adr/0036-contabilizacion-por-contrato.md) |
| 32 | Tenancy sin dependencia silenciosa de TypeORM | El parche de tenancy comprueba al instalarse que TypeORM tiene la forma que parchea y, si no, impide arrancar; una prueba de contrato en la suite rápida lo prueba contra la versión instalada, fijada a `~0.3.31`; el código nuevo usa `TenantUnitOfWork` en lugar de añadir dependencias del parche | [0037](adr/0037-parche-de-tenancy-acotado.md) |

## 2. Innegociables y cómo se hacen cumplir

Una regla que no se verifica es una intención. Cada innegociable tiene un control automático o una
fecha para tenerlo.

| # | Innegociable | Control vigente (evidencia) | Brecha y control previsto |
|---|---|---|---|
| 1 | Ningún usuario accede a datos de otra organización o tenant sin autorización explícita | FORCE RLS en 190 tablas con la política `tenant_isolation`; rol de aplicación `virtex_app` sin `BYPASSRLS`; `verify:rls` (cobertura de todas las tablas, clasificadas en `tenant-table-classification.ts`) y `verify:rls-runtime` (consultas reales como dos empresas) en CI. Las operaciones de grupo pasan por `GroupScope`: se limitan al tenant de quien las pide, autorizan cada empresa y la leen en su contexto (PLAT-02); `verify:group-operations` como dueño y como `virtex_app`. Organization y Tenant existen en `control_plane` (M1–M3) y `verify:tenancy-migration` prueba que su migración no amplía ningún permiso | Toda operación de grupo nueva usa `GroupScope`; regla de la puerta que lo exija (fase 1) |
| 2 | Ningún módulo modifica directamente los datos internos de otro dominio | `verify:boundaries`: registro de entidades ajenas (`foreign-entity-registration`. 25). transacciones compartidas (`cross-module-transaction`. 97). dependencias prohibidas y ciclos; baseline de trinquete (1.109) | Las escrituras por SQL crudo a tablas de otro dominio no se detectan. Registro de propiedad de tablas y regla nueva en `verify:boundaries` (fase 1); metas con fecha por par de módulos ([03 §5](03-dominios-y-contextos.md)) |
| 3 | Ninguna operación financiera contabilizada se altera en silencio | Disparadores `trg_journal_entries_immutable`, `trg_journal_entry_lines_immutable`, `..._no_delete`, `trg_journal_entry_valuations_immutable`; reversión formal por `reverses_entry_id`; `audit_logs` solo inserción para `virtex_app` | Extender la misma garantía a los demás documentos contabilizados del subledger con disparadores (fase 1, [ADR-0010](adr/0010-inmutabilidad-financiera.md)) |
| 4 | Ninguna regla fiscal de un país contamina el núcleo financiero común | `verify:country-neutrality` (sin ramas por país en código genérico, baseline en cero); reglas de cada país en `markets/<cc>` | — |
| 5 | Ninguna funcionalidad depende de un proveedor de infraestructura sin una abstracción razonable donde el acoplamiento sea estratégico | Puertos existentes para almacenamiento (estrategia S3), pagos (proveedor simulado fuera de producción), correo, transmisión fiscal por régimen | Puertos de identidad ([ADR-0006](adr/0006-identidad-central-oidc.md)), mensajería ([ADR-0009](adr/0009-integracion-interna-y-outbox.md)), secretos y KMS ([06](06-infraestructura-y-operacion.md)) |
| 6 | Ninguna integración externa tiene acceso ilimitado a los datos | Extensiones con admisión (SBOM, OPA, SAST, SCA), firma, sandbox `isolated-vm` y consentimiento por empresa (`docs/extensions.md`); OAuth con PKCE en el servidor MCP | Clientes OAuth y claves de API con scopes para integradores, webhooks firmados ([10](10-apis-e-integraciones.md)) |
| 7 | Ninguna funcionalidad crítica se publica sin pruebas de seguridad, integridad y recuperación | 369 suites de API contra PostgreSQL, 255 de cliente, verificadores vivos también como `virtex_app`, ~50 puertas en `ci.yml`, CodeQL | No hay pruebas de recuperación ni de carga automatizadas: [09](09-calidad-y-confiabilidad.md) las hace criterio de salida |
| 8 | Ninguna aplicación anuncia un producto que no esté desplegado, habilitado y disponible | `verify:advertised-products`: ninguna dirección de producto escrita en el código de las aplicaciones. El lanzador que enlazaba seis productos inexistentes se eliminó (PLAT-01) | Catálogo de productos con estado de despliegue, del que el lanzador del Workspace lee lo que muestra (fase 1, entregable 1.4) |
| 9 | Ningún cambio de esquema se ejecuta en producción sin control de migración y compatibilidad | Migraciones versionadas; `check:schema-drift`, `verify:migration-identities`, `verify:upgrade-path` (las migraciones se aplican sobre una base con datos); reversión probada en cada bloque | Política expand/contract y verificación de compatibilidad hacia atrás para despliegues progresivos ([06 §7](06-infraestructura-y-operacion.md)) |
| 10 | Ninguna promesa de disponibilidad, seguridad o certificación se hace sin evidencia | La cobertura por país se declara en el propio código (`markets/*/coverage`) y se muestra al alta | SLO medidos antes de anunciar disponibilidad; ninguna certificación se menciona antes del informe del auditor |

## 3. Las decisiones que quedaban abiertas, resueltas (2026-11-29)

El responsable del producto las resolvió el 2026-11-29. Cada una tiene su ADR, que completa al que la
había dejado abierta.

| Decisión | Resolución | ADR | Lo que queda por hacer antes de aplicarla |
|---|---|---|---|
| **Proveedor cloud** | AWS como proveedor principal, Terraform y portabilidad razonable (protocolos estándar, ningún SDK fuera de los adaptadores) | [0020](adr/0020-aws-proveedor-cloud.md) | Elegir la región: `us-east-1` es la candidata para República Dominicana, pendiente de las mediciones y dictámenes de [13](13-evaluacion-region-aws.md) |
| **Proveedor de identidad** | Keycloak autogestionado. Ningún proveedor de identidad SaaS (Okta, Auth0, Clerk…) | [0021](adr/0021-keycloak-proveedor-de-identidad.md) | Entrega 1.2: el puerto `IdentityProvider`, la migración de las cuentas y la línea base de endurecimiento |
| **Broker de mensajería** | RabbitMQ como broker inicial, con outbox transaccional, idempotencia y el puerto `MessageBus` | [0022](adr/0022-rabbitmq-broker-inicial.md) | Entrega 1.6: `outbox_messages`, `inbox_messages`, el relay y los consumidores |
| **Cumplimiento** | SOC 2 Type I y Type II, ISO/IEC 27001 con controles adicionales (27017, 27018), GDPR cuando corresponda, HIPAA para Health cuando aplique, y el cumplimiento fiscal y de privacidad de cada país | [0023](adr/0023-programa-de-cumplimiento.md) | La matriz de controles con evidencia ([05](05-seguridad-y-cumplimiento.md)); **verificar con abogado y contador local** lo de cada país |
| **Portugués** | Portugués de Brasil (pt-BR) como estándar del catálogo en portugués | [0024](adr/0024-portugues-de-brasil.md) | Normalizar el catálogo (en cola) y la regla que impida su regreso |

Los riesgos que estas decisiones abren o cierran están en el [registro de riesgos](14-registro-de-riesgos.md),
con la política de aceptación que fijó el responsable del producto.

### Decisiones del 2026-11-30

| Decisión | Resolución | ADR |
|---|---|---|
| **Marco de producto vertical** | Aceptado sin modificaciones como principio arquitectónico oficial. La prioridad no es lanzar verticales rápido a costa de duplicar funcionalidades, sino una plataforma de primer nivel con capacidades compartidas sólidas y productos especializados completos | [0025](adr/0025-marco-de-producto-vertical.md) |
| **Prioridad de los verticales** | Retail, Farmacia, Restaurantes y Real Estate, en ese orden; los otros ocho quedan como placeholders en `planned` | [0027](adr/0027-prioridad-de-los-verticales.md) |
| **Idioma por país** | Cada país habla su variante: español dominicano en República Dominicana, español de México en México, y así en cada mercado | [0028](adr/0028-idioma-por-pais.md) |
| **Delegación** | Las demás decisiones las toma la dirección técnica, con este criterio: robusto, escalable, seguro, con las mejores prácticas, y superar con creces a los líderes de la industria; el tiempo y el costo no son criterio | [0026](adr/0026-delegacion-de-decisiones-tecnicas.md) |
| **VIRTEX Accounting** | Incorporado al catálogo como producto propio, `planned` hasta que existan sus capacidades, sus pruebas y sus criterios de lanzamiento; quinto en la prioridad hasta que el responsable del producto fije su lugar | [0029](adr/0029-virtex-accounting.md) |

## 4. Principios que guían las decisiones futuras

1. **La integridad contable y la consistencia del inventario van antes que la comodidad del
   desarrollo.**
2. **Lo que no se mide no se promete.** Cobertura, disponibilidad, seguridad y certificación se
   afirman con su prueba.
3. **Una regla, un lugar.** Cada regla de negocio tiene un dueño y una implementación; los demás la
   consultan por su contrato.
4. **La complejidad se adopta cuando la carga la justifica.** Microservicios, broker distribuido,
   motor de búsqueda dedicado y Kubernetes entran con un ADR que muestre la necesidad medida.
5. **El núcleo es neutral; el país es un paquete.** Ningún concepto fiscal de un país se asume
   universal (ITBIS, IVA y sales tax no son el mismo impuesto con otro nombre).
6. **Lo que se construye para un cliente sirve a todos.** Pool, bridge y silo son el mismo producto
   desplegado de tres maneras, no tres productos.
