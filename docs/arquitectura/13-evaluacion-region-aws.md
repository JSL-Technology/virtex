# 13 · Evaluación de la región inicial en AWS

Decisión: [ADR-0020](adr/0020-aws-proveedor-cloud.md). Este documento evalúa `us-east-1` como región
inicial para los clientes de República Dominicana y deja escrito qué falta medir antes de fijar el
despliegue.

**Estado: evaluación preliminar. El despliegue definitivo no está fijado.** Lo marcado «medir» o
«verificar» no se ha hecho y no se da por hecho.

## 1. Opciones

| Opción | Ubicación | A favor | En contra |
|---|---|---|---|
| **`us-east-1`** (N. Virginia) | Ashburn, EE. UU. | La región con el catálogo de servicios más completo y la primera en recibir los nuevos. Seis zonas de disponibilidad. Tiene una zona local en Miami (`us-east-1-mia-2a`), la ubicación de AWS más cercana al Caribe | Concentra una gran parte de la carga mundial de AWS. Ha tenido incidentes regionales amplios: el del 19-20 de octubre de 2025 duró unas 15 horas (§3) |
| `us-east-2` (Ohio) | Ohio, EE. UU. | Catálogo amplio, menos concentración; candidata natural a **región de recuperación** de `us-east-1` | Algo más lejos del Caribe (estimado, **medir**) |
| `mx-central-1` (México) | Querétaro, México | Región latinoamericana desde enero de 2025, tres zonas de disponibilidad | Catálogo menor, que hay que **verificar** servicio por servicio (Amazon MQ, Aurora, AWS Backup entre regiones). Latencia desde República Dominicana sin medir |
| `sa-east-1` (São Paulo) | Brasil | Necesaria para la residencia de datos de Brasil | Lejos de República Dominicana; no sirve como región inicial |
| Zona local de Miami | Miami, EE. UU. | Latencia más baja hacia el Caribe. AWS reporta 20 ms de media para un operador caribeño que la usa como respaldo | No es una región: servicios limitados (cómputo y almacenamiento en bloque). No aloja la base transaccional |

## 2. Latencia

Ninguna de las fuentes consultadas publica mediciones desde Santo Domingo hacia `us-east-1` ni hacia
Miami. Las referencias que hay:

- Miami ↔ Ashburn (la red de `us-east-1`): unos 27-28 ms de ida y vuelta, sin pérdida de paquetes
  (Hats Network).
- La salida internacional de República Dominicana va por cable submarino hacia Florida. Por tanto,
  la latencia a `us-east-1` sería, como mínimo, la de Santo Domingo a Miami más esos 27-28 ms.
  Es una **estimación, no una medición**.

Lo que se considera aceptable:

- La aplicación web tolera bien una latencia de red de decenas de milisegundos: el presupuesto de
  tiempo lo consume sobre todo el servidor ([09](09-calidad-y-confiabilidad.md)).
- El punto de venta de Retail funciona sin conexión ([08](08-aplicaciones-y-experiencia.md)). Una
  venta nunca espera a la red; solo la sincronización depende de ella.

**Medición requerida antes de fijar la región:**

| Qué | Cómo |
|---|---|
| Latencia de ida y vuelta (p50, p95, p99) | Desde al menos tres proveedores de internet dominicanos, en horario laboral, durante 7 días |
| Destinos | `us-east-1`, `us-east-2`, `mx-central-1` y la zona local de Miami |
| Herramientas | `mtr` y peticiones HTTPS reales a una instancia de prueba en cada destino |
| Criterio | p95 de red suficiente para el presupuesto de [09](09-calidad-y-confiabilidad.md) en la experiencia web |

## 3. Disponibilidad

- **SLO objetivo: 99,95 %**, es decir, unos 22 minutos de indisponibilidad al mes. Objetivos de
  recuperación: RPO ≤ 5 min y RTO ≤ 60 min ([ADR-0016](adr/0016-confiabilidad-y-observabilidad.md)).
- **Incidente de `us-east-1` del 19-20 de octubre de 2025** (resumen de AWS 101925):
  - una condición de carrera en la automatización de DNS de DynamoDB dejó vacío el registro del
    punto de acceso regional;
  - de ahí se propagó a los balanceadores y al lanzamiento de instancias EC2;
  - unas 15 horas de impacto, con tres períodos distintos.
- **Consecuencia para VIRTEX:** varias zonas de disponibilidad protegen de la caída de un centro de
  datos, no de un incidente regional. Un evento como ese consume el SLO de meses. Cumplir el RTO de
  60 minutos exige **una segunda región**:
  - copia continua de la base (Aurora Global Database o réplica entre regiones);
  - copias de seguridad en la otra región;
  - un procedimiento de conmutación ensayado.
- **Estabilidad estática:** el camino de una petición no depende de los planos de control
  regionales de AWS. No se lanzan instancias, no se cambia el DNS ni se lee configuración de un
  servicio regional para atender una venta. Así un incidente como el de octubre degrada la
  operación pero no la detiene.

## 4. Residencia de datos

**Verificar con abogado y contador local** todo este apartado. Las fuentes consultadas son
secundarias.

