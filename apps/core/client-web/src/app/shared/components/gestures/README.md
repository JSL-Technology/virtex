# Los siete gestos

Toda pantalla del ERP es una de siete, y cada una tiene **un** tratamiento
canónico aquí:

| Gesto | Componente | Qué hace el usuario |
|---|---|---|
| `LIST` | `vx-list-shell` | Encontrar un conjunto de registros |
| `DOCUMENT` | `vx-document-shell` | Leer uno, con su estado y su historia |
| `DRAFT` | `vx-draft-shell` | Cambiar un borrador y confirmarlo |
| `INBOX` | `vx-inbox-shell` | Ver qué le toca, ordenado por lo que bloquea |
| `OVERVIEW` | `vx-page-shell` | Leer un informe o un tablero, o seguir un asistente |
| `NOTICE` | `vx-notice-shell` | Leer un solo mensaje y decidir qué hacer con él |
| `CANVAS` | — | Componer: hoja de cálculo, diseñador de flujos, mapa de relaciones |

`gesture-conformance.spec.ts` lee el manifiesto y falla si una ventana no usa el
armazón de su gesto. Lo que va dentro —campos, tablas, totales, notas— sale del
vocabulario común (`assets/styles/_list-page.scss`, `_form-page.scss` y
`_document-page.scss`), y `npm run verify:style-classes` falla si una plantilla
usa una clase que nadie define o una hoja conserva una regla que nadie usa.

## Por qué esto es un componente y no una guía de estilo

Una guía de estilo es una regla que alguien tiene que recordar. Antes de esto,
treinta y cinco listas del producto habían inventado treinta y cinco maneras de
decir «cargando»: algunas un `<p>` con texto, otras nada; unas mostraban el
error dentro de la tabla, otras lo tragaban; el estado vacío existía en poco más
de la mitad. Ninguna de esas diferencias fue una decisión: son el residuo de
haber escrito la misma pantalla muchas veces.

El armazón se queda con los cuatro estados —cargando, error, vacío, con datos—
porque son exactamente los que se olvidan. La página proyecta su tabla y no
puede olvidarse de nada, porque no es suya la responsabilidad.

## De dónde salen los cuatro estados

De la lectura, no de la página. Se declara lo que se pregunta y se le da al armazón:

```ts
protected readonly ordersRead = refreshable(() => this.api.list({ status: this.status(), page: this.page() }));
protected readonly orders = computed(() => this.ordersRead.value()?.items ?? []);
```

```html
<vx-list-shell [read]="ordersRead" [empty]="!orders().length" …>
```

`refreshable` (`core/http/reads`) contesta siempre a la última pregunta. Si la persona cambia el
filtro, la respuesta anterior desaparece en ese momento y la que venga tarde se descarta. La pregunta
son las señales que lee la función, así que no hay que declararla ni se puede olvidar.

| Situación | Qué se ve |
|---|---|
| Se pregunta otra cosa | Lo anterior se quita, y carga |
| Se vuelve a preguntar lo mismo | Lo que hay se queda, con el aviso de que se está actualizando |
| Falla lo que se preguntaba por primera vez | El error, con «Reintentar» |
| Falla al actualizar | Lo que hay se queda, y el error se dice |

Una página no guarda aparte `loading`, `error` ni la lista: ya están en la lectura, y una copia es otra
cosa que puede quedarse vieja. `verify:single-source` (regla `screen-reads`) no deja suscribirse a
un `GET` fuera de esa pieza.

## Por qué la bandeja tiene el suyo y no una variante de lista

Se pensó como `vx-list-shell` con una variante, y no lo es. Una lista responde
«¿dónde está esto?»; una bandeja responde «¿he terminado?». Sus elementos no son
filas de una tabla —son cosas que esperan, con un porqué, un desde cuándo y la
acción que las resuelve— y esa acción viaja en una plantilla que la página
aporta, porque aprobar no es navegar.

## Qué comparte un informe con otro

Lo de dentro, nada: un balance es una jerarquía de cuentas y un flujo de caja,
una serie temporal. Por eso `OVERVIEW` no tuvo armazón durante mucho tiempo. Pero
sin él también se inventaba lo de fuera: siete pantallas salían sin margen, el
título medía 20, 24 o 30 px y un informe que no se había podido leer se veía igual
que uno vacío (auditoría V-16). `vx-page-shell` se queda con eso —el margen, el
título, de qué se habla (período, sucursal, libro), las acciones, la carga y el
error— y no impone nada sobre el cuerpo.

## Por qué `CANVAS` no tiene armazón

Es una superficie sobre la que el usuario compone, y una cabecera fija con un
cuerpo que se desplaza estorbaría. Es deliberadamente estrecho: una lista que «se
siente distinta» sigue siendo una lista, y un asistente es un `OVERVIEW`. La
prueba de conformidad cuenta estas pantallas por su nombre.
