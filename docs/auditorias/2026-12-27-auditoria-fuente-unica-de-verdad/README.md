# Auditoría de fuente única de verdad

27 de diciembre de 2026, sobre `cf66de7c0`. Todo el proyecto: API, cliente web, caja, motor de IA, base de datos, despliegue y documentación.

Tuvo dos pasadas: lo que repiten **el servidor y sus clientes** (FU-01 a FU-30) y lo que cada uno repite **dentro de sí mismo**, servidor contra servidor y cliente contra cliente (FU-31 a FU-53).

## La pregunta

Para cada hecho, regla, forma o valor del producto: **¿hay un solo sitio que lo dice, y los demás lo leen de ahí?** Si se cambia en ese sitio, ¿cambia en todos, o hay que acordarse de los otros?

## La respuesta

En buena parte, sí: los mercados, las tasas de nómina, el libro de existencias, el motor de dinero y las funciones del plan tienen un solo dueño (ver «Lo que está bien»). Fuera de ahí hay **55 hallazgos: 13 Altas, 32 Medias y 10 Bajas**, y en 35 las copias **ya se contradicen**. Los dos últimos aparecieron al corregir.

Lo que una persona nota hoy:

- **La nómina enseña un código en vez de «Deducción»** en AFP, SFS e ISR ([FU-01](01-hallazgos.md)).
- **El aviso dice 7 facturas vencidas y el panel dice 12**, con los mismos datos ([FU-07](01-hallazgos.md)).
- **El medidor llama «Fuerte» a una contraseña que el mismo formulario rechaza** por no cumplir lo que el medidor marca como cumplido ([FU-08](01-hallazgos.md)).
- **«Ventas de hoy» no cuenta lo que vende la caja** ([FU-33](01-hallazgos.md)).
- **Al elegir una cuenta faltan cuentas**: en una factura de proveedor salen 8 de las 13 que sirven, y nada lo dice ([FU-47](01-hallazgos.md)).
- **Una lista puede enseñar los datos de otro filtro**, si la respuesta anterior llega tarde ([FU-48](01-hallazgos.md)).
- **Una retención del Estado cobrada con cheque no se puede declarar en el 623** ([FU-34](01-hallazgos.md)).

Lo que no se nota y es igual de serio: los flujos cuentan como permiso de esta empresa el que alguien tiene en otra ([FU-31](01-hallazgos.md)), quien entra por invitación podía poner una contraseña de 8 caracteres ([FU-08](01-hallazgos.md)), el «total facturado» de un cliente lo puede escribir quien lo edita ([FU-16](01-hallazgos.md)), una variable de seguridad mal escrita no detiene el arranque ([FU-24](01-hallazgos.md)) y el cliente web compila con reglas más flojas que el resto ([FU-02](01-hallazgos.md)).

**La causa es una sola.** Casi todas las copias llevan un comentario que pide acordarse de la otra: «Frontend must mirror these rules», «Ported verbatim from the web client», «Exhaustive: see the spec». Una regla sin puerta dura lo que dura la memoria. Por eso cada corrección trae su control.

## Los hallazgos

Con ✔, los corregidos. FU-01 va por la mitad (½): las listas cerradas ya tienen un solo dueño, y la forma completa de cada respuesta es la etapa 8.

