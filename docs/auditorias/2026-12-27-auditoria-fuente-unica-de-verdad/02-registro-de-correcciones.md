# 02. Registro de correcciones

De cada hallazgo corregido: qué se pensó antes de tocarlo (las cuatro preguntas del [README](README.md)), qué cambió, qué lo demuestra y qué impide que vuelva.

## FU-08 · La regla de la contraseña

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Mantener las dos expresiones «sincronizadas» era lo que ya se había intentado, con un comentario. Se descartó también que el cliente pidiera la regla por la red (`GET /auth/password-policy` ya existía y nadie la llamaba): la pantalla de alta tendría que esperar una respuesta para decir «al menos 12 caracteres».
- *¿Quién es el dueño?* `libs/shared/util-auth/src/lib/password-policy.ts`, que usan la API y el cliente: una lista de requisitos, cada uno con su nombre y su comprobación.
- *¿Qué impide que vuelva?* El compilador, porque el medidor pinta la lista y no una propia, y una prueba que recorre todos los cuerpos de petición.
- *¿Se puede desplegar sin parar?* Sí. No hay base de datos, y una contraseña ya guardada no se vuelve a comprobar: quien entró por invitación con 8 caracteres sigue entrando.

**Qué cambió**
- La API declara dos reglas y nada más: `@IsNewPassword()` donde se elige una contraseña y `@IsGivenPassword()` donde se escribe la que ya se tiene (solo limita el largo, para que una regla nueva no deje a nadie fuera).
- **La invitación exige lo mismo que el alta.** Aceptaba 8 caracteres.
- `_` cuenta como símbolo, y una letra es una letra en cualquier alfabeto (`Ñ`, `ç`).
- El medidor ya no dice «Fuerte» mientras falte un requisito.
- La recuperación enseñaba la clave del catálogo en vez de la frase del error.
- Se retiran `auth/dto/password-policy.ts` y `GET /auth/password-policy`.

**Prueba**

La misma contraseña del hallazgo, `Contrasena_larga`:

![El medidor y el formulario coinciden](capturas/fuv-contrasena-corregida.png)

La invitación, con la API en marcha y un token inventado:

| Contraseña | Antes | Ahora |
|---|---|---|
| 8 caracteres | pasaba la regla | 400, `validation.password.new`, mínimo 12 |
| 16 caracteres | — | 401, invitación no válida: pasó la regla y falló el token |

**Control.** `password-policy.spec.ts` (todos los caracteres imprimibles, el mismo veredicto), `password-strength.component.spec.ts` (el medidor nunca dice «Fuerte» con un requisito pendiente) y `password-fields.spec.ts`: lee cada `*.dto.ts`, y un campo de contraseña con una regla propia, o uno nuevo que nadie declaró, rompe la prueba.

## FU-31 · Quién tiene un permiso

**Al ir a corregirlo apareció más.** La auditoría citaba cuatro consultas. La regla «este rol cuenta en esta empresa» estaba escrita en unos quince sitios, y otros tres respondían distinto:

| Dónde | Qué hacía |
|---|---|
| `saas/listeners/billing-notifications.listener.ts:100` | Avisaba del cobro y del límite del plan también a quien está suspendido |
| `organizations/organizations.service.ts:248` | Al vincular una filial, decidía quién la administra por el **nombre** del rol |
| `procurement/own-document.rule.ts:34` | Contaba como compañero a quien está suspendido: si es el único, nadie puede aprobar tu documento |

**Antes de corregir**
- *¿Desaparece la copia?* Añadir el filtro que faltaba en dos consultas habría sido un parche: seguían siendo quince sitios. Ahora la regla está una vez, en sus tres formas (SQL, consulta del ORM y en memoria).
- *¿Quién es el dueño?* `roles/contracts`: `role-scope.contract.ts` dice qué rol cuenta y `member-access.contract.ts`, quién trabaja en la empresa, qué puede hacer y quién la administra.
- *¿Qué impide que vuelva?* `verify:single-source` (regla `role-scope`). Sobre el código anterior señala 38 líneas; ahora, ninguna.
- *¿Se puede desplegar sin parar?* Sí: son lecturas.

**Qué cambió**
- Flujos, avisos, facturación del plan, usuarios, invitaciones, sesión, suplantación, filiales y aprobaciones de compras preguntan al mismo sitio. Se retira `notifications/recipients.ts`.
- Un administrador es quien puede gestionar a las personas y los roles, se llame como se llame su rol. Para vincular una filial hace falta además poder cambiar los ajustes de esa empresa, que es lo que la ruta pide en la que la recibe.
- Un rol leído sin su empresa lanza un error, en vez de contar como de plataforma. Eso destapó tres pruebas que fabricaban roles sin empresa.
- El aviso de un flujo que falla llegaba como mucho a 50 personas sin decirlo; ya no tiene tope.
- Un paso de aprobación solo puede nombrar un rol de la propia empresa. La regla de las políticas admitía también los de plataforma y el motor que las ejecuta los rechazaba.

**Prueba.** `member-access.contract.spec.ts` y `workflow-directory.service.spec.ts`, contra la base, con cinco personas: quien vende en A y administra B no decide nada en A; quien está suspendido o bloqueado no cuenta; quien suma los dos permisos con dos roles es administrador; el motor de flujos da la misma respuesta. `subsidiary-link.spec.ts`: un rol llamado ADMINISTRATOR que solo mira facturas ya no puede entregar la empresa.

**Control.** `verify:single-source` (regla `role-scope`), dentro de `verify:security`.

## FU-34 · La forma de pago de un recibo

**Al ir a corregirlo apareció más.** No eran dos listas: la forma de pago estaba declarada en nueve sitios.

| Dónde | Qué era |
|---|---|
| `invoices/entities/invoice.entity.ts`, `customers/entities/customer-payment.entity.ts` | Dos enumeraciones con el mismo nombre y distintas palabras |
| `markets/contracts/payments.ts` | La lista del catálogo |
| `compliance/returns/return-dataset.ts` | Dos traducciones: de recibo a factura y de factura a casilla |
| `einvoicing/regimes/do/dgii-catalogues.ts` y `libs/shared/ecf` | La tabla de códigos de la DGII, una para la factura y otra para la caja |
| `core/services/invoices.ts`, `core/services/customer-receipts.ts`, `core/api/payment-methods.service.ts` | Las tres listas del cliente web |

Las formas de pago de la caja estaban además repetidas en la API y en `apps/pos`, y cada pantalla tenía sus propios rótulos.

**Antes de corregir**
- *¿Desaparece la copia?* Añadir `CHEQUE` a la tabla de traducción habría arreglado el 623 y dejado dos vocabularios. Ahora hay una lista y ninguna traducción: el recibo guarda las mismas palabras que la factura.
- *¿Quién es el dueño?* `payment-methods.contract.ts` (`libs/shared/types`) dice cómo se puede pagar, y Tesorería (`treasury/contracts/payment-method.contract.ts`), cuáles son los métodos de cada empresa y cuáles valen.
- *¿Qué impide que vuelva?* El compilador: los códigos de la DGII y las columnas de las declaraciones son `Record` sobre la lista, así que una forma de pago nueva no compila hasta que cada uno diga qué hace con ella. Y la base, que solo admite esas palabras.
- *¿Se puede desplegar sin parar?* Sí. La migración traduce lo guardado, y durante una versión un disparador traduce lo que escriba la anterior. Su retirada está apuntada en `tools/db/awaiting-removal.json`.

**Qué cambió**
- Un recibo dice cómo se pagó con las palabras de la factura, y puede nombrar el método de la empresa (`payment_method_code`), igual que ella.
- La factura y el recibo usan el mismo campo, `vx-payment-method`. Ofrece los métodos de la empresa donde el país deja configurarlos, y las clases de pago donde los fija la autoridad: en República Dominicana, el código 02 junta cheque y transferencia, y el 623 pregunta cuál fue.
- Un recibo no admite «a crédito», «bono» ni «permuta», porque no traen dinero: tampoco cuando lo dice el método de la empresa.
- Un método retirado o desconocido se rechaza con la misma frase en la factura, en el recibo y en el comprobante de compra propio.
- El contrato público del recibo cambia `CHEQUE` y `CARD` por `CHECK`, `CREDIT_CARD` y `DEBIT_CARD`, y añade `methodCode`. Las tarjetas ya guardadas pasan a crédito: no se sabía de cuál eran.

**Prueba**

![El recibo, con las palabras de la factura](capturas/fuv-cobro-con-cheque.png)

Registrado así en vivo, el recibo queda guardado como `CHECK`.

`dgii-reports.integration.spec.ts`: una retención del Estado cobrada con cheque sale en el 623, con «Cheque» en su columna. `customer-payments.spec.ts`, contra la base: el método de la empresa manda sobre lo que diga la petición; el desconocido, el retirado y el que no trae dinero se rechazan; `CHEQUE` y `CARD`, escritos como lo hacía la versión anterior, quedan traducidos.

**Control.** Los `Record` del compilador y `payment-method.integration.spec.ts`, que compara la lista con las tres que guarda la base (el catálogo, los recibos y las facturas).

## FU-32 y FU-33 · Lo que vende la empresa

Van juntos: son la misma pregunta, contestada en cinco sitios.

**Al ir a corregirlo apareció más**

