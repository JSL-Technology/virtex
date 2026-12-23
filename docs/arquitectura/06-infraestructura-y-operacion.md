# 06 · Infraestructura y operación

Decisiones: [ADR-0011](adr/0011-infraestructura-celdas.md) y [ADR-0020](adr/0020-aws-proveedor-cloud.md).
Infraestructura cloud de nivel empresarial, declarativa y reproducible, preparada para varias
regiones sin desplegarlas todas el primer día. **AWS** es el proveedor principal, con Terraform y
portabilidad razonable: el código habla protocolos estándar y ningún SDK de AWS sale de un
adaptador. La región inicial se fija con la evaluación de [13](13-evaluacion-region-aws.md).

## 1. Estado actual

Un solo origen sirve la API, el ERP y el POS (`docs/DEPLOYMENT.md`). Hay integración continua
(GitHub Actions: `ci.yml` con ~50 puertas, `codeql.yml`, `desktop-release.yml`, `ai-eval.yml`),
un `docker-compose.test.yml` y las cuatro imágenes de cada versión. La infraestructura de la primera
celda, en dos regiones de AWS, está escrita y probada con AWS simulado (`deploy/terraform/`), **sin
aplicar**: no hay cuentas. La restauración se ensaya cada semana en CI, sobre una base pequeña
(`docs/operacion/recuperacion-ante-desastres.md`). **No hay** entrega continua ni más de una celda.

## 2. Plano de control y celdas

| Componente | Alcance | Contiene |
|---|---|---|
| **Plano de control global** | Uno | Organizaciones, tenants, suscripciones y licencias, catálogo de productos y regiones, ubicación de cada tenant, aprovisionamiento, borde global (DNS, CDN, WAF) |
| **Celda** (deployment stamp) | Varias por región | API y workers, PostgreSQL con réplicas, Redis, almacenamiento de objetos, copias en otra región, telemetría |

Reglas:

1. **Capacidad acotada.** Cada celda tiene un máximo de tenants, de empresas y de transacciones por
   segundo. Llegado el umbral se abre una celda nueva; no se agranda una celda sin límite.
2. **Falla contenida.** Una incidencia en una celda no alcanza a otra. Ninguna petición de negocio
   cruza celdas.
3. **El plano de control no está en el camino crítico.** La celda guarda en caché la ubicación, las
   licencias y las claves públicas del IdP; si el plano de control cae, las celdas siguen vendiendo.
4. **Región inicial**: la que sirva mejor a los clientes dominicanos con la residencia de datos que
   la ley y los contratos exijan. Las demás regiones se abren por demanda.

**En el monolito** el plano de control es el esquema `control_plane` de la misma base (ADR-0005,
[02 §2](02-tenencia-y-datos.md)):

- `control_plane.cells` registra la celda que existe hoy, `primary` (pool, sin tope);
- una empresa nueva se coloca en la primera celda pool activa con capacidad (`max_tenants`). Con
  todas llenas o drenando, el alta se rechaza en vez de sobrecargar una;
- abrir una celda es añadir su fila y su despliegue, y drenar una (`DRAINING`) deja de colocar
  tenants en ella.

## 3. Niveles de aislamiento

| Nivel | Infraestructura | Cliente típico | Qué es dedicado |
|---|---|---|---|
| **Pool** | Celda compartida, aislamiento lógico (RLS por empresa) | Estándar | Nada |
| **Bridge** | Celda compartida con recursos parcialmente dedicados | Enterprise | Base de datos (o clúster) y claves de cifrado propias; aplicaciones compartidas |
| **Silo** | Celda dedicada | Enterprise de alta exigencia | Todo: aplicaciones, base, caché, archivos, claves, ventana de mantenimiento |

Es el **mismo producto** desplegado de tres maneras: la misma imagen, las mismas migraciones y la
misma IaC con otros parámetros. Mover un tenant de nivel es el procedimiento de mudanza de
[02 §8](02-tenencia-y-datos.md).

## 4. Infraestructura como código

- **Terraform** con módulos por capa: red, base de datos, caché, almacenamiento de objetos,
  ejecución de contenedores, secretos y claves, observabilidad, borde.
