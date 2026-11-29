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
| 5 | Comunicación interna | Llamadas tipadas + eventos de dominio; outbox transaccional para los eventos persistentes | [0009](adr/0009-integracion-interna-y-outbox.md) |
| 6 | Base de datos | PostgreSQL como núcleo transaccional; Redis como caché; almacenamiento de objetos; analítica separada | [0004](adr/0004-datos-postgresql.md) |
| 7 | Multi-tenancy | Organization → Tenant → Legal Entity → Branch, conservando la RLS actual | [0005](adr/0005-modelo-de-tenencia.md) |
| 8 | Registros financieros | Inmutables una vez contabilizados; corrección por reverso o ajuste auditable | [0010](adr/0010-inmutabilidad-financiera.md) |
| 9 | Identidad | Proveedor de identidad central con OIDC; una cuenta VIRTEX; SSO entre productos; proveedor sustituible | [0006](adr/0006-identidad-central-oidc.md) |
| 10 | Autorización | RBAC + ABAC + políticas contextuales por organización, empresa, sucursal, producto y recurso | [0007](adr/0007-autorizacion.md) |
| 11 | Seguridad | Zero Trust (NIST SP 800-207), OWASP ASVS y API Top 10 como requisitos | [0012](adr/0012-seguridad-zero-trust.md) |
| 12 | Infraestructura | Cloud agnóstica con IaC (Terraform), plano de control global, celdas regionales, niveles pool/bridge/silo | [0011](adr/0011-infraestructura-celdas.md) |
| 13 | Localización | Framework internacional con paquetes de país versionados y vigencia temporal de las reglas | [0013](adr/0013-localizacion.md) |
| 14 | Experiencia web | Aplicaciones especializadas por vertical con diseño y navegación propios sobre componentes compartidos | [0014](adr/0014-aplicaciones-por-vertical.md) |
| 15 | Calidad | Pruebas automatizadas y controles de arquitectura; seguridad, rendimiento, integridad y recuperación como criterios de salida | [0015](adr/0015-calidad-y-criterios-de-salida.md) |
| 16 | Disponibilidad | SLO por producto y servicio, presupuestos de error, OpenTelemetry; ningún SLA sin evidencia operativa | [0016](adr/0016-confiabilidad-y-observabilidad.md) |
| 17 | Integraciones | API pública versionada y marketplace gobernado: OAuth, scopes, webhooks firmados, SDK, auditoría | [0017](adr/0017-api-publica-y-marketplace.md) |
| 18 | Analítica e IA | Plataforma de datos independiente de la transaccional; la IA asiste y recomienda, no ejecuta operaciones críticas | [0018](adr/0018-datos-analitica-e-ia.md) |
| 19 | Mercado y producto iniciales | República Dominicana y VIRTEX Retail; localización de todos los países objetivo diseñada e implementada desde el principio | [0019](adr/0019-mercado-y-producto-iniciales.md) |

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

## 3. Las cuatro decisiones que siguen abiertas

No se improvisan, aunque el presupuesto no sea una restricción. Cada una se cierra con un ADR que
registra las opciones evaluadas, las pruebas hechas y la elección.

| Decisión | Criterios de evaluación | Evidencia necesaria | Mientras tanto |
|---|---|---|---|
| **Proveedor cloud** (AWS, Azure, Google Cloud) | Regiones cerca de República Dominicana y de cada mercado objetivo; residencia de datos; PostgreSQL gestionado con recuperación puntual y réplicas entre regiones; KMS con claves por cliente; servicios de contenedores; costos a tres años por celda; soporte y contratos; certificaciones del proveedor (SOC 2, ISO 27001, ISO 27017/27018) | Prueba de concepto de una celda completa con IaC en dos proveedores; ejercicio de restauración medido; tabla de costos | La IaC se escribe con módulos por proveedor detrás de interfaces comunes ([06](06-infraestructura-y-operacion.md)); nada del código depende de un proveedor |
| **Proveedor de identidad** (administrado o autogestionado) | Cumplimiento OIDC/OAuth 2.0 y RFC 9700; passkeys y MFA resistente al phishing; federación SAML/OIDC por cliente; SCIM; recuperación de cuentas; disponibilidad y región; personalización de la experiencia; costo por usuario activo; salida sin bloqueo (exportar identidades y credenciales) | Prueba del flujo completo (alta, SSO entre dos productos, MFA, federación de un cliente, revocación, SCIM) contra el puerto de identidad | El puerto `IdentityProvider` aísla al proveedor ([ADR-0006](adr/0006-identidad-central-oidc.md)); la autenticación actual sigue funcionando detrás de él |
| **Motor de mensajería** (RabbitMQ, Kafka, servicio administrado) | Volumen y patrón real de eventos medidos en producción; orden por clave; retención y reproceso; operación; costo | Métricas del outbox (eventos por segundo, latencia de entrega, reintentos) durante el piloto de Retail | Outbox + entrega por las colas actuales detrás del puerto `MessageBus` ([ADR-0009](adr/0009-integracion-interna-y-outbox.md)) |
| **Cumplimiento por país y certificaciones** | Alcance de SOC 2, ISO/IEC 27001, 27017, 27018; protección de datos de cada país (en República Dominicana, la Ley 172-13); homologaciones fiscales; HIPAA solo si VIRTEX Health trata información sanitaria protegida en EE. UU. | Definición con especialistas jurídicos, fiscales y auditores locales | Los controles técnicos se construyen y se documentan como evidencia ([05](05-seguridad-y-cumplimiento.md)); **verificar con contador o abogado local** |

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