| Aspecto | Lo que dicen las fuentes | Pendiente |
|---|---|---|
| Datos personales (Ley 172-13) | No exige guardar los datos en el país. La transferencia al extranjero se admite con consentimiento del titular, para ejecutar un contrato o por tratados. Las fuentes no coinciden en la lista exacta de supuestos ni en el artículo que los fija | Dictamen sobre el texto vigente y el estado de su reforma. Cláusulas de consentimiento y de encargo de tratamiento en los términos del servicio |
| Conservación fiscal | El Código Tributario (art. 50, literal h) exige 10 años. La Ley 32-23 (art. 13) mantiene esa obligación para los comprobantes electrónicos. No se encontró obligación de conservarlos en el país | Confirmar con la DGII o con un contador si hay requisitos de ubicación o de acceso para la fiscalización |
| Clientes regulados (banca, seguros, sector público) | Pueden tener exigencias contractuales o sectoriales propias | Las resuelve el tenant: `residency_country` y una celda bridge o silo en la región exigida ([02](02-tenencia-y-datos.md)) |
| Otros mercados | Brasil (LGPD) y otros tienen reglas propias de transferencia | Se tratan en cada paquete de país ([07](07-localizacion.md)) |

## 5. Servicios que necesita una celda

| Necesidad | Servicio de AWS | `us-east-1` | Portabilidad |
|---|---|---|---|
| Contenedores | ECS en Fargate; EKS si un ADR lo justifica | Sí | Imágenes OCI |
| PostgreSQL con recuperación puntual y réplica entre regiones | Aurora PostgreSQL o RDS PostgreSQL | Sí | Protocolo PostgreSQL estándar |
| Caché | ElastiCache (Valkey o Redis OSS) | Sí | Protocolo Redis |
| Broker | Amazon MQ para RabbitMQ 4.x, colas *quorum* ([ADR-0022](adr/0022-rabbitmq-broker-inicial.md)) | Sí. **Verificar** en consola la versión 4.3 (anunciada en septiembre de 2026) | AMQP 0-9-1 |
| Objetos y copias inmutables | S3 con Object Lock; AWS Backup con *vault lock* y copia entre regiones | Sí | API de S3 |
| Claves y secretos | KMS (claves por cliente en bridge y silo); Secrets Manager | Sí | Detrás del puerto de secretos |
| Borde | CloudFront, WAF, Shield | Sí | — |
| Identidad | Keycloak en contenedores con su propia base ([ADR-0021](adr/0021-keycloak-proveedor-de-identidad.md)) | Sí | OIDC |
| Observabilidad | Colector OpenTelemetry hacia el servicio que se elija | Sí | OpenTelemetry |
| Salud (HIPAA) | Servicios elegibles bajo BAA ([ADR-0023](adr/0023-programa-de-cumplimiento.md)) | Sí | — |

Para `mx-central-1` y `us-east-2` se repite la tabla con la lista de servicios por región de AWS
antes de elegirlas.

## 6. Recomendación preliminar

1. Celda pool inicial en **`us-east-1`**, por catálogo de servicios y cercanía. Queda sujeta a la
   medición de latencia (§2) y al dictamen de residencia (§4).
2. **`us-east-2`** como región de recuperación en espera activa. Esto se decide junto con la
   inicial, no después: sin ella el RTO de 60 minutos no se cumple ante un incidente regional.
3. La zona local de Miami solo para componentes de borde que se beneficien de la latencia (por
   ejemplo, la pasarela de sincronización del punto de venta), y solo si la medición lo justifica.
   Nunca para la base transaccional.
4. Estabilidad estática en el camino de las peticiones (§3).

## 7. Lo que falta para fijar el despliegue

1. La medición de latencia del §2.
2. El dictamen legal y fiscal del §4.
3. Confirmar en consola las versiones de Amazon MQ (RabbitMQ 4.x) y de Aurora PostgreSQL en
   `us-east-1` y `us-east-2`.
4. Un ejercicio de restauración y de conmutación entre regiones, medido contra RPO ≤ 5 min y
   RTO ≤ 60 min.
5. El costo mensual de una celda en cada opción.
6. Registrar la elección final con un ADR que precise el despliegue de ADR-0020.

## Fuentes

- [AWS — Local Zones: características y ubicaciones](https://aws.amazon.com/about-aws/global-infrastructure/localzones/features/)
- [AWS — Nueva zona local en Miami (2024)](https://aws.amazon.com/about-aws/whats-new/2024/03/aws-new-local-zone-miami)
- [AWS — Caso de Liberty Latin America (zona local de Miami como respaldo)](https://aws.amazon.com/solutions/case-studies/liberty-latin-america-case-study)
- [AWS — Resumen del incidente de `us-east-1` del 20 de octubre de 2025](https://aws.amazon.com/message/101925)
- [ThousandEyes — Análisis del incidente de AWS del 20 de octubre de 2025](https://www.thousandeyes.com/blog/aws-outage-analysis-october-20-2025)
- [AWS — Región de México (Central) abierta](https://aws.amazon.com/blogs/aws/now-open-aws-mexico-central-region)
- [Hats Network — Latencia Ashburn ↔ Miami](https://hatsnet.io/docs/network/latency/pairs/iad-mia-rtt)
- [AWS — Amazon MQ admite RabbitMQ 4.3](https://aws.amazon.com/about-aws/whats-new/2026/09/amazon-mq-rabbitmq-43/)
- [AWS — Amazon MQ: RabbitMQ 4](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/rabbitmq-4.md)
- [PHLaw — Ley 172-13 sobre protección de datos personales](https://phlaw.com/es/ley-172-13-sobre-proteccion-de-datos-personales/)
- [DGII — Consulta técnica 18 (diciembre de 2023): conservación de documentos](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202023/Diciembre/Consulta%2018-Conservaci%C3%B3n%20de%20documentos.pdf)
- [Siempre al día — Conservación de documentos para efectos fiscales](https://siemprealdia.co/republica-dominicana/impuestos/conservacion-de-documentos-para-efectos-fiscales/)