| Dónde | Qué hacía |
|---|---|
| `reports/profitability.service.ts:171` | Multiplicaba el costo por la tasa de la factura. El costo ya está en la moneda de los libros (`inventory/`, `invoice-posting.service.ts:347`): en una factura en dólares salía sesenta veces mayor. La prueba que había lo daba por bueno |
| `reports/profitability.service.ts:170`, los más vendidos del panel | Sumaban `line_subtotal`, que es anterior al descuento del documento |
| `TOP_SELLING_PRODUCT` en las hojas | Sumaba dólares con pesos y no restaba las notas |
| `GOAL_FULFILLMENT` en las hojas | Comparaba ventas con ITBIS contra un presupuesto de ingresos, que va sin él |
| `invoices.service.ts:1187`, `:1734`, `:1979` | Redondeaban el costo a la moneda de la factura: en una en pesos chilenos, que no tienen centavos, los perdía |
| La rentabilidad, con una nota sin devolución de mercancía | Le quitaba a la venta un costo que el mayor no devuelve |

**Antes de corregir**
- *¿Desaparece la copia?* Usar en las hojas la regla del panel arreglaba FU-32 y dejaba la caja fuera de todas. Ahora hay un lector, `SalesFigures`, y los cinco le preguntan a él.
- *¿Quién es el dueño?* Cada módulo que vende dice cuáles de sus documentos son ventas, con qué signo y en qué moneda: `invoices/contracts/invoice-sales.source.ts` y `pos/contracts/till-sales.source.ts`. Se registran en `contracts/sales`, así que el lector no los conoce y un vertical nuevo entra sin tocar los reportes.
- *¿Qué impide que vuelva?* `verify:single-source` (regla `sales-figures`). Con el código anterior encuentra 14 sitios.
- *¿Se puede desplegar sin parar?* Sí. La migración solo añade un índice.

**Qué cambió**
- «Ventas de hoy», la tendencia, los más vendidos, la rentabilidad y las hojas suman facturas, notas, tickets y devoluciones de caja.
- El costo de un ticket se lee del kardex. No se copia al ticket, porque quien cobra no tiene por qué verlo.
- Un ticket con RNC cuenta en su cliente. Sin RNC, en el «Consumidor final» de la empresa.
- Un ticket pertenece al día de la empresa y no al de UTC: lo vendido a las diez y media de la noche es de esa noche.
- El ticket promedio divide entre facturas y tickets, no entre notas.

**Prueba**

![La portada, con lo que vende la caja](capturas/fuv-portada-con-caja.png)

![La rentabilidad, con la venta de caja en el consumidor final](capturas/fuv-rentabilidad-con-caja.png)

`sales-figures.integration.spec.ts` crea un juego de documentos (factura con descuento, en dólares, acreditada con y sin devolución, nota de débito, anulada, borrador, entrega gratuita, ticket, ticket anulado, devolución y ticket de anoche) y pide la cifra a todos los que la dan. En una empresa con 100,000 tickets, la cifra de hoy tarda 16 ms, la tendencia 89 ms y la rentabilidad de todo el año 3.7 s.

**De paso.** Al vender, la actividad reciente decía que el producto se había «añadido al catálogo hace 1 segundo»: juntaba su creación, de días antes, con el último cambio de existencias (`overview/recent-activity.service.ts`). Ahora solo es una creación si ocurrió en el mismo acto.

**Control.** `verify:single-source` (regla `sales-figures`) y esa prueba.

**Para la sesión de Contabilidad.** `consolidation/consolidation.service.ts:1062` elimina las ventas entre empresas del grupo con la regla vieja: deja fuera la factura acreditada por completo y aun así resta su nota, y el ingreso consolidado queda inflado por ese importe. No se tocó. El verificador lo tiene apuntado como pendiente y falla cuando deje de hacer falta.

## FU-07 y FU-54 · Lo que se debe

Van juntos: FU-07 es quién lee el saldo y FU-54, quién lo escribe. Unificar la lectura de un saldo mal calculado no servía.

**Al ir a corregirlo apareció más**

| Dónde | Qué hacía |
|---|---|
| La vista `ai_src_posted_bills` | Contaba como pagos próximos las facturas de proveedor retenidas o sin aprobar: deducía «se debe» del saldo. La proyección de caja restaba dinero que nadie había autorizado a pagar |
| `notifications/overdue-invoices.notifier.ts` | Decía el total de la empresa a quien solo ve una sucursal |
| `features/invoices/list/list.page.html:83` | Marcaba en rojo solo la factura sin ningún cobro. Una vencida y cobrada en parte salía como si estuviera al día. Y era solo color |
| El detalle de la factura, y la lista y el detalle de Compras | No marcaban nada |
| Los informes de antigüedad y las anulaciones de recibos y notas | Tomaban por «hoy» el reloj del servidor (parte de FU-37) |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. En el servidor, `OwedDocuments` contesta qué se debe, qué está vencido y cuánto vale en los libros. En el cliente, tres funciones de `@virtex/shared/types`. Las dos leen la misma lista de estados. Las vistas del motor de IA, que lee de la base, dan la respuesta en una columna `owed`.
- *¿Quién es el dueño?* El módulo del documento: `invoices/contracts/receivables.contract.ts` y `accounts-payable/contracts/payables.contract.ts`. El aviso diario se mudó de `notifications` a `collections`: quien sabe de deudas pregunta y quien sabe de avisos envía.
- *¿Qué impide que vuelva?* El compilador, si cambia un estado. Para lo demás, `verify:single-source`: sobre el código anterior señala 57 sitios; ahora, los 4 de Consolidación, que son de la sesión de Contabilidad.
- *¿Se puede desplegar sin parar?* Sí. La migración añade dos índices y una columna al final de dos vistas. La versión anterior lee lo mismo que leía.

**Qué cambió**
- El panel, sus gráficos y sus alertas, el aviso, la cobranza, los recordatorios, las bandejas, la agenda, las hojas, el correo de la factura y la proyección de caja dan la misma cifra.
- El informe de antigüedad sigue valorando a la tasa de cierre, porque cuadra con el mayor. Los documentos que cuenta son los mismos.
- El saldo de un documento emitido solo lo escriben `restateInvoiceBalance` y `restateBillBalance`, desde los recibos y las notas vigentes.
- El vencimiento se enseña con una sola pieza, `vx-due-date`, en las dos listas y los dos detalles: rojo, con un icono y la palabra «Vencida» para quien no ve el color.

**Prueba**

![La lista de facturas, con una vencida y cobrada en parte](capturas/fuv-factura-vencida-en-parte.png)

`owed-documents.integration.spec.ts` crea un juego de documentos (al día, vencidos, cobrados en parte, en dólares, nota de débito, nota de crédito, anulados, borrador, retenido y sin aprobar) y pide la cifra a todos los que la dan. `customer-payments.spec.ts` y `accounts-payable.spec.ts` recorren los cuatro casos de FU-54, que antes fallaban.

De los datos de prueba, 663 documentos tenían un saldo distinto del que dan sus hechos. Se miraron todos: los insertó una prueba sin asiento contable. Ninguno lo emitió el producto, así que la migración no recalcula nada.

**Control.** `verify:single-source` (regla `owed-documents`) y esa prueba. Los controles de FU-31, FU-32 y FU-33 son ahora reglas del mismo verificador: una pregunta con dueño, un archivo en `tools/verify/single-source/`.

**Para la sesión de Contabilidad.** `consolidation/consolidation.service.ts:1064` y `:1077` calculan por su cuenta lo que se deben entre sí las empresas de un grupo, y cuentan lo que todavía no está aprobado. No se tocó.

## FU-47 · Elegir de una lista

**Al ir a corregirlo apareció más**

| Dónde | Qué hacía |
|---|---|
| El guardado de una factura de proveedor | No miraba la cuenta de la línea. Por la API, o desde un archivo, una compra se podía cargar al banco, a lo que deben los clientes o a lo que se debe a los proveedores |
| `core/services/account-selection.ts`, en el cliente | Prohibía las cuentas por su papel con una lista a la que le faltaban ocho papeles. A una compra se le ofrecía «Diferencia Cambiaria No Realizada» |
| La nota de débito y el presupuesto | El campo y el servidor no coincidían: la nota ofrecía el inventario, que se rechaza, y escondía el ajuste de inventario, que se admite |
| Los asientos, las entradas recurrentes y las plantillas | Ofrecían cuentas de grupo y cuentas bloqueadas |
| `chart-of-accounts.service.ts` | Buscaba dentro del JSON del nombre: «es» y «en» encontraban todas las cuentas |
| Una orden de compra | Se aceptaba para un proveedor bloqueado. La factura, el acuerdo y la solicitud de cotización lo rechazaban |
| La nómina | Solo se podía pagar desde la cuenta marcada como banco, no desde una segunda |
| `vx-select` | No decía que había más resultados, un valor cuyo nombre no se podía leer parecía un campo vacío, y en un campo estrecho cortaba los nombres sin decirlo: «1160 — Gastos Pagados por A» |
| Un documento con N líneas | Hacía N peticiones para nombrar sus cuentas o sus productos. El ajuste de inventario y los lotes pedían además cada producto otra vez |