| Id | Gravedad | Clase | Qué está repetido |
|---|---|---|---|
| FU-01 (½) | Alta | Contradicción | Las respuestas del servidor, declaradas otra vez en cada cliente |
| FU-02 ✔ | Alta | Contradicción | Las reglas del compilador |
| FU-03 | Media | Copia | El tipo de leer, usado para enviar |
| FU-04 | Media | Contradicción | La forma de una página |
| FU-05 ✔ | Media | Copia | Permisos y eventos como texto suelto |
| FU-06 ✔ | Media | Contradicción | Los estados, en el mapa de relaciones |
| FU-07 ✔ | Alta | Contradicción | «Vencido» y «por cobrar» |
| FU-08 ✔ | Alta | Contradicción | La regla de la contraseña |
| FU-09 ✔ | Media | Copia | La tasa del ITBIS |
| FU-10 ✔ | Media | Copia | Formatos: fecha, correo, moneda, IBAN… |
| FU-11 ✔ | Media | Copia | La aritmética de la venta |
| FU-12 ✔ | Media | Contradicción | El redondeo de cantidades |
| FU-13 | Media | Copia | La numeración de documentos |
| FU-14 | Baja | Copia | Funciones idénticas |
| FU-15 | Media | Copia | La fontanería de la caja |
| FU-16 ✔ | Alta | Contradicción | El total facturado del cliente |
| FU-17 | Media | Copia | La existencia de un producto |
| FU-18 | Media | Contradicción | Dirección, contacto y plazo del cliente |
| FU-19 | Media | Sobrante | Tablas y columnas sin uso |
| FU-20 | Media | Copia | El nombre del banco |
| FU-21 | Baja | Sobrante | Puesto, departamento e invitación |
| FU-22 | Media | Contradicción | El color de un estado |
| FU-23 | Media | Contradicción | La palabra de un estado |
| FU-24 ✔ | Alta | Contradicción | Variables fuera del esquema |
| FU-25 ✔ | Media | Contradicción | Valores por omisión |
| FU-26 ✔ | Media | Contradicción | Cuánto dura una sesión |
| FU-27 ✔ | Baja | Contradicción | Versiones de los servicios |
| FU-28 | Baja | Contradicción | Cifras en los documentos |
| FU-29 | Baja | Contradicción | Documentos con el mismo nombre |
| FU-30 | Baja | Copia | Las herramientas de verificación |
| | | | **Servidor contra servidor** |
| FU-31 ✔ | Alta | Contradicción | Quién tiene un permiso |
| FU-32 ✔ | Alta | Contradicción | Qué cuenta como venta |
| FU-33 ✔ | Alta | Contradicción | Las ventas, sin las de la caja |
| FU-34 ✔ | Alta | Contradicción | La forma de pago de un recibo |
| FU-35 | Media | Contradicción | Cómo se escribe un importe o una fecha |
| FU-36 ✔ | Media | Contradicción | Qué monedas no tienen decimales |
| FU-37 | Media | Contradicción | Qué día es hoy |
| FU-38 ✔ | Media | Contradicción | La huella de una persona en los registros |
| FU-39 | Media | Contradicción | Buscar un texto |
| FU-40 ✔ | Media | Copia | Cifrar lo guardado |
| FU-41 | Media | Copia | Los ajustes de la empresa, leídos sin su contrato |
| FU-42 | Media | Contradicción | El cliente que nace de un prospecto |
| FU-43 | Media | Copia | Cliente y proveedor |
| FU-44 ✔ | Media | Copia | El importe de una línea, en Compras |
| FU-45 | Media | Contradicción | Leer un CSV |
| FU-46 ✔ | Baja | Contradicción | Qué dirección es interna |
| | | | **Cliente contra cliente** |
| FU-47 ✔ | Alta | Contradicción | Elegir una cuenta o un producto |
| FU-48 ✔ | Alta | Contradicción | Leer y volver a leer una pantalla |
| FU-49 | Media | Contradicción | Dos servicios para la misma dirección |
| FU-50 | Media | Copia | Pantallas gemelas |
| FU-51 | Baja | Contradicción | De porcentaje a fracción |
| FU-52 | Baja | Copia | «Hoy», almacenamiento y búsqueda |
| FU-53 | Baja | Sobrante | Código que no llama nadie |
| | | | **Hallado al corregir** |
| FU-54 ✔ | Alta | Contradicción | El saldo de un documento |
| FU-55 | Media | Contradicción | Los decimales de cobros, pagos y libro mayor |

El detalle, con archivo y línea de cada copia, está en [01-hallazgos.md](01-hallazgos.md). Lo corregido, con su prueba, en [02-registro-de-correcciones.md](02-registro-de-correcciones.md).

**Ya estaban en la [auditoría de responsabilidades](../2026-12-21-auditoria-responsabilidades-modulos/README.md)** y son del mismo tipo; no se cuentan otra vez: H-05 (ocho sitios guardan de quién es un archivo), T-07 (`organization_settings`), T-08 (el catálogo de permisos), V-03 y V-04 (dos sitios para lo mismo en el menú), V-28.

## Las reglas para corregir

Antes de cada corrección se responde a cuatro preguntas; si una falla, se busca otra solución:

1. **¿Desaparece la copia?** Una copia sincronizada sigue siendo una copia. Solo se acepta si hay una razón que no depende de nosotros (la caja vende sin conexión) y entonces se comparte el código, no el texto.
2. **¿Quién es el dueño?** El módulo que escribe el hecho. Los demás lo piden por su contrato.
3. **¿Qué impide que vuelva?** Primero el compilador; si no llega, la base; si no, un verificador en el CI. Un comentario no cuenta.
4. **¿Se puede desplegar sin parar?** Las migraciones son compatibles con la versión anterior: una versión deja de usar la columna y la siguiente la borra.

## El orden

Las etapas van junto con los bloques que quedaban de la auditoría de responsabilidades:

