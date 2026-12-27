# VIRTEX API Platform

**Fecha:** 2026-12-20 · **Estado:** `planned` · aceptada el 2026-12-27 y en cola, sin cambios en el código ·
**Decisión:** [ADR-0033](../../arquitectura/adr/0033-virtex-api-platform.md) (aceptada)

VIRTEX API Platform es la API pública de VIRTEX y todo lo que la rodea: aplicaciones e instalaciones,
identidad OAuth, webhooks, portal de desarrolladores, sandbox, SDK, cuotas, observabilidad, gobierno y
marketplace. Es lo que ADR-0017 ya decidió construir. Esta carpeta guarda la propuesta del responsable del
producto, su versión corregida y el análisis que llevó a ella. Todo lo regulatorio queda **a verificar con
contador o abogado local**.

## Qué leer primero

1. [02 · Cambios y justificación](02-cambios-y-justificacion.md), sección «Respuesta corta»: la propuesta
   se mantiene en casi todo, cambian 14 puntos, se agregan 11 piezas y las fases conservan su orden, pero
   pasan a depender de lo que necesitan.
2. [01 · Propuesta corregida](01-propuesta-corregida.md): la especificación vigente.
3. [Plan de implantación conjunta con Business Network](../implantacion-conjunta-api-y-business-network.md):
   cómo se construyen las dos sobre las mismas bases.

## Documentos

| Documento | Qué es |
|---|---|
| [00 · Propuesta original](00-propuesta-original.txt) | La propuesta tal como se presentó, palabra por palabra, en texto plano |
| [01 · Propuesta corregida](01-propuesta-corregida.md) | La original completa, con los 14 cambios (✎) y las 11 adiciones (➕) marcados en su sitio. Es la especificación vigente |
| [02 · Cambios y justificación](02-cambios-y-justificacion.md) | Qué cambia y por qué, qué se mantiene, qué se retira del análisis, cómo quedan las fases, lo que se escribió de más al aplicar los cambios y las líneas de la original que cambiaron |
| [03 · Análisis inicial](03-analisis-inicial.md) | Lo que VIRTEX ya tiene, competencia, robustez y escalabilidad, qué hacer y qué no, pros y contras, problemas que resuelve y que puede crear, y cómo funcionaría. Donde difiere de 01 y 02, prevalecen ellos |
| [herramientas/generar-propuesta-corregida.py](herramientas/generar-propuesta-corregida.py) | Genera 01 a partir de 00 y comprueba de tres formas que no se pierde nada |
| [evidencias/](evidencias/README.md) | Copias de OpenAPI, Standard Webhooks, CloudEvents, el OWASP API Security Top 10 y la autorización de MCP, con su licencia, su huella SHA-256 y lo que respalda cada una. Corrigieron tres datos del análisis el 21-12-2026 |

## Cómo se garantiza que la versión corregida no omite nada

01 no se escribió a mano. Se genera desde 00 con la herramienta de esta carpeta:

- Cada cambio es un reemplazo de líneas enteras cuyo texto original debe aparecer **una sola vez**, y dos
  reemplazos no pueden tocar la misma línea. Si no, la generación falla.
- Al terminar, lo comprueba de tres formas independientes. Si alguna no cuadra, falla:
  - **por recuento:** las líneas del resultado tienen que ser las de la original, menos lo que quitó cada
    reemplazo y más lo que puso, contando las repetidas;
  - **por comparación:** una comparación línea por línea (`difflib`) tiene que encontrar exactamente las
    líneas reescritas a propósito, ni una más ni una menos;
  - **contra 02:** la tabla «Líneas de la versión original que cambiaron» de 02 tiene que listar
    exactamente esas líneas, con su número, su sección y su texto.
- La propuesta ya venía en Markdown, así que su formato no se toca.

Para regenerarla y comprobarla, desde la raíz del repositorio:

```bash
python3 -I docs/plataforma/api-platform/herramientas/generar-propuesta-corregida.py \
  docs/plataforma/api-platform/00-propuesta-original.txt \
  docs/plataforma/api-platform
git diff --exit-code docs/plataforma/api-platform/
```