El servidor contestaba las mismas dos preguntas (si la cuenta admite movimientos y si sirve para esto) con 18 mensajes distintos.

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Pedir más filas y seguir descartando en la pantalla movía el corte. Ahora el filtro va en la consulta, antes del límite, y no queda ninguno en el cliente.
- *¿Quién es el dueño?* Para las cuentas, `contracts/accounting/account-purposes.ts`: dieciséis usos con nombre, cada uno con su condición. Productos, clientes, proveedores y personas los contesta su módulo. En la web, `shared/choices`.
- *¿Qué impide que vuelva?* El compilador, si aparece un papel nuevo de cuenta y nadie dice quién la mueve; `verify:single-source` (regla `choices`), y una prueba que recorre todos los `vx-select`.
- *¿Se puede desplegar sin parar?* Sí, sin migración. Las rutas `…/choices` son nuevas y las listas de siempre siguen contestando: una pestaña abierta con la versión anterior recibe la lista entera donde antes la pedía recortada. Tres respuestas internas cambian de forma: las cuentas de una sección de Ajustes y las dos listas de personas del diseñador de flujos. Una pestaña vieja que ya tuviera cargada una de esas dos pantallas no la podrá leer hasta que se recargue; no se guarda nada equivocado. Que el servidor avise a las pestañas viejas de que hay otra versión es un trabajo aparte, y queda anotado en las etapas (README).

**Qué cambió**
- El campo dice para qué quiere la cuenta (`accounts('purchase')`) y la misma regla que le da la lista rechaza lo demás al guardar, también por la API y al importar.
- `vx-select` recibe una sola pieza, `[source]`, en lugar de cuatro funciones escritas en cada pantalla. Dice «Hay más resultados» cuando los hay, y avisa cuando tiene algo elegido que no pudo leer.
- La lista se abre con sitio para leer un nombre, aunque el campo sea estrecho.
- Las líneas de un documento nombran sus registros en una sola petición.
- Cuentas bancarias: los dos desplegables del formulario son ahora campos con buscador, y la lista de cuentas la acota la moneda.
- A un proveedor bloqueado no se le escribe una orden ni avanza la que ya tenía. Se puede corregir o cancelar.
- Quien ve flujos de trabajo sin poder diseñarlos ya lee los nombres de las personas; antes, «—».

**Prueba**

| Antes | Ahora |
|---|---|
| ![8 de 13 cuentas](capturas/fuv-cuentas-que-faltan.png) | ![Todas las que sirven](capturas/fuv-cuentas-todas.png) |

Eran 13 y ahora son 11, porque dos no servían: «Gasto por Depreciación» y «Diferencia Cambiaria No Realizada» las lleva el sistema.

`account-choices.integration.spec.ts` monta un plan con una cuenta de cada clase y comprueba, para los dieciséis usos, que lo ofrecido y lo aceptado son lo mismo, cuenta por cuenta. `accounts-payable.spec.ts` rechaza la línea cargada al banco o a los proveedores, al registrar y al corregir. `procurement.spec.ts` recorre la orden de un proveedor bloqueado.

**Lo que queda dicho**
- Una cuenta no lleva una marca de «es dinero». Se deduce de la que el plan marca como caja o banco y de las numeradas en su mismo grupo. Una marca explícita es del plan de cuentas, que lo trabaja la sesión de Contabilidad.
- La factura de venta todavía acepta por la API un producto retirado del catálogo; la caja lo rechaza. El campo ya no lo ofrece.

**Control.** `verify:single-source` (regla `choices`), con nueve archivos de Contabilidad apuntados como pendientes: falla cuando dejen de hacer falta.

## FU-48 · Leer y volver a leer una pantalla

**Al ir a corregirlo apareció más.** Todo esto venía de que cada pantalla guardaba por su cuenta la respuesta, si estaba cargando y si había fallado.

*Un dato con el nombre de otro*

| Dónde | Qué hacía |
|---|---|
| Las reglas del país, `core/services/country.service.ts` | Una sola variable servía para el país del registro, el de la empresa y el último que se hubiera mirado. Con una filial mexicana, las facturas de una empresa dominicana decían «SAT». En la lista de facturas nadie lo cargaba, y salía «—» o el país de la conexión |
| La suscripción, en Ajustes | Pedía los planes sin decir el país: los enseñaba en la moneda base de la plataforma, y a la empresa se le cobra en la de su mercado |
| La campana, los trabajos en curso y el período de la barra de estado | Al cambiar de empresa se quedaban con lo de la anterior. El sondeo de los trabajos no se detenía nunca |
| La antigüedad de saldos | Al cambiar de sucursal o de fecha podía enseñar lo que se debe en la anterior |
| Cobranza | El borrador de un cliente se escribía encima del de otro |
| La ficha de un producto | Mientras llegaban las unidades de medida, usaba el símbolo guardado como si fuera el nombre de un texto: pedía al catálogo uno llamado «und», que no existe. Lo vio `verify:screens` |
| Transferencias, y la liquidación de un empleado | Las existencias de otro almacén; la cifra de otra fecha |

*Un fallo que no se decía*

| Dónde | Qué hacía |
|---|---|
| La factura nueva | La primera vez que el servidor no podía calcular los totales, dejaba de preguntar: «Calculando importes» para siempre |
| El detalle de una factura y la página de contacto legal | Si fallaban, seguían «cargando» sin fin |
| La suscripción | Un fallo se leía como «todavía no tienes plan» |
| El editor de lotes y el buscador del mapa de relaciones | «No hay lotes» mientras preguntaba; «no hay resultados» cuando falló |
| El perfil de la empresa | Se dibujaba un formulario vacío |
| Las órdenes y las requisiciones de compra | El fallo era una nota dentro de la lista, sin manera de reintentar |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Anular la petición anterior en cada pantalla arreglaba la carrera y dejaba 143 maneras de hacerlo. Ahora una pantalla declara qué pregunta y no guarda nada más.
- *¿Quién es el dueño?* `refreshable`, en `core/http/reads`. Tiene la respuesta, si está cargando, el error y cómo volver a pedir. Los armazones de lista, documento, borrador, bandeja y página la reciben entera, `[read]`. `answersByKey` es la misma pieza para cuando cada línea pregunta lo suyo.
- *¿Qué impide que vuelva?* `verify:single-source` (regla `screen-reads`). Lee el código, no el nombre del método: encuentra todo `GET` cuya respuesta espera una pantalla por su cuenta, por cualquiera de los caminos de Angular y RxJS. Al escribirlo halló lecturas que el conteo de la auditoría no veía, entre ellas la de la antigüedad de saldos.
- *¿Se puede desplegar sin parar?* Sí. Solo cambia el cliente, y pregunta a las mismas rutas.

**Qué cambió**
- Todas las pantallas y los servicios que leen, menos los de Contabilidad: 322 lecturas en 169 archivos. El cliente queda con 1,820 líneas menos.
- Al cambiar de pregunta, lo anterior se quita en ese momento. Al volver a preguntar lo mismo, lo que hay se queda y se avisa de que se está actualizando. Si esa actualización falla, se dice, y no se borra lo que la persona estaba leyendo.
- El fallo sale siempre en el mismo sitio y con «Reintentar». Desaparecen los avisos flotantes que lo repetían.
- El país de la empresa lo contesta `CountryPackService`; `CountryService` se queda con el del formulario que se está llenando.

**Prueba**

| Antes | Ahora |
|---|---|
| ![El filtro dice «Todos» y la lista está vacía](capturas/fuv-carrera-respuesta-vieja.png) | ![El filtro dice «Todos» y la lista es la de todos](capturas/fuv-carrera-respuesta-nueva.png) |

Es el mismo recorrido con la misma demora: se elige «Cobrada», enseguida «Todos», y la primera respuesta llega 2.5 segundos tarde.

`refreshable.spec.ts` prueba la regla. Cinco pruebas de pantallas se corrieron también contra el código anterior, y las cinco fallan allí: las entregas antiguas de un webhook, la lista de la campana y su aviso en vivo, el período tras cambiar de empresa, y los totales de una factura después de un cálculo rechazado.

**Lo que queda dicho**
- El indicador de trabajos en curso solo conoce los que había al abrir la página o al cambiar de empresa. Quien encola uno no lo avisa. Las tres colas que lo alimentan son de Contabilidad.
- Las flechas de anterior y siguiente del detalle de una factura solo conocen las últimas 50, y varias listas siguen cortadas. Es V-30.

**Control.** `verify:single-source` (regla `screen-reads`), con 54 archivos de Contabilidad apuntados como pendientes: falla cuando dejen de hacer falta.

**Para la sesión de Contabilidad.** Son sus pantallas y los cuatro estados financieros. No se tocaron. La lista está en `tools/verify/single-source/screen-reads.mjs`.

## FU-01 · Las listas cerradas

Es la primera mitad del hallazgo: los valores que un campo puede tomar. La otra mitad, la forma completa de cada respuesta, va en la etapa 8.

**Al ir a corregirlo apareció más.** La auditoría contó los nombres repetidos. Al comparar los valores uno a uno salieron 340 sitios con una lista que ya estaba escrita en otro: 175 en el servidor, 157 en el cliente y 8 en la caja. En 101 casos, cliente y servidor no decían lo mismo:

| Dónde | Qué pasaba |
|---|---|
| El recibo de nómina | AFP, SFS e ISR salían sin nombre |
| El asistente | Mientras se creaba un borrador, el panel enseñaba una clave en vez de una frase |
| Los números de comprobante declarados sin usar | No conocía tres estados del envío a la autoridad |
| 83 campos | El cliente esperaba una de unas pocas palabras y el servidor declaraba «cualquier texto»: nadie podía comprobarlo |

