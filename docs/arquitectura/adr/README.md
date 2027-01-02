# Registro de decisiones de arquitectura (ADR)

Cada decisión que fija la arquitectura de VIRTEX tiene un registro aquí. El proceso está en
[ADR-0001](0001-registro-de-decisiones.md). Una decisión no se cambia editando su ADR: se escribe uno
nuevo que la reemplaza, y el anterior pasa a «Reemplazada por ADR-NNNN».

| ADR | Decisión | Estado |
|---|---|---|
| [ADR-0001](0001-registro-de-decisiones.md) | Registro de decisiones de arquitectura | Aceptada |
| [ADR-0002](0002-stack.md) | NestJS + Angular sobre TypeScript | Aceptada |
| [ADR-0003](0003-monolito-modular.md) | Monolito modular preparado para extraer servicios | Aceptada |
| [ADR-0004](0004-datos-postgresql.md) | PostgreSQL como núcleo transaccional; Redis, objetos y analítica separada | Aceptada |
| [ADR-0005](0005-modelo-de-tenencia.md) | Organization → Tenant → Legal Entity → Branch sobre la RLS actual | Aceptada |
| [ADR-0006](0006-identidad-central-oidc.md) | Proveedor de identidad central OIDC, sustituible | Aceptada (proveedor: ADR-0021) |
| [ADR-0007](0007-autorizacion.md) | RBAC + ABAC + políticas contextuales | Aceptada |
| [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md) | DDD + arquitectura hexagonal; cada dominio es dueño de sus datos | Aceptada |
| [ADR-0009](0009-integracion-interna-y-outbox.md) | Llamadas tipadas, eventos de dominio y outbox transaccional | Aceptada (broker: ADR-0022) |
| [ADR-0010](0010-inmutabilidad-financiera.md) | Los registros financieros contabilizados son inmutables | Aceptada |
| [ADR-0011](0011-infraestructura-celdas.md) | Cloud agnóstica, IaC, plano de control y celdas, pool/bridge/silo | Aceptada (proveedor: ADR-0020) |
| [ADR-0012](0012-seguridad-zero-trust.md) | Seguridad Zero Trust y ruta de cumplimiento | Aceptada |
| [ADR-0013](0013-localizacion.md) | Paquetes de país versionados, vigencia temporal y estados de madurez | Aceptada |
| [ADR-0014](0014-aplicaciones-por-vertical.md) | Aplicaciones por vertical, subdominios y catálogo de productos | Aceptada |
| [ADR-0015](0015-calidad-y-criterios-de-salida.md) | Pruebas obligatorias, controles de arquitectura y criterios de salida | Aceptada |
| [ADR-0016](0016-confiabilidad-y-observabilidad.md) | SLO, presupuestos de error, RPO/RTO por criticidad, OpenTelemetry | Aceptada |
| [ADR-0017](0017-api-publica-y-marketplace.md) | API pública versionada, webhooks firmados y marketplace gobernado | Aceptada |
| [ADR-0018](0018-datos-analitica-e-ia.md) | Plataforma de datos separada y límites de la IA | Aceptada |
| [ADR-0019](0019-mercado-y-producto-iniciales.md) | República Dominicana y VIRTEX Retail primero | Aceptada (su punto 4, el orden de los verticales, lo reemplaza ADR-0027) |
| [ADR-0020](0020-aws-proveedor-cloud.md) | AWS como proveedor cloud principal, con Terraform y portabilidad razonable | Aceptada |
| [ADR-0021](0021-keycloak-proveedor-de-identidad.md) | Keycloak autogestionado como proveedor de identidad central | Aceptada |
| [ADR-0022](0022-rabbitmq-broker-inicial.md) | RabbitMQ como broker inicial, con outbox transaccional e idempotencia | Aceptada |
| [ADR-0023](0023-programa-de-cumplimiento.md) | Programa de cumplimiento: SOC 2, ISO 27001 y el cumplimiento de cada país | Aceptada |
| [ADR-0024](0024-portugues-de-brasil.md) | Portugués de Brasil (pt-BR) como estándar del catálogo en portugués | Aceptada |
| [ADR-0025](0025-marco-de-producto-vertical.md) | Marco de producto vertical: definición como código, capacidades compartidas y disponibilidad con evidencia | Aceptada (principio arquitectónico oficial) |
| [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md) | Delegación de las decisiones técnicas en la dirección técnica, con criterio obligatorio | Aceptada |
| [ADR-0027](0027-prioridad-de-los-verticales.md) | Prioridad de los verticales: Retail, Farmacia, Restaurantes y Real Estate; los demás, placeholders | Aceptada |
| [ADR-0028](0028-idioma-por-pais.md) | Idioma por país: cada mercado habla su variante, sobre catálogos base neutros | Aceptada |
| [ADR-0029](0029-virtex-accounting.md) | VIRTEX Accounting: producto para firmas contables, con acceso delegado multicliente | Aceptada |
| [ADR-0030](0030-documento-emitido-inmutable-y-redondeo-unico.md) | El documento emitido es una instantánea inmutable, y los importes se redondean con una sola regla | Aceptada |
| [ADR-0031](0031-un-solo-motor-de-procesos.md) | Un solo motor de procesos: las aprobaciones corren sobre `workflow-engine` | Aceptada |
| [ADR-0032](0032-numeracion-documental-unica.md) | Una sola numeración documental: series de plataforma, en la transacción del documento | Aceptada |
| [ADR-0033](0033-motor-fiscal-unico.md) | Un solo motor fiscal y una sola aritmética de dinero para ventas, compras y caja | Aceptada |
| [ADR-0034](0034-vocabulario-de-permisos.md) | El vocabulario de permisos es un contrato compartido, por contexto y por recurso | Aceptada |
| [ADR-0035](0035-terminos-de-pago.md) | Los términos de pago son un maestro, y cada documento guarda su calendario | Aceptada |
| [ADR-0036](0036-alta-de-tenants-y-sesion-compuesta.md) | El alta de una empresa es del plano de control, y la sesión la componen sus dueños | Aceptada |
| [ADR-0037](0037-capas-sin-ciclos.md) | Las capas no tienen ciclos: el alta se compone por registro y la bitácora es plataforma | Aceptada |
| [ADR-0038](0038-contabilizacion-por-contrato.md) | Los subledgers contabilizan por contrato y una sola regla decide la cuenta | Aceptada |
| [ADR-0039](0039-parche-de-tenancy-acotado.md) | El parche de tenancy se verifica a sí mismo y el código nuevo pide la conexión por nombre | Reemplazada por ADR-0041 |
| [ADR-0040](0040-configuracion-por-dominio.md) | Cada dominio es dueño de su configuración | Aceptada |
| [ADR-0041](0041-unidad-de-trabajo-explicita.md) | El acceso a datos pasa por una unidad de trabajo explícita; TypeORM queda sin parchear | Aceptada |
| [ADR-0042](0042-modelo-analitico-incremental.md) | El cubo analítico es una tabla con RLS que mantiene la base de datos | Aceptada |
| [ADR-0043](0043-politicas-propias-para-filas-sin-una-empresa.md) | Las filas que no son de una sola empresa llevan políticas propias, y la conexión lleva a la persona | Aceptada |
| [ADR-0044](0044-auditoria-de-filas-en-la-base.md) | La base de datos registra cada cambio de las tablas auditadas, lo escriba quien lo escriba | Aceptada |

## Plantilla

```markdown
# ADR-NNNN · Título

**Estado:** Propuesta · AAAA-MM-DD
**Decide:** quién
**Relacionados:** ADR-…, capítulos del plan

## Contexto
## Decisión
## Consecuencias
## Estado en el código
## Cómo se verifica
```