| Etapa | Hallazgos | Por qué ahí |
|---|---|---|
| 1. Lo que hoy da un dato falso o abre una puerta | FU-08, FU-31, FU-34, FU-32, FU-33, FU-07 y FU-54, FU-47, FU-48, FU-01 (listas cerradas), FU-06, FU-16 | Lo sufre la persona; primero, lo de seguridad |
| 2. El compilador vigila | FU-02, FU-05 | Todo lo que sigue se apoya en él |
| 3. Configuración | FU-24, FU-25, FU-26, FU-27 | Independiente, y la primera es de seguridad |
| 4. Reglas y formatos compartidos | FU-10, FU-09, FU-12, FU-11, FU-44, FU-35, FU-36, FU-37, FU-38, FU-39, FU-40, FU-45, FU-46, FU-51, FU-15, FU-14, FU-30 | Son bibliotecas; las usan las etapas siguientes |
| 5. Identidad y permisos | Bloque 5, con FU-21 | Estaba empezado |
| 6. Datos | FU-18, FU-43, FU-42, FU-41, FU-20, FU-17, FU-55, FU-19 | Migraciones, juntas |
| 7. Documentos | Bloque 6, con FU-13 | La numeración es del documento |
| 8. Contrato completo y listas | FU-01 (resto), FU-49, FU-03, FU-04, con el bloque 7. Además, que una pestaña abierta con la versión anterior se entere de que hay otra | Paginar once listas con un solo sobre, y ahí cambian muchas respuestas a la vez |
| 9. Interfaz | FU-22, FU-23, FU-50, FU-52, con los bloques 8 y 9 | Se tocan las mismas pantallas |
| 10. Código y documentación | FU-53, FU-28, FU-29, con los bloques 10 a 12 | Cierre |

Contabilidad se auditó, y lo suyo queda anotado; lo corrige la sesión que la está trabajando.

## Lo que está bien

Se comprobó y no hay que tocarlo:

- **Mercados.** El paquete de cada país es la autoridad y se proyecta al arrancar a regiones, tipos de comprobante e identificaciones (`localization/localization.service.ts`).
- **Tasas de nómina.** Solo en tablas con vigencia, escritas por migraciones.
- **Existencias.** Un solo servicio las escribe (`inventory/stock-ledger.service.ts`).
- **Dinero.** Un solo motor de redondeo (`@virtex/shared/money`).
- **Suscripción.** Vive en el plano de control; lo que hay en la empresa lo derivan disparadores de la base.
- **Funciones del plan, destinos, remedios y consecuencias.** Contratos compartidos por la API y los clientes.
- **Permisos.** Los 170 del catálogo cubren todos los usos; ningún cliente nombra uno que no exista.
- **Versión de Node.** Sale de `.nvmrc`.
- **Motor de IA.** Lee por vistas `ai_src_*`, no por las tablas.

## Cómo repetirla

Desde la raíz, en segundos cada una:

| Orden | Qué busca |
|---|---|
| `node $H/listas.mjs` | Listas cerradas de valores en más de un archivo, y en qué difieren |
| `node $H/repeticiones.mjs funciones` (o `tipos`, `regex`, `constantes`) | Código idéntico y nombres repetidos |
| `node $H/contratos.mjs apps/core/client-web` (o `apps/pos`) | Lo que declara el cliente contra lo que devuelve el método que lo atiende |
| `node $H/permisos.mjs` | Permisos como texto, y si existen |
| `node $H/configuracion.mjs` | Variables: esquema, lecturas y valores por omisión |
| `node $H/dentro.mjs escritores` (o `lectores`, `estados`, `llamadas`, `piezas`) | Dentro de un lado: tablas que tocan varios módulos, direcciones pedidas dos veces, quién usa cada pieza |
| `node $H/dentro.mjs clones ts 90 web` (o `html`, `scss`; `api`, `caja`) | Tramos iguales en archivos distintos, aunque cambien los nombres |
| `node $H/sin-uso.mjs api` (o `web`, `caja`) | Lo que se exporta y nadie usa |
| `node $H/carreras.mjs todas` | Cargas que una respuesta vieja puede pisar |
| `node $H/tablas-sin-uso.mjs` | Tablas y columnas que nadie nombra |
| `psql … -f $H/vencido.sql` | «Vencido», con dos definiciones, sobre los mismos datos |
| `psql … -f $H/ventas.sql` | Las ventas del mes, con las dos reglas |
| `psql … -f $H/permiso-ajeno.sql` | Un permiso de otra empresa, con las dos consultas (se deshace solo) |
| `node $H/capturas.js` | Las capturas, con la aplicación encendida |

`H=docs/auditorias/2026-12-27-auditoria-fuente-unica-de-verdad/herramientas`

**Lo que no cubren.** `contratos.mjs` no ve las llamadas cuya dirección se compone en tiempo de ejecución ni las respuestas sin tipo (14). `listas.mjs` ignora las listas de menos de tres valores. Las copias que usan otras palabras para lo mismo se buscaron leyendo, dominio por dominio: dinero, impuestos, existencias, personas, estados, numeración y configuración.