El servidor también se repetía a sí mismo:

| Dónde | Qué estaba escrito dos veces |
|---|---|
| `workflow-graph.validator.ts` y `workflow-definitions.service.ts` | Los once errores que impiden publicar un flujo |
| `users.service.ts` y su DTO | Las columnas por las que se ordena la lista de personas |
| Las reglas de compras y los formatos 606, 607, IT-1 y RST de la DGII | Qué comprobante es una nota, una exportación, un gasto menor… en cinco archivos |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Sincronizar las listas con una prueba dejaba 340 copias y una prueba que alguien tendría que acordarse de ampliar. Ahora cada lista está una vez y las demás se importan.
- *¿Quién es el dueño?* `libs/shared/types/src/lib/contracts`, un archivo por dominio. Lo que solo usa un módulo se queda en él: los tipos de comprobante, en `markets/do/documents/comprobante-types.ts`.
- *¿Qué impide que vuelva?* Primero, el compilador: un valor nuevo no compila hasta que cada traducción lo contesta. Después, dos controles, uno para la copia y otro para la contradicción.
- *¿Se puede desplegar sin parar?* Sí. No cambia ningún valor, ni en la base ni en las respuestas.

**Qué cambió**
- El orden de una lista a veces significa algo: qué comprobante se propone primero, por ejemplo. Donde era así, la lista se quedó en su sitio, tipada por la compartida.
- El asistente dice «Creando el borrador» mientras lo crea.
- Los campos que el servidor declaraba como texto libre dicen ahora qué valores admiten.
- Las dependencias prohibidas entre módulos bajan de 1,023 a 985: muchas eran un módulo que entraba en la entidad de otro solo para leer su lista de estados.

**Prueba**

| Antes | Ahora |
|---|---|
| ![AFP, SFS e ISR sin nombre](capturas/fuv-nomina-deduccion-sin-nombre.png) | ![AFP, SFS e ISR dicen «Deducción»](capturas/fuv-nomina-deduccion-con-nombre.png) |

Con las copias puestas otra vez a mano, los dos controles fallan y dicen el archivo, la línea y la lista que hay que usar.

**Lo que queda dicho**
- Si el servidor se cae mientras crea un borrador del asistente, la propuesta se queda en «creando» y nadie la recoge.
- 556 diferencias de forma, en 859 respuestas comparadas: campos opcionales que nadie manda, o que pueden venir vacíos y el cliente no lo dice. Es la etapa 8.

**Control**
- `verify:single-source` (regla `closed-lists`): una lista de tres valores o más que ya tiene dueño, o que está escrita dos veces, en cualquier parte.
- `verify:wire-contracts`: compara lo que declara cada llamada de la web y de la caja con lo que devuelve el método que la atiende. En una lista cerrada no admite ninguna diferencia; las demás están en `tools/verify/wire-contracts.baseline.json`, que solo se acorta.

**Para la sesión de Contabilidad.** 39 archivos y 10 rutas suyas siguen apuntados como pendientes en esos dos controles. En los asientos, el cliente solo conoce «borrador» y «contabilizado», y el servidor manda cuatro estados más.

## FU-06 · Los estados en el mapa de relaciones

**Antes de corregir**
- *¿Desaparece la copia?* Sí. La lista escrita a mano en la prueba se borra. Añadirle los cuatro estados que faltaban la habría dejado lista para el siguiente olvido.
- *¿Quién es el dueño?* La lista de cada documento, ya compartida por FU-01.
- *¿Qué impide que vuelva?* El compilador, en trece documentos. Los tres de Contabilidad, cuyas listas siguen en su módulo, los comprueba la prueba leyendo la columna de la base.
- *¿Se puede desplegar sin parar?* Sí. Solo cambia el color y el nombre del estado en el mapa.

**Qué cambió**

| Documento | Estado | Antes | Ahora |
|---|---|---|---|
| Factura de proveedor | Retenida porque no cuadra con su orden | Desconocido | Pendiente |
| Orden de compra | Cerrada sin recibirlo todo | Desconocido | Cerrada |
| Envío fiscal | Sin saber si llegó a la autoridad | Desconocido | Pendiente |
| Envío fiscal | Retirado antes de llegar | Desconocido | Anulado |

**Control.** El compilador y `document-flow.specs.spec.ts`.

## FU-16 · «Total facturado» lo escribía quien quisiera

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Calcular la cifra y guardarla habría dejado un número que se desactualiza con cada factura. Ninguna pantalla lo enseñaba, así que no se calcula nada.
- *¿Quién es el dueño?* Las facturas.
- *¿Qué impide que vuelva?* El campo ya no existe en la petición, y una prueba comprueba que mandarlo se rechaza.
- *¿Se puede desplegar sin parar?* Sí, en dos versiones. La anterior todavía nombra la columna al leer un cliente: se queda hasta la siguiente, anotada en `tools/db/awaiting-removal.json`.

**Qué cambió.** `totalBilled` sale de la petición, de la entidad y del cliente web. Mandarlo da un 400. Era también el hallazgo TES-11 de la auditoría del 7 de noviembre, en su parte de clientes.

**Control.** `create-customer.dto.spec.ts` y `check:schema-drift`, que avisa si la columna sobrevive a la versión siguiente.

## FU-02 · Las reglas del compilador

**Al ir a corregirlo apareció más.** La excepción del cliente web no era la única. También aflojaban la base el servidor, que callaba los nombres sin usar, y la caja, que dejaba fuera tres reglas. La web y la caja, además, llevaban escritas por separado las mismas opciones de Angular.

Al quitar las excepciones salieron 114 errores en la web y 131 nombres sin usar en el servidor. No eran solo descuidos:

| Lo que señaló el compilador | Qué pasaba de verdad |
|---|---|
| Las llaves de acceso de la cuenta se leían y no se usaban | El mismo teléfono se podía registrar dos veces como llave de acceso |
| El idioma del traductor puede no estar listo | Cada pantalla resolvía el idioma por su cuenta. En una empresa dominicana, un estado financiero se descargaba separado por punto y coma, y los datos de un gráfico, por comas |
| 22 servicios que una clase pedía y no usaba | Unían módulos que no se necesitan. Las dependencias prohibidas bajan de 985 a 954 |
| El teléfono y el cargo del perfil pueden venir vacíos | El servidor decía que no, y los recibe así cada vez que alguien los borra |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Quitar solo `strict: false` de la web habría dejado las otras dos, y las opciones de Angular escritas dos veces.
- *¿Quién es el dueño?* `tsconfig.base.json`; para la web y la caja, `tsconfig.angular.json`, que la amplía.
- *¿Qué impide que vuelva?* El compilador señala el error, y un control impide que un proyecto afloje la regla para callarlo.
- *¿Se puede desplegar sin parar?* Sí. No cambia la base ni ninguna respuesta.

**Qué cambió**
- Queda una sola excepción, en el servidor y con su motivo escrito: los campos de una entidad o de una petición los rellena la librería, no el constructor.
- Registrar una llave de acceso manda las que la cuenta ya tiene, y el dispositivo se niega a repetirla. La pantalla dice «Este dispositivo ya tiene una llave de acceso de tu cuenta».
- Las listas («A, B y C»), el orden alfabético y el separador de un CSV salen del idioma de la persona y del país de la empresa, que resuelve `LocaleStore`. El idioma del navegador ya no cuenta.
- Quien trabaja en español en una empresa dominicana descarga siempre los CSV separados por comas, como los espera Excel donde los decimales llevan punto.

**Prueba.** `webauthn.service.spec.ts` y `auth.spec.ts`, para la llave repetida. Con `strict: false` puesto otra vez en la web, el control falla y dice el archivo y la línea.

**Control.** `verify:single-source` (regla `compiler-rules`): ningún `tsconfig` cambia una regla del compilador fuera de los dos archivos dueños.

## El alta pagada que se devolvía

No estaba en la auditoría. Salió al revisar en FU-02 quién usaba el servicio de altas, y es un defecto crítico: cuesta dinero y clientes.

**Qué pasaba.** Al pagar, la cuenta la crean dos caminos: el aviso de Stripe y el navegador cuando vuelve. Los dos leían la misma solicitud sin bloquearla. Si llegaban a la vez, el segundo encontraba la empresa ya creada, lo tomaba por un alta fallida, **cancelaba la suscripción, devolvía el pago** y mandaba un correo diciendo que la cuenta no se pudo crear. La cuenta existía y funcionaba.

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Había dos lugares que decidían qué hacer con un alta fallida; queda uno.
- *¿Quién es el dueño?* `RegistrationService.settlePaidSignup`. El adaptador de Stripe le habla por un contrato (`contracts/registration/paid-signup.contract.ts`).
- *¿Qué impide que vuelva?* La base: la solicitud se bloquea mientras se decide, y solo quien la pasa de «pendiente» a «fallida» puede devolver el dinero.
- *¿Se puede desplegar sin parar?* Sí. No cambia la base.

**Qué cambió**
- El segundo en llegar espera, encuentra la cuenta y entra en ella.
- Un alta ya devuelta no se puede completar después, y dos fallos no devuelven ni avisan dos veces.
- Si algo falla al recibir el aviso, Stripe recibe un error y lo vuelve a mandar. Antes el fallo se perdía.

**Prueba.** `registration-paid-once.integration.spec.ts`, con los dos caminos a la vez sobre la base real. Cuatro de sus cinco casos fallaban antes.

