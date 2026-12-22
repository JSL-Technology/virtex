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
| [ADR-0009](0009-integracion-interna-y-outbox.md) | Llamadas tipadas, eventos de dominio y outbox transaccional | Aceptada (broker: ADR-0022; implementación y punto 6 en lo que toca a BullMQ: ADR-0033) |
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
| [ADR-0022](0022-rabbitmq-broker-inicial.md) | RabbitMQ como broker inicial, con outbox transaccional e idempotencia | Aceptada (outbox e inbox sin broker: ADR-0033) |
| [ADR-0023](0023-programa-de-cumplimiento.md) | Programa de cumplimiento: SOC 2, ISO 27001 y el cumplimiento de cada país | Aceptada |
| [ADR-0024](0024-portugues-de-brasil.md) | Portugués de Brasil (pt-BR) como estándar del catálogo en portugués | Aceptada |
| [ADR-0025](0025-marco-de-producto-vertical.md) | Marco de producto vertical: definición como código, capacidades compartidas y disponibilidad con evidencia | Aceptada (principio arquitectónico oficial) |
| [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md) | Delegación de las decisiones técnicas en la dirección técnica, con criterio obligatorio | Aceptada |
| [ADR-0027](0027-prioridad-de-los-verticales.md) | Prioridad de los verticales: Retail, Farmacia, Restaurantes y Real Estate; los demás, placeholders | Aceptada |
| [ADR-0028](0028-idioma-por-pais.md) | Idioma por país: cada mercado habla su variante, sobre catálogos base neutros | Aceptada |
| [ADR-0029](0029-virtex-accounting.md) | VIRTEX Accounting: producto para firmas contables, con acceso delegado multicliente | Aceptada |
| [ADR-0030](0030-documento-emitido-inmutable-y-redondeo-unico.md) | El documento emitido es una instantánea inmutable, y los importes se redondean con una sola regla | Aceptada |
| [ADR-0031](0031-division-del-dominio-de-monetizacion.md) | División del dominio de monetización: catálogo y suscripción en el control-plane; entitlements y usage como contextos propios de la celda | Aceptada |
| [ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md) | Unidad de trabajo implícita, outbox transaccional e inbox | Aceptada (alcance de `entity-manager-in-contract`: ADR-0044) |
| [ADR-0039](0039-reglas-de-frontera-revisadas.md) | Contextos y reglas de frontera revisados | Aceptada (superficie pública y reclaveado: ADR-0044; cuatro reglas de §3: ADR-0045) |
| [ADR-0044](0044-medicion-del-verificador-de-fronteras.md) | Medición del verificador de fronteras: superficie pública por carpeta, lectura con el compilador y reclaveado instancia por instancia | Aceptada (superficie de pruebas: ADR-0046) |
| [ADR-0045](0045-ciclos-sql-ajeno-capas-y-tamano.md) | Ciclos entre carpetas, SQL sobre tablas ajenas, capas de la plataforma y tamaño de archivo | Aceptada |
| [ADR-0046](0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md) | El apoyo de pruebas es código de prueba | Aceptada |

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