Debe imprimir `100 reemplazos aplicados`, `líneas reescritas a propósito: 99`,
`comprobación por recuento: ok`, `comprobación por diff: ok`, `tabla de 02-cambios-y-justificacion.md: ok`
y `ok`, y `git diff` no debe mostrar cambios. Las 99 líneas, con su número, están en
[02](02-cambios-y-justificacion.md#líneas-de-la-versión-original-que-cambiaron). La misma herramienta
acepta como entrada el mensaje tal como se pegó en la conversación (las líneas entre `document:` y la
etiqueta de cierre) y produce el mismo 00, byte a byte.

Un tercer argumento opcional, una carpeta de trabajo, recibe además el texto corregido, la lista de líneas
reescritas y la tabla para 02.

## Lo que decide quién

Según [ADR-0026](../../arquitectura/adr/0026-delegacion-de-decisiones-tecnicas.md):

- **El responsable del producto** decide si la API se construye, cuándo y todo lo comercial: planes,
  cuotas, precios, SLA, aplicaciones públicas y comisiones del marketplace, y el programa de partners.
  También confirma el subdominio `api.virtex.com`, porque ADR-0014, que fija los subdominios, es suyo.
- **La dirección técnica** decide el diseño, dentro de lo que fija ADR-0033.

Las decisiones pendientes, con una recomendación para cada una, están en
[03, sección 7](03-analisis-inicial.md#7-decisiones-que-necesito-de-ti).

## Lo que falta antes de construir

- Aceptar ADR-0033.
- La fase 1 de la propuesta corregida: el modelo de amenazas, la evaluación de impacto en la privacidad y
  la opinión legal.
- Los entregables de la hoja de ruta de los que depende: 1.2 (identidad con Keycloak), 1.6 (bandeja de
  salida y de entrada, y el puerto `MessageBus`), 1.7 (OpenTelemetry) y 1.9 (programa de seguridad).
- El pedido de venta en el dominio de ventas, antes de exponer pedidos (cambio 13). Business Network también
  lo necesita, para recibir órdenes.

Las bases que la API comparte con Business Network se construyen una sola vez, en el orden del
[plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

## Hallazgos en el código

Al contrastar la propuesta con el código aparecieron seis cosas que conviene corregir aunque la API no se
construya todavía. Están detalladas en 02:

- `idempotency_records` nunca se limpia: el comentario de la entidad menciona un barrido que no existe
  (adición 4).
- La base de datos no impide modificar `stock_movements`, como sí hace con el libro mayor, la auditoría y
  los documentos emitidos (adición 4).
- `audit_logs` no guarda el tipo de actor, la instalación, el cliente OAuth ni la traza (adición 7).
- Los 19 eventos de negocio se emiten sin bandeja de salida: si el proceso cae entre el commit y el envío,
  se pierden (cambio 2).
- El comentario de cabecera de `i18n/i18n-exception.filter.ts` describe el error con `message`, y el
  filtro devuelve `messageKey` y `params` (02, «Lo que se retira del análisis inicial»).
- El servidor OAuth del MCP envía el `iss` del RFC 9207 en sus respuestas de autorización
  (`ai/mcp/mcp-oauth.controller.ts`, líneas 108 a 114), pero sus metadatos (`ai/mcp/mcp-urls.ts`,
  `oauthMetadata`) no traen `authorization_response_iss_parameter_supported: true`. La revisión de MCP del
  28-07-2026 exige ese anuncio a quien envía `iss`, y sin él un cliente no puede rechazar una respuesta que
  llegue sin `iss` (02, cambio 12 y
  [actualización del 21-12-2026](02-cambios-y-justificacion.md#actualización-del-21-12-2026--lo-que-corrigieron-las-copias-de-las-especificaciones)).

## Evidencia

Las 36 búsquedas web hechas para el análisis, con sus resúmenes y enlaces, están en
[../busquedas-web-api-platform-2026-12-20.md](../busquedas-web-api-platform-2026-12-20.md). Las copias de
las especificaciones que se pudieron descargar, con su licencia y su huella, están en
[evidencias/](evidencias/README.md). Las fuentes oficiales que no se pudieron descargar desde la sesión de
desarrollo están en [../fuentes-por-descargar.md, sección 7](../fuentes-por-descargar.md#7-virtex-api-platform).
El código y los documentos de arquitectura citados están en la sección «Evidencia» de
[02](02-cambios-y-justificacion.md#evidencia).