**Lo que queda dicho.** Si Stripe no acepta la cancelación o la devolución, solo queda en el registro del servidor. No hay pantalla para verlo ni para darlo por resuelto.

## FU-05 · Permisos y avisos escritos como texto

**Al ir a corregirlo apareció más.** La auditoría decía «hoy no hay contradicción», y era cierto de los permisos. En los avisos había muchas:

| Qué se avisaba | Qué pasaba de verdad |
|---|---|
| Una nota de crédito | No decía de qué empresa era: ningún proceso automático que empezara por ella arrancó nunca. Además se avisaba antes de guardarla |
| Una nota de débito, una factura anulada | Se avisaba con un nombre que nadie escuchaba |
| Alguien entra a la cuenta desde el otro lado del mundo | Nadie lo escuchaba. Con segundo factor, además, la entrada se comparaba consigo misma y nunca parecía rara. Con llave de acceso o con el acceso de la empresa no se miraba |
| Se alcanzó un límite del plan | Salía un aviso y un correo por cada operación rechazada |
| Una factura creada | El diseñador de procesos ofrecía el saldo y el vencimiento, y el proceso nunca los recibía |
| Se cerró tu sesión | El motivo llegaba después de cortar la conexión, en español fijo, y se perdía si la persona estaba conectada a otra copia del servidor |
| Quién está conectado | Todos salían desconectados hasta que se movían |
| Se creó una empresa | Preparaba los libros por una segunda vía que ya no hacía falta |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Reunir los nombres en constantes quitaba las erratas y dejaba lo peor: cada lado describía a su manera lo que viaja. Ahora el nombre y su contenido se declaran juntos.
- *¿Quién es el dueño?* Los permisos y los mensajes en tiempo real, `@virtex/shared/types`. Los avisos entre módulos, su declaración: en `contracts/`, o en la carpeta `events/` del módulo que los da.
- *¿Qué impide que vuelva?* El compilador: un permiso mal escrito no compila, tampoco en una plantilla, ni un aviso incompleto. Lo que el compilador no ve, que nadie dé o nadie oiga un aviso, lo ve el control.
- *¿Se puede desplegar sin parar?* Sí. Mientras conviven dos versiones, una sesión cerrada desde la anterior tarda hasta cinco minutos en llegar a quien está conectado a la nueva.

**Qué cambió**
- Quien da un aviso lo hace cuando el dato ya está guardado. Si la operación se deshace, no se avisa.
- Quien lo oye no puede hacer fallar a quien lo da. Lo que necesita respuesta ya no es un aviso.
- A la dueña o el dueño de una cuenta le llegan un correo y una notificación cuando alguien entra desde un lugar al que no pudo viajar, sea cual sea la forma de entrar.
- El límite del plan se avisa una vez al día. Una vista previa, que se deshace, no avisa.
- Un proceso puede empezar por una nota de débito o por una factura anulada, y recibe todo lo que el diseñador ofrece.
- Los mensajes en tiempo real llegan a todas las copias del servidor, con el motivo en el idioma de cada persona.
- La segunda vía de preparar los libros se borró.
- Las dependencias prohibidas entre módulos bajan de 954 a 947.

**Prueba**
- `workflow-event.catalogue.spec.ts`: de cada aviso, lo que se ofrece es lo que se recibe, y tiene nombre en el diseñador.
- `suspicious-sign-in.spec.ts` y `suspicious-sign-in-notice.spec.ts`: la entrada lejana se detecta y llega. Cambiar de empresa o entrar como soporte no la disparan.
- `lifetime-quota.integration.spec.ts`: tres rechazos, un aviso; una vista previa, ninguno.
- `credit-note-tax-window.spec.ts`: la nota se avisa completa y después de guardarse.
- Los mensajes en tiempo real, con dos copias del servidor sobre un Redis real.

**Lo que queda dicho**
- Un aviso no es una cola: si el servidor se cae entre guardar y avisar, se pierde. Lo que no puede perderse ya va por la bandeja de salida (ADR-0009).
- Solo se compara al entrar. Una sesión abierta que cambia de lugar no se mira.

**Control.** `verify:single-source` (regla `domain-events`): falla si un aviso se da o se oye por su nombre, si se declara dos veces, si nadie lo da o si nadie lo oye.

Al mover el catálogo de permisos, `verify:screen-permissions` siguió leyendo la carpeta antigua: apuntaba «?» en cada permiso y daba por resueltas ocho pantallas que no lo estaban. Lo vio la comprobación completa antes de subir. Ahora lee el catálogo nuevo y falla ante un permiso que no conoce.

**Para la sesión de Contabilidad**
- El asiento contabilizado solo se avisa cuando pasa por aprobación, y desde dentro de su transacción.
- Los mensajes `job-status` e `import-*` ya tienen tipo, y ninguna pantalla los escucha.

## FU-24, FU-25 y FU-26 · La configuración

**Al ir a corregirlo apareció más.** Leer una variable fuera del esquema era lo de menos. Lo que se lee al cargar un módulo se leía antes de abrir el archivo `.env`, así que escribirlo ahí no hacía nada.

| Lo que se escribía | Qué pasaba de verdad |
|---|---|
| Los límites de intentos de 13 rutas, los precios y las pruebas gratuitas de los planes, la política de extensiones, en `.env` | Nada: valía el número del código, y nadie lo decía |
| `JWT_RESET_PASSWORD_EXPIRATION=1h30m` | El enlace duraba hora y media, y el correo decía «1 minuto» |
| `CORS_ORIGIN` con una barra al final | Ese origen no coincidía con ninguno, en silencio |
| `RECAPTCHA_DISABLED=1`, `no` o `TRUE` | El programa adivinaba |
| `MARKETPLACE_SIGNING_KEYS` o las llaves retiradas mal escritas | Una línea en el registro, y se seguía sin ellas |
| `X=`, tal como viene en el ejemplo copiado | Unas 20 variables que tienen valor por omisión impedían arrancar |
| `PLUGIN_CPU_PERCENTAGE` | No limitaba nada |
| `JWT_2FA_TEMP_SECRET` | Era obligatoria en todo despliegue, y nadie la leía |

Además, el correo de alta anunciaba un plazo (cinco minutos) y su enlace duraba otro (quince). `.env.example` ofrecía 6 variables que nadie lee, callaba 35 y daba dos precios que no eran los del código. La conexión a la base estaba escrita tres veces, y la de las migraciones caía a `localhost` y `postgres` también en producción. Y `seed.ts` era un segundo arranque sin uso, con una conexión sin cifrar.

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Llevar las cuarenta variables al esquema habría dejado los valores por omisión escritos en cada lectura, y el ejemplo escrito a mano. Se rehízo entera: una variable se declara una vez y quien la lee la recibe ya convertida.
- *¿Quién es el dueño?* `config/variables/`: la forma, para qué sirve, el valor por omisión y qué se rechaza fuera de desarrollo.
- *¿Qué impide que vuelva?* El compilador. Un nombre sin declarar no compila, y al leer no se puede dar otro valor por omisión.
- *¿Se puede desplegar sin parar?* Sí, menos la variable sobrante: la versión anterior no arranca sin ella. Se retira en dos versiones, y la publicación de la siguiente falla si sigue ahí.

**Qué cambió**
- El entorno se lee una vez, en `config/environment.ts`. Una duración llega en milisegundos, una lista como lista y un sí o no como booleano.
- Un valor mal escrito impide arrancar, y el mensaje dice qué variable es y qué se esperaba. El valor de un secreto no se repite nunca.
- Una variable vacía es una variable sin poner, y se decide una vez, antes de que ninguna regla la mire (`readVariables`). La ronda enseñó por qué: cada tipo de valor lo decía por su cuenta, un interruptor vacío no dejaba arrancar, y con `STRIPE_SECRET_KEY=` vacía desarrollo creía tener la clave de Stripe. Una prueba vacía todas y pide lo mismo que sin ninguna. La excepción es `DB_PASSWORD`: hay papeles que entran sin contraseña.
- La sesión dura lo que dice `JWT_ACCESS_EXPIRATION`. `JWT_EXPIRATION_TIME` se retiró, y si un despliegue todavía la pone, el arranque avisa.
- Cada correo dice lo que de verdad dura su enlace.
- `.env.example` sale de las declaraciones, con `npm run docs:environment`.
- La API, las migraciones y las herramientas se conectan a la base con la misma pieza.
- Se fueron `@nestjs/config` y `ms`, que ya nadie usa.

**Prueba**
- `config/environment.spec.ts`, `config/variables.spec.ts` y `config/duration.spec.ts`: 200 variables, con lo que se acepta, lo que se rechaza y lo que falta en producción.
- `mail.service.spec.ts`: «1h30m» se anuncia como 90 minutos.
- `verify:infrastructure-environment`, con un plan real de Terraform: la API arrancaría con las 76 variables que recibe.

**Lo que queda dicho.** En una base de desarrollo sin `ENCRYPTION_SECRET`, lo cifrado antes de este cambio ya no se puede leer: había dos claves de desarrollo distintas y queda una. En producción la clave es obligatoria y no cambia.

**Control.** `verify:env-schema`: nadie lee `process.env` por su cuenta, ninguna variable declarada queda sin leer, `.env.example` dice lo mismo que las declaraciones, y ni el despliegue, ni el CI, ni las guías nombran una variable retirada o mal escrita.

