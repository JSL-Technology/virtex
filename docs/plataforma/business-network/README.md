# VIRTEX Business Network

**Fecha:** 2026-12-20 · **Estado:** `planned` · propuesta, sin cambios en el código ·
**Decisión:** [ADR-0032](../../arquitectura/adr/0032-virtex-business-network.md) (propuesta)

VIRTEX Business Network es la red para que las empresas que usan VIRTEX se reconozcan, se conecten e
intercambien información, y cada una conserve sus datos, sus operaciones y sus responsabilidades. Esta
carpeta guarda la propuesta del responsable del producto, su versión corregida y el análisis que llevó a
ella. Todo lo regulatorio queda **a verificar con contador o abogado local**.

## Qué leer primero

1. [02 · Cambios y justificación](02-cambios-y-justificacion.md), sección «Respuesta corta»: la propuesta
   se mantiene en casi todo, cambian 10 puntos, se agregan 8 piezas y las fases conservan su orden.
2. [01 · Propuesta corregida](01-propuesta-corregida.md): la especificación vigente.

## Documentos

| Documento | Qué es |
|---|---|
| [00 · Propuesta original](00-propuesta-original.txt) | La propuesta tal como se presentó, palabra por palabra, en texto plano |
| [01 · Propuesta corregida](01-propuesta-corregida.md) | La original completa, con los 10 cambios (✎) y las 8 adiciones (➕) marcados en su sitio. Es la especificación vigente |
| [02 · Cambios y justificación](02-cambios-y-justificacion.md) | Qué cambia y por qué, qué se mantiene, cómo quedan las fases, lo que se escribió de más al aplicar los cambios y las líneas de la original que cambiaron |
| [03 · Análisis inicial](03-analisis-inicial.md) | El primer análisis: competencia, qué hacer y qué no, pros y contras, problemas que resuelve y que puede crear, y cómo funcionaría. Donde difiere de 01 y 02, prevalecen ellos |
| [herramientas/generar-propuesta-corregida.py](herramientas/generar-propuesta-corregida.py) | Genera 01 a partir de 00 y comprueba que no se pierde nada |

El padrón de contribuyentes de la DGII, que la red usa como fuente oficial y nunca como directorio, es una
capacidad general del mercado RD. Está documentado aparte, en [el padrón RNC de la DGII](../padron-rnc/README.md),
con su decisión en [ADR-0031](../../arquitectura/adr/0031-padron-de-contribuyentes-dgii.md).

## Cómo se garantiza que la versión corregida no omite nada

01 no se escribió a mano. Se genera desde 00 con la herramienta de esta carpeta:

- Cada cambio es un reemplazo exacto cuyo texto original debe aparecer **una sola vez**. Si no aparece, o
  aparece más de una vez, la generación falla.
- Al terminar, comprueba que toda línea de la original sigue en la corregida, salvo las que un cambio
  reescribe a propósito. Si falta otra, falla.
- El formato Markdown (títulos, tablas e identificadores como código) no cambia ninguna palabra.

Para regenerarla y comprobarla, desde la raíz del repositorio:

```bash
python3 -I docs/plataforma/business-network/herramientas/generar-propuesta-corregida.py \
  docs/plataforma/business-network/00-propuesta-original.txt \
  docs/plataforma/business-network
git diff --exit-code docs/plataforma/business-network/01-propuesta-corregida.md
```

Debe imprimir `60 reemplazos aplicados`, `líneas reescritas a propósito: 31` y `ok`, y `git diff` no debe
mostrar cambios. Esas 31 líneas distintas son 33 líneas de la original, porque «- Tenant.» y
«- Contexto de organización.» se reescribieron en dos lugares cada una. Las 33, con su número de línea, están en
[02](02-cambios-y-justificacion.md#líneas-de-la-versión-original-que-cambiaron), y una comparación línea por
línea independiente (`difflib`) da las mismas.

Un tercer argumento opcional, una carpeta de trabajo, recibe además el texto plano corregido y la lista de
líneas reescritas.

## Lo que decide quién

Según [ADR-0026](../../arquitectura/adr/0026-delegacion-de-decisiones-tecnicas.md):

- **El responsable del producto** decide si la red se construye, cuándo y todo lo comercial: precios,
  planes y lo que se anuncia (sección 22 de la propuesta).
- **La dirección técnica** decide el diseño, dentro de lo que fija ADR-0032.

## Lo que falta antes de construir

- Aceptar ADR-0031 y ADR-0032.
- La fase 0 de la propuesta corregida: el análisis de amenazas, la evaluación de privacidad y la solicitud
  de opinión legal.
- El registro oficial de contribuyentes (fase 1 nueva), y en paralelo la bandeja común de eventos, el
  inicio de sesión para usuarios de fuera y la API pública.

## Evidencia

Las cifras del padrón se midieron sobre el archivo de la DGII del 19/12/2026. Las mediciones, los scripts y
los archivos de terceros están en [../padron-rnc/evidencias/](../padron-rnc/evidencias/README.md). Las
búsquedas web hechas para el análisis están en [../busquedas-web-2026-12-20.md](../busquedas-web-2026-12-20.md).
Las fuentes que no se pudieron descargar desde la sesión de desarrollo están en
[../fuentes-por-descargar.md](../fuentes-por-descargar.md).
