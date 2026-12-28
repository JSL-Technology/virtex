# Mediciones de la auditoría visual

Los resultados que sostienen el documento [09](../../09-auditoria-visual.md). Cada archivo lo escribió un guion de
[`herramientas/`](../../herramientas/README.md#auditoría-visual). Los identificadores se sustituyeron por `:id`.

| Archivo | Qué contiene | Hallazgos |
|---|---|---|
| [`inventario-ui.json`](inventario-ui.json) | Las rutas, el menú y las secciones de Ajustes, con su permiso. Es la entrada de las demás herramientas | [Sección 3](../../09-auditoria-visual.md#3-qué-hace-cada-área-hoy) |
| [`acciones-vs-permisos.json`](acciones-vs-permisos.json) | Cada acción de pantalla que necesita un permiso, con el que pide la API y el que comprueba la pantalla | V-06, V-19, V-20 |
| [`por-persona/`](por-persona/) | Lo mismo, comprobado en vivo con cuatro personas. Se hizo con la lista anterior, de 163 acciones; la definitiva tiene 166 | V-06, V-19 |
| [`acciones-sin-preguntar.json`](acciones-sin-preguntar.json) | Las 98 acciones con consecuencias: cuáles preguntan, cuáles tienen un segundo paso y cuáles se ejecutan al pulsar | V-31 |
| [`consistencia.json`](consistencia.json) | Las 88 pantallas del menú: nombre en el menú, la pestaña y el título, margen, tamaño del título, acción principal, llamadas a la API y tiempo de carga | V-09, V-12, V-16 |
| [`listas-buscador-paginas.json`](listas-buscador-paginas.json) y [`volumen.json`](volumen.json) | Qué listas tienen buscador y páginas, y qué ocurre con 5,000 clientes y 506 transferencias | V-30 |
| [`axe-resultados.json`](axe-resultados.json), [`contraste.json`](contraste.json) y [`adaptacion.json`](adaptacion.json) | axe en el acceso y 24 pantallas, contraste en los dos temas y uso a 390 y 320 px | V-15, V-25 |
| [`errores-como-vacio.json`](errores-como-vacio.json) | Los 231 sitios donde un fallo puede leerse como «no hay datos» | V-22 |
| [`indicaciones-de-ajustes.json`](indicaciones-de-ajustes.json) e [`indicaciones-en-vivo.json`](indicaciones-en-vivo.json) | Los 57 mensajes «ve a Ajustes › …», y los que se leen al abrir cada pantalla | V-33 |
| [`voz-es.json`](voz-es.json) y [`claves-dinamicas.json`](claves-dinamicas.json) | Los textos que hablan de «usted», y las claves de traducción que se componen al vuelo. La segunda es una lista de candidatas: cada una se confirma leyendo el tipo | V-14 |
| [`quitar-una-linea.json`](quitar-una-linea.json) | En 11 formularios, qué filas quedan a la vista al quitar la segunda de tres: 0 bien antes de la corrección, 11 después | V-35 |
| [`lo-que-se-ve-y-lo-que-se-guarda.json`](lo-que-se-ve-y-lo-que-se-guarda.json) | El cobro, la factura y el asiento, antes y después | V-35 |
| [`flujos/`](flujos/) | Los cuatro recorridos completos, paso a paso: qué botón se pulsó, qué pidió a la API y qué respondió la pantalla | [Sección 6](../../09-auditoria-visual.md#6-los-flujos-de-punta-a-punta) |

En [`../salidas/`](../salidas/) están las pruebas de las dos correcciones ([H-08 antes](../salidas/h08-antes.txt) y
[después](../salidas/h08-despues.txt), [H-09 antes](../salidas/h09-antes.txt) y
[después](../salidas/h09-despues.txt)) y los [37 errores de la comprobación
estricta](../salidas/plantillas-comprobacion-estricta.txt) (V-23).