Las pruebas tampoco se fabrican ya la suya. Doce archivos daban a la clase que probaban una configuración inventada, `{ get: () => undefined } as never`, que el compilador acepta siempre: catorce pruebas se rompieron al cambiar la de verdad y otras pasaban por casualidad, con valores que ningún servidor puede tener. Ahora usan `environmentWith({...})`, que pasa por las mismas declaraciones, y la regla `test-settings` de `verify:single-source` impide volver a inventarla. La regla lee también los verificadores de `tools/`: el de conformidad del e-CF se fabricaba la suya, y dejó de funcionar cuando el nombre de la clave pasó a tener su valor en la declaración.

Al compilar también las herramientas, que nadie comprobaba, salió una rota: el protocolo de certificación ante la DGII pedía un servicio que ya no existe y creaba la empresa sin sus libros en la misma operación. Las dos cosas están corregidas, y `verify:verifier-types` compila ahora todo `tools/`.

## FU-27 · Las versiones de los servicios

**Al ir a corregirlo apareció más.** Las pruebas pedían `redis:7`, que hoy es la 7.4. La 7.1 de Amazon equivale a la 7.0 libre. Una orden que producción no tiene habría pasado todas las pruebas. La guía de despliegue, además, pedía Node 20, y el proyecto usa el 22.

**Antes de corregir**
- *¿Desaparece la copia?* Donde se puede leer un archivo, sí: Terraform lee el suyo. Los servicios del CI y el valor por omisión de un `Dockerfile` no pueden leer nada, y se comparan.
- *¿Quién es el dueño?* `.nvmrc`, `deploy/versions.json` (PostgreSQL y Redis, con el número de Amazon al lado) y el `Dockerfile` del motor de IA.
- *¿Qué impide que vuelva?* El control, que lee 266 archivos: flujos del CI, imágenes, Terraform y guías.
- *¿Se puede desplegar sin parar?* Sí. Producción ya corría estas versiones.

**Qué cambió.** Las pruebas corren sobre Redis 7.0. Los dos números de VIRTEX no eran una contradicción, y ahora está escrito: el programa de escritorio se publica aparte del servidor, porque quien lo tiene instalado no se actualiza cada vez que el servidor cambia.

**Prueba.** `tools/verify/toolchain-versions.test.mjs`. Las pruebas de Terraform de `foundation` y `services` pasan con las versiones leídas del archivo.

**Control.** `verify:toolchain-versions`.

## FU-10 · Los formatos

**Al ir a corregirlo apareció más.** La regla nueva, que prueba cada expresión del código con ejemplos, encontró 234 sitios donde el hallazgo citaba unos 60. Lo grave no era la repetición: las copias no estaban de acuerdo.

| Lo que se escribía | Qué pasaba de verdad |
|---|---|
| `2026`, `2026-03` o `2026-W12` en un campo de fecha de la API | Se aceptaba, y la base respondía con un error del servidor |
| `ana@empresa` en el correo de un cliente | La pantalla lo aceptaba y el servidor lo rechazaba al guardar |
| `a..b@x.do` al pedir un código de verificación | Se enviaba a una dirección que no puede recibirlo |
| Un IBAN con un dígito cambiado, en un proveedor | Se guardaba: nadie comprobaba los dígitos de control |
| `XX` como país o `$$$` como moneda | Valía: solo se contaban las letras |
| 36 guiones en el lugar de un identificador | Un error del servidor en vez de «no encontrado» |
| Una bitácora, unas recepciones o unos procesos filtrados por día | El día se contaba en UTC: en Santo Domingo, lo hecho después de las 8 de la noche salía en el día siguiente |
| La pantalla de nóminas, abierta un día 31 | Proponía el mes en curso en vez del anterior |
| El plazo para devolver una venta en la caja | Lo medía el reloj del aparato, no el de la empresa |
| La cuota mensual de un plan que se renueva el 31 | Dos períodos seguidos compartían días |
| Un número en una respuesta del asistente | El control que busca cifras inventadas y el que lo evalúa lo leían de dos maneras |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Una sola biblioteca, `@virtex/shared/formats`, contesta qué es una fecha, un correo o una moneda, y la usan la API, la web y la caja. `date-fns` y `luxon` traían un segundo calendario donde se usaban, y ya no hacen falta ahí.
- *¿Quién es el dueño?* La biblioteca, que no depende de nada. Lo que es de una autoridad se queda con ella: el número fiscal dominicano, en `@virtex/shared/ecf`.
- *¿Qué impide que vuelva?* La regla `formats`. No busca una expresión escrita de cierta forma: la ejecuta. Si acepta todos los ejemplos de un formato y ninguno de los que no lo son, es una regla de ese formato, y falla.
- *¿Se puede desplegar sin parar?* Sí. No cambia ninguna columna. La API rechaza ahora lo que la base rechazaba después o lo que nadie podía usar.

**Qué cambió**
- En la API, un campo dice lo que es: `@IsIsoDate()`, `@IsEmailAddress()`, `@IsIban()`, `@IsCurrencyCode()`. El correo se guarda en minúsculas y los códigos en mayúsculas, por la misma pieza que los comprueba.
- En la web y en la caja, el campo de un formulario usa la misma función que el servidor (`emailField`, `ibanField`), y el mensaje dice qué está mal: «no es un IBAN válido: revisa que no falte ni sobre un dígito».
- Sumar un mes, contar días o saber qué día es en una empresa se pregunta a la biblioteca. Los filtros por día usan el día de la empresa.
- El token de un enlace de correo lo lee una sola pieza (`Arrival.takeToken`). Cada una de las tres páginas lo leía a su manera, y dos lo decodificaban dos veces.
- Las rutas que tomaban un país o una fecha de la dirección sin mirarlos los comprueban.

**Prueba**
- `libs/shared/formats`: 144 pruebas, con cada valor de la tabla de arriba.
- `audit-days.spec.ts`: lo hecho a las 9 de la noche en Santo Domingo sale en su día.
- `sale-return.spec.ts`: el último día para devolver es el de la empresa.
- La regla, contra el código de antes: 234 sitios.

**Lo que queda dicho**
- Hay datos anteriores que hoy no se aceptarían, como un cliente con el país en blanco. No se tocan: se corrigen al editarlos.
- Los campos de texto libre que no tienen formato, como la ciudad, no cambian.

**Control.** `verify:single-source`, regla `formats`. También falla si una expresión larga se escribe dos veces, y si uno de los formatos deja de reconocer su propio ejemplo. Sustituye a `verify:date-validators`, que comprobaba que `@IsDateString` fuera estricto: aun estricto aceptaba «2026».

**Para la sesión de Contabilidad.** Quedan 51 archivos suyos con su propia regla, apuntados en `pending`. Al corregir uno, el control pide quitarlo de la lista.

## FU-09 · Las tasas de ley

**Al ir a corregirlo apareció más.** El hallazgo citaba tres archivos y decía que las copias coincidían. La regla nueva encontró 83 sitios en 23 archivos, y no era solo cuestión de repetir un número: nadie tenía escrito cuál de las tasas de un país es la general, y cada parte lo resolvía a su manera.

| Dónde | Qué pasaba de verdad |
|---|---|
| Factura y producto nuevos | Proponían la tasa más alta de la lista: en Argentina, 27 % en vez de 21 % |
| Un producto con ITBIS | Guardaba su propia copia del 18 %. El día que la ley lo cambiara, cada venta se rechazaría hasta editar todos los productos |
| El comprobante electrónico | Solo conocía 18 y 16. Una tasa nueva se habría enviado a la DGII como «tasa cero» |
| Una factura con fecha pasada | Tomaba por omisión la tasa de hoy: en Ecuador, una de marzo de 2024 salía al 15 % y se rechazaba |
| Una factura argentina con dos tasas | Se declaraba a AFIP entera a la de la primera línea, y una tasa desconocida, al 21 % |
| Un producto con una tasa que nadie cobra | Se guardaba, y se rechazaba al facturar |
| La API pública | Decía `taxRate: 0` de un producto que se vende al 18 % |
| Un comprobante recibido con el ITBIS dentro del precio y sin decir la tasa | El impuesto se quedaba dentro del costo |
| La plantilla para importar productos | Ponía `0.18` de ejemplo en todos los países |
| Las tasas propias de la empresa | Las leían tres consultas, con dos tolerancias distintas |
| `0.35 / 100` | Da `0.0034999999999999996`. Le pasa a 2,760 de los 10,000 porcentajes de dos decimales |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Los paquetes de los 19 países ya no llevan tasas: solo dicen si son nacionales o dependen del lugar. El comprobante, las declaraciones y los formularios reciben la de la fecha del documento.
- *¿Quién es el dueño?* La tabla `statutory_tax_rates`, que ya tenía cada tasa con su vigencia y su base legal. Ahora dice también cuál es la general.
- *¿Qué impide que vuelva?* La base no admite dos tasas generales a la vez en un país. El constructor del comprobante no compila sin las tasas de la fecha. Y la regla `statutory-rates` busca las que queden escritas.
- *¿Se puede desplegar sin parar?* Sí. La columna nueva tiene valor por omisión, y la tasa de un producto pasa a poder estar vacía: la versión anterior ya leía ese vacío como «la general».