- **Interfaz común y adaptadores por proveedor**: el módulo `celda` declara lo que necesita; cada
  proveedor lo implementa. La prueba de concepto de la evaluación de proveedor construye la misma
  celda en dos de ellos.
- **Entornos**: desarrollo, pruebas, preproducción y una configuración por celda de producción. Lo
  que cambia entre ellos son variables, nunca código.
- **Revisión**: todo cambio de infraestructura pasa por la misma revisión que el código, con el plan
  de Terraform adjunto y una política que impide recursos públicos no declarados.
- **En este repositorio**: `deploy/terraform/` describe la primera celda en cuatro pilas, según lo que
  cambia a la vez: el estado, los datos, lo que atiende en una región y el borde. CI la valida, prueba
  lo que debe seguir siendo cierto y comprueba que la API arrancaría con lo que recibe
  (`tools/ci/infrastructure.sh`). Aplicarla requiere cuentas y credenciales que este entorno no tiene.
  La separación por proveedor se hará con el segundo, no antes.

## 5. Ejecución

- **Contenedores** Docker para la API, los workers (la misma imagen con otro punto de entrada), el
  motor de IA y los sitios de las aplicaciones.
- **Orquestación**: contenedores administrados mientras la operación sea simple; Kubernetes cuando el
  número de celdas, de procesos o de requisitos de red lo justifique, con un ADR.
- **Escalado**: API y workers por separado; la base verticalmente y con réplicas de lectura para
  informes; la analítica fuera de la base transaccional (ADR-0018).

## 6. Secretos y claves

- Ningún secreto en el repositorio, en imágenes ni en registros (vigente: `verify:env-schema` y la
  regla de este repositorio). Un gestor central de secretos entrega cada uno al proceso que lo
  necesita, con rotación.
- KMS para las claves de cifrado, con cifrado por sobres: la clave de datos de cada tenant silo o
  bridge está cifrada por una clave maestra que nunca sale del KMS.

## 7. Despliegue

| Práctica | Regla |
|---|---|
| Entrega continua | Cada cambio que pasa las puertas produce un artefacto inmutable y firmado |
| Despliegue progresivo | Primero una celda canario, luego el resto por oleadas, con verificación automática de los SLO entre oleadas |
| Reversión | Inmediata a la versión anterior; por eso cada migración es compatible hacia atrás durante una versión (expandir y contraer) |
| Migraciones | Versionadas, probadas al revertir (`migration:revert`) y sobre una base con datos (`verify:upgrade-path`); ninguna bloquea una tabla grande sin un plan escrito |
| Banderas de despliegue | Para activar una capacidad por celda, tenant o porcentaje, separadas de las licencias |

## 8. Copias de seguridad y recuperación

| Control | Regla |
|---|---|
| Copias automáticas | Recuperación puntual (registro de transacciones continuo) más copias completas diarias |
| Inmutables | Copias con bloqueo de retención (WORM) en otra cuenta y otra región |
| Restauración probada | Ejercicio programado de cada celda, al menos trimestral, con el RPO y el RTO medidos y registrados; el 100 % de los ejercicios programados se ejecuta |
| Granularidad | Restauración de una celda completa y, en el nivel silo, de un tenant |
| Objetivos iniciales | Servicios críticos: RPO ≤ 5 min, RTO ≤ 60 min; los finales por criticidad de dominio ([09 §4](09-calidad-y-confiabilidad.md)) |

## 9. Observabilidad

OpenTelemetry en la API, los workers y el motor de IA: trazas con contexto W3C, métricas
(se conserva `prom-client` como exportador durante la transición) y registros estructurados con el
identificador de traza. Un colector por celda envía al backend de observabilidad elegido con el
proveedor. Tableros por producto y servicio, SLO con presupuestos de error y alertas con
responsable (ADR-0016).

## 10. Procedimientos operativos

Cada servicio crítico tiene un runbook versionado junto al código: síntomas, diagnóstico, acciones,
escalamiento y verificación posterior. Se ensayan en los simulacros de incidentes.
