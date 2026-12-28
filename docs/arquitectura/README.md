# VIRTEX — Architecture Master Plan

**Versión 1.0 · 29 de noviembre de 2026 · Estado: línea base aprobada por el responsable del producto.**

Este directorio es la **referencia obligatoria** para todo desarrollo de VIRTEX. Lo que aquí se decide
se cumple; lo que se quiera hacer distinto se propone con un ADR nuevo que reemplace al anterior
(ADR-0001). Ningún equipo cambia una decisión de la línea base sin ese registro.

## Cómo leerlo

- **Normativo.** «Debe» y «no debe» son obligatorios. «Conviene» es una recomendación que se puede
  apartar con justificación escrita en la revisión.
- **Basado en evidencia.** Cada capítulo distingue el **estado actual** —medido en el código, con la
  ruta o la puerta que lo prueba— del **estado objetivo**. Ninguna capacidad se da por existente sin
  una prueba que la demuestre (innegociable 10).
- **Vivo.** Cada fase de la hoja de ruta actualiza el estado actual de los capítulos que toca, en el
  mismo commit que cambia el código.

## Mapa

| Documento | Contenido |
|---|---|
| [00 · Línea base de decisiones](00-linea-base.md) | Decisiones, innegociables con su control y las decisiones resueltas el 2026-11-29 |
| [01 · Contexto y contenedores (C4)](01-c4-contexto-y-contenedores.md) | Niveles 1 a 3 del modelo C4: hoy y destino |
| [02 · Tenencia y datos](02-tenencia-y-datos.md) | Organization → Tenant → Legal Entity → Branch sobre la RLS actual; licencias; migración |
| [03 · Dominios y contextos acotados](03-dominios-y-contextos.md) | Dominios, propiedad de datos, dependencias permitidas, metas de frontera |
| [04 · Integración interna](04-integracion-interna.md) | Contratos tipados, eventos de dominio e integración, outbox, idempotencia, trazabilidad |
| [05 · Seguridad y cumplimiento](05-seguridad-y-cumplimiento.md) | Zero Trust, identidad, autorización, datos, aplicación, operación, ruta de certificación |
| [06 · Infraestructura y operación](06-infraestructura-y-operacion.md) | Plano de control, celdas, niveles pool/bridge/silo, IaC, copias y recuperación |
| [07 · Localización](07-localizacion.md) | Motor de localización, vigencia de reglas, matriz de países y estados de madurez |
| [08 · Aplicaciones y experiencia](08-aplicaciones-y-experiencia.md) | Familia de aplicaciones por vertical, portal, diseño compartido, Retail |
| [09 · Calidad, confiabilidad y criterios de salida](09-calidad-y-confiabilidad.md) | Pruebas obligatorias, puertas, SLO, RPO/RTO, observabilidad, definición de terminado |
| [10 · APIs, integraciones y marketplace](10-apis-e-integraciones.md) | API pública versionada, OAuth, claves, webhooks firmados, SDK, gobierno de extensiones |
| [11 · Datos, analítica e IA](11-datos-analitica-e-ia.md) | Plataforma de datos separada de la transaccional, linaje, límites de la IA |
| [12 · Hoja de ruta](12-hoja-de-ruta.md) | Fases 0 a 7 con entregables, dependencias y criterios de aceptación |
| [13 · Evaluación de la región en AWS](13-evaluacion-region-aws.md) | `us-east-1` para República Dominicana: latencia, disponibilidad, residencia y servicios; lo que falta medir |
| [14 · Registro de riesgos](14-registro-de-riesgos.md) | Matriz de riesgos con controles, nivel residual, tratamiento y responsable; política de aceptación |
| [15 · Productos verticales](15-productos-verticales.md) | Los doce verticales: el marco, las capacidades compartidas que necesitan (matriz generada del código), su dominio y su secuencia |
| [ADR](adr/README.md) | Registro de decisiones de arquitectura (ADR-0001 a ADR-0033, ADR-0047 y ADR-0048) |
| [Glosario](glosario.md) | Vocabulario común y su nombre físico en el código |

## Relación con otros documentos

- `docs/plataforma/01-evaluacion-de-la-propuesta.md` — la evaluación de la propuesta frente al
  código (29-11-2026) de la que parte este plan.
- `docs/plataforma/business-network/` — la propuesta de VIRTEX Business Network: la original palabra
  por palabra, la versión corregida, los cambios con su justificación y el análisis inicial
  (20-12-2026). Su decisión es [ADR-0032](adr/0032-virtex-business-network.md).
- `docs/plataforma/api-platform/` — la propuesta de VIRTEX API Platform, la API pública: la original
  palabra por palabra, la versión corregida, los cambios con su justificación y el análisis (20-12-2026).
  Su decisión es [ADR-0033](adr/0033-virtex-api-platform.md).
- `docs/plataforma/implantacion-conjunta-api-y-business-network.md` — cómo se implantan juntas la API
  pública y Business Network: las bases que comparten, el orden y las reglas (21-12-2026).
- `docs/plataforma/plataforma-documental/` — la propuesta de plataforma documental (archivos, diseños y
  documentos emitidos): la original palabra por palabra, la versión corregida, los cambios con su
  justificación y el análisis (28-12-2026). Su decisión es [ADR-0048](adr/0048-plataforma-documental.md).
- `docs/plataforma/padron-rnc/` — el padrón de contribuyentes de la DGII como registro oficial del
  mercado RD, con sus mediciones y evidencias (20-12-2026). Su decisión es
  [ADR-0047](adr/0047-padron-de-contribuyentes-dgii.md).
- `docs/auditorias/2026-11-07-auditoria-madurez-construccion-produccion/` — la auditoría cuyo cierre
  es la fase 0. Su `10-verificacion-de-cierre.md` es la medida del avance.
- `docs/ESTANDAR_DE_INGENIERIA.md`, `docs/ARQUITECTURA_MERCADOS.md`, `docs/extensions.md`,
  `docs/DEPLOYMENT.md` — estándares vigentes que este plan no reemplaza: los cita y los amplía.
- `tools/verify/module-boundaries.config.mjs` — la declaración ejecutable de las fronteras entre
  módulos. Cuando este plan y ese archivo difieran, se corrige el archivo o se registra un ADR.

## Restricciones del entorno de desarrollo

Lo que este plan pide fuera del código —cuentas cloud, certificados fiscales, homologación con
autoridades, auditorías de certificación— se prepara aquí (código, IaC, procedimientos, pruebas) y
se aplica fuera, con las credenciales y los procesos de la organización. En este repositorio rigen:
solo desarrollo, datos `QA-`, `EXTERNAL_EFFECTS=none`, ningún secreto en el código ni en los
documentos, y todo lo regulatorio **a verificar con contador o abogado local**.