**Qué cambió**
- `localization/contracts/statutory-tax-rates.contract.ts` contesta qué tasas hay en una fecha y cuál es la general. `taxes/contracts/document-tax-rates.contract.ts` le suma las propias de la empresa y dice cuáles admite un documento. No hay otra consulta.
- Un producto sigue la tasa general, y solo guarda una si es distinta. El formulario lo dice: «General (18 %)». Una que nadie cobra se rechaza al guardar.
- Al cambiar la fecha de una factura nueva, sus líneas pasan a la tasa de esa fecha. Un borrador guardado conserva las suyas.
- El e-CF recibe las tasas de su fecha, o las de la venta que corrige. Una tasa que no está en vigor se rechaza y se nombra la línea; antes pasaba por «tasa cero».
- La caja firma sin conexión con las tasas que le dio el servidor junto con la clave.
- AFIP recibe un renglón por cada tasa.
- De porcentaje a fracción se pasa con `toFraction` y `toPercent`, de `@virtex/shared/money`.

**Prueba**
- `statutory-tax-rates.spec.ts`: cada país con tasa nacional tiene una general, y solo una; la base rechaza la segunda.
- `document-tax-rates.integration.spec.ts`: la tasa de una fecha, antes y después de un cambio de ley.
- `product-tax-rate.integration.spec.ts`: un producto sigue la general, guarda la suya, rechaza la que nadie cobra y dice la verdad en la API pública.
- Las del comprobante, con la ley cambiada: un ITBIS del 19 % sale como general, y uno que no está en vigor se rechaza.
- `product-form.tax-rate.spec.ts` y las de la factura, en la web.
- La regla, contra el código de antes: 83 sitios. Ahora, 0.

**Lo que queda dicho**
- Tres tablas llevan números iguales a una tasa y no lo son: las casillas impresas del IT-1, los códigos de AFIP y el selectivo de los seguros. Cada una lleva `statutory-rates-allow` y su motivo.
- Una caja sin actualizar no conoce el formato nuevo del permiso para firmar: vende con conexión y no firma sin ella hasta que se actualice.
- Las tasas de las órdenes de compra, los acuerdos y las solicitudes de cotización no las comprueba nadie todavía. Va con FU-44.

**Control.** `verify:single-source`, regla `statutory-rates`. Lee las tasas de cada país de las migraciones que las insertan y busca esos números en el código: como fracción, como `1.18` y dentro de un texto. Si dejara de poder leerlas, falla.

---

## FU-12 · Las cantidades y los precios por unidad

**Al ir a corregirlo apareció más.** El hallazgo hablaba de veinte funciones que redondean y de tres tolerancias. La regla nueva encontró 157 sitios fuera de Contabilidad, y con ellos una segunda pregunta que cada documento también contestaba solo: qué cantidad se puede escribir.

| Dónde | Qué pasaba de verdad |
|---|---|
| Una orden de compra a la que le falta una millonésima | Compras la daba por recibida, y el almacén no la tenía |
| Producir 0.375 kg | Se rechazaba: una orden de producción solo admitía dos decimales. La lista de materiales, cuatro, y el mínimo de una lista de precios, otros cuatro |
| Una línea leída del correo de un cliente | Su cantidad se redondeaba a cuatro decimales, y la del pedido escrito a mano a seis |
| Existencias iniciales y la factura que se está cotizando | Admitían cualquier número de decimales. La base guardaba otra cifra |
| Una cantidad enorme | Solo el producto tenía un máximo. En lo demás la base no podía guardarla y contestaba un error del servidor |
| Escribir 0 donde hace falta algo | El mensaje decía «mínimo 0» o «mínimo 0.000001» |
| Una línea de una lista de materiales con cantidad 0 | Se guardaba, y al producir se saltaba sin decirlo |
| Un precio mayor de 9,007,199,254 | El redondeo fallaba. En guaraníes o pesos colombianos es un precio posible |
| Las flechas del teclado en una cantidad o una tasa de cambio | Sumaban una millonésima |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Todo lo que redondea, resta o compara cantidades usa las mismas funciones, en el servidor, la web y la caja.
- *¿Quién es el dueño?* `@virtex/shared/money`, que ya era el de los importes. Una cantidad tiene seis decimales, y un precio por unidad también.
- *¿Por qué ya no hay tolerancia?* Se usaba para perdonar el ruido de las sumas en coma flotante. Ese ruido desaparece al redondear los dos lados, y lo que queda es una diferencia de verdad. Con una tolerancia, una millonésima real contaba como nada en un módulo y como algo en otro.
- *¿Qué impide que vuelva?* La regla `quantities`. Y el campo del formulario y el de la petición hacen la misma pregunta, así que no pueden admitir cosas distintas.
- *¿Se puede desplegar sin parar?* Sí. La migración solo ensancha cuatro columnas, y la versión anterior las lee igual.

**Qué cambió**
- `quantity.ts`, en la biblioteca: `roundQuantity`, `sumQuantities`, `quantityLeft` (lo que queda, nunca menos de cero), `exceedsQuantity`, `sameQuantity`, `isWholeQuantity`, `roundUnitPrice` y `sameUnitPrice`. Las proporciones y las tasas de cambio tienen también la suya: `roundRatio`, `roundFraction` y `roundExchangeRate`.
- `quantityProblem` y `unitPriceProblem` dicen qué le pasa a una cifra: no es un número, no es mayor que cero, es negativa, es demasiado grande o tiene demasiados decimales.
- De ahí salen `@IsQuantity` y `@IsUnitPrice`, en 43 campos de las peticiones, y `quantityField` y `unitPriceField`, en los formularios. Cada problema tiene su frase en los tres idiomas.
- `1790330000000-QuantitiesOfOneScale`: seis decimales en la orden de producción (lo planeado y lo producido), la lista de materiales y el mínimo de una lista de precios.
- En las pantallas, las flechas suman uno en una cantidad y un centavo en un precio. Se siguen admitiendo los seis decimales.

**Prueba**
- `quantity.spec.ts`, en la biblioteca y en la API. La segunda compara, cifra por cifra, lo que admite el formulario con lo que acepta el servidor.
- `production-order-lifecycle.spec.ts`: 1.125 kg de queso en dos partes, con 8.333333 litros de leche por kilo. El almacén y la orden dicen lo mismo.
- `procurement.spec.ts`: una orden de 10 con 9.999999 recibidas sigue abierta, propone la millonésima que falta y se cierra al llegar.
- La regla, contra el código de antes: 157 sitios. Ahora, 0.

**Lo que queda dicho**
- Los decimales que pide una autoridad en su archivo (cuatro, en el precio del e-CF) los pone el constructor de ese archivo.
- El factor entre dos unidades tiene doce decimales, y las horas de la nómina cuatro: no son cantidades de una cosa.

**Control.** `verify:single-source`, regla `quantities`. Busca redondeos con un número de decimales escrito ahí, comparaciones con tolerancia, campos que dicen «más que nada» con 0.000001 y cantidades de una petición con reglas propias.

**Para la sesión de Contabilidad.** Quedan 14 archivos en `pending`: activos fijos, asientos, plantillas y consolidación.

---

## FU-11, FU-44 y FU-36 · Lo que cuesta una línea, y los decimales de su moneda

Van juntos porque son la misma cuenta: cantidad por precio, menos su descuento, más su impuesto, redondeado a los decimales de la moneda. La caja la tenía escrita para vender sin conexión, el servidor para facturar, Compras nueve veces y la web una por formulario. Y qué moneda no tiene centavos lo decían tres listas distintas.

**Al ir a corregirlo apareció más**

| Dónde | Qué pasaba de verdad |
|---|---|
| Una venta de caja en pesos chilenos o guaraníes | La caja y su servidor redondeaban siempre a dos decimales: 990 con 19 % daba 1,178.10. La factura de la misma venta sí usaba los de la moneda |
| La orden que propone el asistente, y la que sale de una requisición | Llevaban 0 % de impuesto. El total salía corto, y el monto que decide si hace falta aprobarla también |
| La propuesta de orden del asistente | Decía «subtotal» y nada más. La tarjeta multiplicaba las líneas por su cuenta, y ninguna propuesta decía su moneda |
| Órdenes, cotizaciones y acuerdos | Ninguno comprobaba la tasa. Si nadie la escribía, la pantalla mandaba 0 % sin avisar |
| Una orden guardada a la que se le cambia el proveedor, el día o la moneda | Conservaba el impuesto y los decimales de antes |
| Dos personas convirtiendo la misma requisición | Quedaban dos órdenes. Y si fallaba marcarla como convertida, una orden suelta |
| La fecha de una orden sin fecha | Era la del día en UTC, que en Santo Domingo cambia a las ocho de la noche |
| Una orden nacida de una cotización ganada o de un acuerdo | No se anunciaba: lo que escucha las órdenes nuevas no se enteraba |
| Un precio acordado de 0.125 | La comparación lo leía como 0.13 y retenía la factura por diferencia de precio |
| Una factura de proveedor leída con IA | Redondeaba a dos decimales las cantidades y los precios por unidad |
| Un tiquete cobrado sin conexión | Calculaba el cambio otra vez, en lugar de usar el que vio la persona que cobró |
| El aviso de un cobro fallido | Dividía entre 100 las monedas que faltaban en su lista: 5,000 francos ruandeses salían como 50 |
| El precio de un plan con centavos | Se leía «$29.5» |
| Un importe imposible de guardar | Contestaba un error del servidor |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. La caja tiene que calcular sin conexión, así que comparte el código, no el texto: usa la misma biblioteca que el servidor.
- *¿Quién es el dueño?* `@virtex/shared/money`: `lines.ts` para la línea y el documento, y `currency.ts` para los decimales, que salen del catálogo ISO. Quién decide la tasa de una compra es otra pregunta y tiene su dueño en Compras (`purchase-tax-rates.ts`), sobre las tasas de FU-09.
- *¿Qué impide que vuelva?* Dos reglas nuevas. No buscan un nombre: leen el código y reconocen una cantidad por un precio, un importe por una tasa y una lista de monedas sin centavos.
- *¿Se puede desplegar sin parar?* Sí. No hay migración, y una pestaña abierta con la versión anterior sigue pudiendo guardar: el total que mandaba por línea se admite y no se usa.

