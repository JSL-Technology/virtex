# Cómo se miró, qué se descartó y hasta dónde llega

## Qué se recorrió

| Capa | Qué | Cuánto |
|---|---|---:|
| Base de datos | Tablas que pertenecen a una empresa | 203 |
| Servidor | Archivos leídos por el compilador | 1,998 |
| | Entidades y columnas, una por una | 273 y 2,907 |
| | Campos de las peticiones | 1,940 |
| | Rutas | 994 |
| | Archivos en los que se buscaron decisiones por nombre | 2,118 |
| Permisos | Del catálogo de la empresa | 170 |
| Cliente web y caja | Archivos | 1,141 |
| | Componentes y directivas; sus entradas y salidas | 404 y 596 |
| Motor de IA | Archivos de Python | 21 |

Encima de eso, lectura de código: cada columna, campo, permiso o ruta que un detector señaló se abrió antes de llamarla hallazgo. Y diez recorridos en vivo, con datos `QA-`, de los que salen las catorce capturas.

## Las herramientas

Todas están en [`herramientas/`](herramientas/) y se pueden volver a pasar. Leen el código con el compilador de TypeScript, no con búsquedas de texto, porque «¿alguien usa esto?» no se
contesta con `grep`: la misma palabra está en un comentario, en una traducción y en otra entidad.

| Herramienta | Contesta | Tarda |
|---|---|---:|
| `consumidores.cjs` | Por cada columna: quién la escribe, quién la devuelve, quién filtra por ella y **quién decide algo con ella**; también en SQL, plantillas, vistas, disparadores y el motor de IA | 36 s |
| `entradas-ignoradas.cjs` | Qué campos de una petición se aceptan y nadie lee | 20 s |
| `decisiones-por-texto.cjs` | Dónde se decide comparando un nombre o un texto libre | 25 s |
| `permisos-sin-efecto.mjs` | Qué permisos no pide ninguna ruta | 2 s |
| `rutas-sin-pantalla.mjs` | Qué rutas no llama ninguna pantalla. Usa los mismos lectores que `verify:wire-contracts` | 15 s |
| `piezas-del-cliente.mjs` | Entradas sin enlazar, salidas sin oyente, métodos y botones sin uso | 6 s |
| `rastro.mjs` y `tablas-de-empresa.sql` | Qué tablas de una empresa no dejan rastro | 1 s |
| `capturas.js` | Repite cada recorrido en vivo y su captura | — |
| `matriz.py` | Escribe [02-matriz-por-modulo.md](02-matriz-por-modulo.md) y falla si una carpeta no tiene veredicto | 1 s |

## Lo que se miró y no es un defecto

Tan útil como lo encontrado: evita que la próxima auditoría lo vuelva a levantar.

- **Los límites de IA** (`AiOrganizationSettings`): parecen sin lector porque se copian a otro tipo antes de aplicarse. Se aplican.
- **La obligación de identificar al comprador** según el tipo de comprobante: se lee del mercado (`markets/<cc>/documents.ts`), no de la tabla. Se cumple.
- **`DimensionRule.isRequired`**, el depósito por omisión de una persona, la prioridad de una regla de conciliación, el PLU de balanza, el contador de una llave de acceso y el
  régimen fiscal de un proveedor: todos tienen efecto.
- **Los diarios contables que se buscan por código** (`journals.service.ts:73-100`): el código está protegido y no se puede cambiar. Es la forma correcta de lo que [SD-01](01-hallazgos.md#sd-01) hace mal.
- **La expresión que busca «impuesto sobre la renta» en un nombre de cuenta** (`markets/do/returns/income-tax-ir2.ts:344`): solo produce un aviso.
- **«Marcar como enviada»** en cotizaciones, órdenes y solicitudes: la pantalla dice la verdad.
- **La marca de la empresa**: dice que solo el logotipo va a los documentos, y es así.
- **Las 12 funciones y los 7 límites del plan**, los 8 eventos de webhook y todas las opciones de los nodos de un proceso: cada una tiene quien la aplica o la emite.
- **Un cambio de la política de aprobación con solicitudes en curso**: cada solicitud conserva la versión con la que empezó.

## Hasta dónde llega

- **Tener un lector no demuestra que se use bien.** Los detectores encuentran lo que no se usa; lo mal usado (SD-05, SD-06, SD-07) salió de leer y de probar. Puede quedar algún caso así.
- **Una ruta con pantalla puede estar escondida.** Se comprobó que se llama, no que sea fácil de encontrar.
- **No se probó en vivo**, solo se leyó: quién figura como autor de una versión de una política de aprobación ([SD-04](01-hallazgos.md#sd-04)) y la liquidación por tipo de contrato ([SD-10](01-hallazgos.md#sd-10)).
- **Contabilidad se miró y no se toca**: la corrige otra sesión ([SD-20](01-hallazgos.md#sd-20)).
- **Lo regulatorio** queda a verificar con contador o abogado local.
