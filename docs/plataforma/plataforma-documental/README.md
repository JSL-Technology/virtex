# Plataforma documental

**Fecha:** 2026-12-28 · **Estado:** `planned` · encargada, sin cambios en el código todavía · **Decisión:** [ADR-0048](../../arquitectura/adr/0048-plataforma-documental.md) (aceptada)

Un solo sitio para los archivos, los diseños y los documentos emitidos de VIRTEX, cada uno con sus reglas. Esta carpeta guarda la propuesta del responsable del producto, su versión corregida y el análisis. Todo lo regulatorio queda
**a verificar con contador o abogado local [PC]**.

## Qué leer primero

1. [02 · Cambios y justificación](02-cambios-y-justificacion.md), «Respuesta corta» y «La nota»: el problema es real, la propuesta merece un 8 y cambian 18 puntos.
2. [03 · Análisis](03-analisis-inicial.md), secciones 1 y 7: la evidencia y la única decisión que es del responsable del producto.
3. [01 · Propuesta corregida](01-propuesta-corregida.md): la especificación vigente.

## Documentos

| Documento | Qué es |
|---|---|
| [00 · Propuesta original](00-propuesta-original.txt) | La propuesta tal como se presentó, palabra por palabra |
| [01 · Propuesta corregida](01-propuesta-corregida.md) | La original completa, con los 18 cambios (✎) y las 10 adiciones (➕) en su sitio |
| [02 · Cambios y justificación](02-cambios-y-justificacion.md) | La nota, qué se mantiene, qué cambia y por qué, las etapas y las líneas que cambiaron |
| [03 · Análisis](03-analisis-inicial.md) | Si el problema es real, qué tiene ya VIRTEX, competencia, pros y contras, riesgos y cómo funcionaría |
| [04 · Encargo de construcción](04-encargo-de-construccion.txt) | El encargo del 28-12-2026, palabra por palabra: todo el alcance, los dos editores y los trece puntos para darlo por terminado |
| [herramientas/generar-propuesta-corregida.py](herramientas/generar-propuesta-corregida.py) | Genera 01 desde 00 y comprueba que no se pierde nada |

El primer documento que se presentó, más corto, está guardado en la
[auditoría del 21-12-2026](../../auditorias/2026-12-21-auditoria-responsabilidades-modulos/evidencias/documento-pegado.md), con cada afirmación comprobada.

## Cómo se garantiza que la versión corregida no omite nada

01 no se escribió a mano. Cada cambio reemplaza líneas enteras cuyo texto original debe aparecer una sola vez, y dos cambios no pueden tocar la misma línea. Al terminar se comprueba por recuento, por comparación (`difflib`) y contra la tabla de 02. Como la propuesta venía en texto
plano, una cuarta comprobación exige que darle títulos y tablas no cambie ninguna palabra. Si algo no cuadra, falla.

```bash
python3 -I docs/plataforma/plataforma-documental/herramientas/generar-propuesta-corregida.py \
  docs/plataforma/plataforma-documental/00-propuesta-original.txt \
  docs/plataforma/plataforma-documental
git diff --exit-code docs/plataforma/plataforma-documental/
```

Debe imprimir `58 reemplazos aplicados`, `líneas reescritas a propósito: 103`, cuatro comprobaciones `ok` y un `ok` final, y `git diff` no debe mostrar cambios.

## Lo que decide quién

Según [ADR-0026](../../arquitectura/adr/0026-delegacion-de-decisiones-tecnicas.md):

- **El responsable del producto** decidió que una empresa tendrá los dos editores, el visual y el de HTML y CSS ([03, sección 7](03-analisis-inicial.md#7-la-decisión-que-necesito-de-ti)). Le queda lo comercial: en qué planes y a qué precio.
- **La dirección técnica** decide el diseño, dentro de lo que fija ADR-0048.

## Cuándo se construye

Entera, por el [encargo del 28-12-2026](04-encargo-de-construccion.txt). Las etapas dicen el orden, no lo que se deja para después:

- **Las etapas 1 a 5 son el Bloque 6 de las correcciones**: corrigen defectos de hoy y son la base de lo demás. Van en el orden de [02](02-cambios-y-justificacion.md#cómo-quedan-las-etapas).
- **Las etapas 6 a 10 siguen sin pausa**, con lo que el encargo añade a la propuesta: firma electrónica y digital, sellado de tiempo, validación de certificados, retención, *legal hold*, disposición y búsqueda documental.
- API Platform y Business Network usan el registro de archivos y el archivo emitido (etapas 2 y 4), así que estas van antes, como dice el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md#lo-que-se-construye-una-sola-vez).

## Hallazgos en el código

Los cinco que nacen de aquí ([SD-01](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-01), [SD-05](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-05),
[SD-11](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-11), [SD-12](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-12) y
[SD-13](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-13)) y los otros quince que aparecieron al buscar el mismo problema en todos los módulos están, con capturas, en la
[auditoría de conceptos sin dueño](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/README.md).

## Evidencia

- Las búsquedas web del análisis: [registro del 28-12-2026](../busquedas-web-plataforma-documental-2026-12-28.md).
- Las fuentes que no se pudieron descargar: [sección 9 de la lista](../fuentes-por-descargar.md#9-plataforma-documental).
- Las capturas y las hojas de OWASP descargadas están en las dos auditorías citadas, con su huella; no se duplican aquí.