**Qué cambió**
- `lines.ts`: `lineAmounts` y `documentAmounts` para lo que ya es un documento; `typedLineAmounts` y `typedDocumentAmounts` para lo que se está escribiendo, que nunca fallan; `chargedLines`, con el reparto del descuento del tiquete; `refundOf`, con lo que queda por devolver; `exceedsDiscountLimit`, el tope de quien cobra; y `priceBreakAt`, el precio por cantidad.
- `currency.ts`: `currencyDecimals`, `roundToCurrency`, `sumInCurrency`, `convertToCurrency`, `sameAmount` y `allocate`.
- Compras pregunta la tasa a un solo sitio: la que dice la línea, si está en vigor; si no, la del producto; si no, la general del día. Un proveedor del exterior no lleva. Las pantallas ofrecen las tasas en vigor con un solo campo (`vx-tax-rate`), y dicen «la habitual» cuando nadie elige.
- `PurchaseOrdersService` crea todas las órdenes por el mismo camino, en la misma transacción que lo que les da origen, y las anuncia después de confirmar.
- Las propuestas del asistente traen sus cifras calculadas por el servidor, con su impuesto y su moneda, y el panel y la página que las enseñan usan la misma pieza.
- El factor de cobro de cada moneda está en `saas/contracts/billed-units.ts`: el catálogo ISO más las tres que Stripe cuenta de otra manera (ISK, UGX y MGA).

**Prueba**
- `lines.spec.ts` y `currency.spec.ts`: 55 pruebas en la biblioteca. Son los mismos casos para el servidor, la web y la caja.
- `purchase-tax-rates.integration.spec.ts`, contra la base: la tasa habitual, la del producto y la general; el proveedor del exterior; una tasa que ya no rige, rechazada; una orden en pesos chilenos sin centavos; y dos personas convirtiendo la misma requisición, de las que solo una lo consigue. También que la orden confirmada es la que propuso el asistente.
- `accounts-payable.spec.ts`: el precio de 0.125 ya no retiene la factura.
- Las reglas, contra el código de antes: `line-amounts` encuentra 47 sitios en 24 archivos y `currency-decimals` 3. Ahora, 0.

**Lo que queda dicho**
- El valor de las existencias (cantidad por costo) sigue escrito en varios servicios. Lleva dos decimales a propósito y no es lo que cuesta una línea: es de FU-17.
- Los cobros, los pagos y el libro mayor siguen redondeando a dos decimales en cualquier moneda. No es una copia de esta cuenta, sino otra pregunta sin dueño, y casi la mitad es de Contabilidad: queda como FU-55.

**Control.** `verify:single-source`, reglas `line-amounts` y `currency-decimals`. La regla `quantities` busca ahora también una cantidad redondeada como si fuera dinero.

---

## FU-38, FU-40 y FU-46 · Huellas, cifrado y direcciones internas

Van juntos porque son la misma clase de decisión: algo que protege al producto y que cada archivo resolvía a su manera con las primitivas de Node.

**Al ir a corregirlo apareció más**

| Dónde | Qué pasaba de verdad |
|---|---|
| Cambiar `ENCRYPTION_SECRET` como decía la guía | Ninguna cédula, cuenta bancaria ni secreto de webhook se podía volver a leer. Todo llevaba la marca «clave de ahora», y la anterior solo se probaba con lo que llevaba otra marca, que nadie escribía. Demostrado con una prueba antes de corregir |
| Retirar el secreto anterior | No se podía nunca. Nada volvía a cifrar lo guardado: una cuenta bancaria se escribe una vez |
| El documento de un empleado mientras se cambia el secreto | Su huella también cambiaba, y la misma persona se podía registrar dos veces |
| La guía de despliegue en AWS | Decía «no se cambia». Un secreto filtrado se quedaba |
| Las huellas de las direcciones IP y los teléfonos | Eran un resumen sin clave. Son tan pocos que se pueden resumir todos y buscar el que coincide. El comentario del envío de SMS decía «con sal», y no la había |
| Ocultar una dirección IP | Tres copias. La de la auditoría no ocultaba las IPv6 |
| Comparar un secreto en tiempo constante | Trece llamadas, cada una con su idea de qué hacer si los largos no coinciden |
| Qué dirección es interna | No eran dos sitios, sino cuatro: también la geolocalización y las extensiones, que además resolvían el nombre por su cuenta |
| Un webhook de un flujo | Resolvía el nombre dos veces: una para comprobarlo y otra para conectarse |

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Había 107 llamadas a las primitivas en 48 archivos, fuera de Contabilidad. Quedan las de `common/security` y dos que exige un tercero: el SHA-1 del servicio de contraseñas filtradas y el SHA-384 del CUFE colombiano.
- *¿Quién es el dueño?* `common/security`, una pieza por pregunta. Lo cifrado de los certificados sigue en su almacén, con su clave y KMS, pero cifra con la misma pieza.
- *¿Por qué dos formas de escribir lo cifrado y no una?* Porque la versión anterior tiene que poder leer lo que escribe esta: conviven durante un despliegue y hay que poder volver atrás. Cambian el anillo de claves y la marca, no la forma.
- *¿Qué impide que vuelva?* Una regla que no deja llamar a las primitivas. Y las columnas cifradas se declaran en la entidad: la pasada de cada noche las encuentra ahí, y una prueba busca en la base las que tengan nombre de secreto y no estén.
- *¿Se puede desplegar sin parar?* Sí. No hay migración. Un inicio de sesión a medias sobrevive al cambio de versión.

**Qué cambió**
- `sealed-values.ts`: lo que se guarda cifrado lleva el nombre de la clave que lo selló. Para leer se prueba el anillo: la de ahora y la anterior. Lee también todas las formas que hubo antes.
- `sealed-columns.ts`: `sealedColumn`, `@KeptSealed` y `@FingerprintOf` dicen en la entidad qué va cifrado, para qué y cuál es su huella.
- `ResealingService`: cada noche vuelve a cifrar lo que está con la clave anterior, empresa por empresa, y dice en el registro cuándo se puede retirar. A petición, `npm run ops:reseal`. Comparte el recorrido con la rotación de las claves de firma (`common/database/reseal-rows.ts`).
- `digests.ts`, `tokens.ts`, `aead.ts` y `keys.ts`: resumir, comparar, crear un token, cifrar con una clave propia y derivarla.
- `personal-traces.ts`: una sola huella por persona, que necesita la clave. Para seguir un incidente, `npm run ops:fingerprint` dice cuál es la de un correo, un teléfono o una dirección.
- `outbound-address.ts`: `leadsInside` contesta mientras se escribe, con la misma lista que la conexión. Las extensiones se conectan ahora por `requestPublicAddress`.
- La [guía](../../operacion/rotacion-del-secreto-de-cifrado.md) dice cómo cambiar el secreto, también en AWS, y qué hacer si se filtró.

**Prueba**
- `resealing.integration.spec.ts`, contra la base: cambiar el secreto, seguir leyendo, volver a cifrar y retirar el anterior; una fila que ninguna clave abre; un valor reemplazado a mitad de la pasada; y la persona que no se registra dos veces.
- Un simulacro sobre una copia de la base de pruebas, con el rol restringido y `npm run ops:reseal`: 73 documentos de identidad y 1,071 direcciones de sesión pasaron al secreto nuevo. Otras 93 filas, que las pruebas habían dejado con una «x» en lugar de un secreto, se contaron y no se tocaron.
- `sealed-values.spec.ts`: cada forma anterior, escrita con Node y sin las piezas nuevas; lo alterado, y que la versión de antes lee lo que escribe esta.
- `personal-traces.spec.ts`, `digests.spec.ts` (con los ejemplos de RFC 4231 y RFC 7636) y `public-request.spec.ts`: 32 direcciones que llevan adentro, con las dos preguntas.
- Las reglas, contra el código de antes: `cryptography`, 107 sitios en 48 archivos; `outbound-addresses`, los tres jueces de más. Ahora, 0.

**Lo que queda dicho**
- `AUTH_SALT` no se cambia: no hay «salt anterior». Está escrito en su declaración y en la guía.
- La comprobación del inicio de sesión a medias guarda un resumen sin clave de la IP y el navegador. Dura minutos y no sale en ningún registro.
- La web y la caja usan WebCrypto, que es otro motor, para tres cosas distintas y sin secretos del servidor.

**Control.** `verify:single-source`, reglas `cryptography` (que sustituye a `verify:crypto`) y `outbound-addresses`.

**Para la sesión de Contabilidad.** Quedan tres resúmenes a mano en `pending`: `entry-request-key.ts`, `opening-balances-data-transfer.provider.ts` y `reconciliation.service.ts`. Se cambian por `contentDigest(...)`, que da el mismo valor.
