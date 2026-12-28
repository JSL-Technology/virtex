# 04. Registro de correcciones

De cada hallazgo corregido: qué se pensó antes de tocarlo, qué cambió, qué lo demuestra y qué impide que vuelva.

Las cuatro preguntas son las de la [auditoría de fuente única de verdad](../2026-12-27-auditoria-fuente-unica-de-verdad/README.md): si desaparece la causa y no solo el síntoma, quién es el dueño, qué impide que
vuelva y si se puede desplegar sin parar.

## SD-06 · El importe de una aprobación

`workflow-engine/workflow-approval.source.ts:38-39` elegía el importe con `/amount|total|monto|importe/i` sobre el **nombre** de la variable, y la moneda con `/currency/i`.

**Al ir a corregirlo apareció más**

| Dónde | Qué pasaba de verdad |
|---|---|
| Aprobar desde el centro de aprobaciones | Si el autor ponía sus propias respuestas, «Aprobar» enviaba la primera. Con `denegar` y `autorizar`, en ese orden, **aprobar denegaba** |
| Un paso que pide un formulario | Se ofrecía «Aprobar» y el motor lo rechazaba después |
| Un proceso que arranca con un evento, como la plantilla «Revisión de facturas de proveedor» | No enseñaba ningún importe, aunque la factura lo tiene |
| Una variable con un punto en el nombre (`invoice.total`) | Se guardaba de una forma y se buscaba de otra: una condición sobre ella no se cumplía nunca |
| Los importes en las tareas y en la ejecución | Eran un número suelto, sin moneda |
| La forma de una variable | Estaba declarada dos veces, en la API y en la web |

**Antes de corregir**
- *¿Desaparece la causa?* Mejorar la expresión, o preferir el número más grande, habría sido seguir adivinando. El dato necesitaba decir lo que es.
- *¿Quién es el dueño?* Quien diseña el proceso, para los datos que pide a mano; el catálogo de eventos, para los de un documento. El contrato es uno, `libs/shared/types/src/lib/contracts/workflow.contract.ts`, y lo usan la API y la web.
- *¿Qué impide que vuelva?* Una puerta que lee el código con sus tipos, no con una búsqueda de palabras. La primera versión, por texto, daba unos cuarenta falsos avisos.
- *¿Se puede desplegar sin parar?* Sí. La migración `1790340000000` solo convierte lo que un evento declara como dinero, y se puede deshacer. Un proceso que alguien escribió a mano no se toca: nadie puede saber por él cuál es el importe.

**Qué cambió**
- Dos tipos nuevos de variable, **Importe** y **Moneda**. El importe dice en qué moneda está; si no lo dice, es la de la empresa.
- Quien diseña marca «Es el importe que se aprueba». Puede haber uno como máximo, y publicar con dos, o con una moneda que no existe, falla con su explicación.
- **Si ninguno está marcado, no se enseña ninguno.** Un importe equivocado es peor que un hueco.
- «Aprobar» y «Rechazar» del centro solo se ofrecen cuando el paso tiene esas dos respuestas y no pide un formulario. Si no, dice que se contesta en el paso y lleva a él.
- La tarea enseña el importe primero y con su moneda, y lo mismo la ejecución.

![Quien aprueba ve RD$185,000.00](capturas/sdv-06-aprobacion-con-su-importe.png)

Las dos solicitudes de arriba son de antes: su proceso no dice cuál es el importe, y ya no se inventa uno. Se marca al crear una versión nueva.

![El diseñador: el tipo Importe, su moneda y «Es el importe que se aprueba»](capturas/sdv-06-el-proceso-dice-cual-es.png)

**Prueba.** `workflow-approval.source.integration.spec.ts`, contra la base: siete casos. Con el código anterior fallan seis. `amounts-of-a-process.migration.spec.ts` lleva la migración de ida y de vuelta.

**Lo que queda dicho.** El aviso que manda un proceso escribe `{{total}}` como un número sin moneda. Ya se sabe que es dinero; lo escribe bien FU-35, que es el dueño de cómo se escribe un importe.

**Control.** `verify:decisions-by-text`, dentro del CI. Lee 3,010 archivos con el compilador y encuentra quien decide con una expresión sobre un nombre o un texto que escribe una persona. Con el código anterior señala las dos líneas. Quedan cinco
en `pending`, cada una con su hallazgo: dos son de Contabilidad, dos de SD-18 y una de SD-01.

---

## SD-07 · Lo que se debía un día que ya pasó

`customers/customer-payments.service.ts:709-790` y `accounts-payable/accounts-payable.service.ts:1919-1994` sumaban el saldo de hoy, se pidiera la fecha que se pidiera.

**Al ir a corregirlo apareció más.** Con una prueba que recorre un mes entero, día por día, y compara con el mayor: **el reporte de proveedores fallaba 26 de 31 días y el de clientes, 29.**

| Dónde | Qué pasaba de verdad |
|---|---|
| El estado de cuenta de un cliente | Una factura anulada seguía sumando para siempre. Una nota de crédito anulada, igual |
| Una factura cobrada y después devuelta en parte | La empresa le debe dinero al cliente. Está en el mayor y no estaba en ningún reporte: la antigüedad salía descuadrada, también la de hoy, y pedía investigar algo que era correcto |
| La lista de lo que cambia una deuda | Estaba escrita cuatro veces: en los dos estados de cuenta y en las dos cuentas del saldo. Ninguna decía lo mismo |
| Los dos reportes de antigüedad | Eran dos copias de unas ochenta líneas (FU-43). También el filtro por sucursal |
| Una anulación sin asiento | Se fechaba en UTC. A las diez de la noche en Santo Domingo ya contaba como del día siguiente |
| Si la consulta de la tasa fallaba por otra causa | Se tragaba el error y usaba la tasa vieja. Ahora solo cuando no hay tasa |
| Las líneas de un cobro y de un pago | No tenían índice por su documento: cada consulta leía las de todas las empresas |

**Antes de corregir**
- *¿Desaparece la causa?* Restarle al saldo de hoy lo cobrado después arreglaría el caso de la captura y nada más. La causa es que nadie era dueño de «qué cambió y cuándo».
- *¿Quién es el dueño?* Ventas y Compras dicen, cada uno una sola vez, qué movimientos cambian lo que se debe (`receivable-movements.ts` y `payable-movements.ts`). Lo demás los suma: el saldo guardado, lo que se debía un día, el reporte y el estado de cuenta.
- *¿Qué impide que vuelva?* El tipo del movimiento es una lista cerrada compartida con la pantalla: uno nuevo sin su nombre en los tres idiomas o sin su página no compila o no pasa la puerta.
- *¿Se puede desplegar sin parar?* Sí. La migración `1790350000000` solo añade dos índices.

**Qué cambió**
- Un documento que se deshizo son dos movimientos: el de su día y el contrario, el día en que se deshizo. Por eso sumar hasta una fecha da lo que se debía esa fecha.
- `OwedDocuments` (`shared/database/owed-documents.ts`) contesta también qué se debía un día (`standingOn`), qué se le ha quitado a un documento (`takenOff`) y las líneas de un estado de cuenta.
- Un solo reporte de antigüedad para los dos lados, `shared/statements/aging-on.ts`.
- El reporte enseña lo que se debe **en sentido contrario**, «A favor del cliente» o «A favor de la empresa», cuando lo hay.
- El título «Cliente» de la tabla estaba a la derecha y los nombres a la izquierda.

| Fecha pedida | Antes: reporte y mayor | Ahora: reporte y mayor |
|---|---|---|
| 28-12-2026 | 1,470 y 1,470 | 1,470 y 1,470 |
| 24-12-2026 | 1,470 y 1,770 | **1,770 y 1,770** |

![Al 24 de diciembre, las facturas y el mayor como estaban ese día](capturas/sdv-07-antiguedad-de-un-dia-pasado.png)

![Una factura cobrada y devuelta en parte: 100 a favor del cliente, y el reporte cuadra](capturas/sdv-07-a-favor-del-cliente.png)

**Prueba**
- `customer-payments.spec.ts` y `accounts-payable.spec.ts`: un mes con facturas, un cheque devuelto, una anulación, notas de crédito y de débito, dinero a cuenta y una devolución de algo ya pagado. El reporte es igual al mayor los 31 días.
- El estado de cuenta resta la factura anulada, y en el día de la empresa.
- `aging.page.spec.ts`: la columna sale solo cuando hay algo a favor.
- Con 300,000 facturas en la base, el reporte tarda entre 0.4 y 2.4 segundos según la fecha. Buscar primero los documentos que podían deberse tardaba de 1 a 12, y dejaba una manera de olvidar uno.

**De paso.** La misma medición enseñó que PostgreSQL gastaba hasta ocho segundos en compilar una consulta que tarda uno. En producción queda apagado (`jit` en `deploy/terraform/foundation/database.tf`).

**Lo que queda dicho.** El reporte ya dice que la empresa le debe dinero a un cliente, pero todavía no hay una función para devolvérselo ni para aplicarlo a otra factura. Va con FU-55, en la etapa 6.

**Control.** `verify:single-source`, regla `owed-documents`: ahora también señala a quien sume cobros, pagos o notas para saber qué queda. Con el código anterior encuentra las dos cuentas del saldo.

**Para la sesión de Contabilidad.** Su rama trae dos consultas con los documentos de un cliente y de un proveedor (`customerDocumentsSql` y `supplierDocumentsSql`). Al unirla se cambian por estas, que dan las mismas columnas y además las anulaciones:
`movementsSql(RECEIVABLE_MOVEMENTS, { organization: '$1', timeZone: '$3' })`. Sus partidas de diario entran como un movimiento más: se añade `journal_entry` a `OWED_MOVEMENT_KINDS` y se suman dentro de `aging-on.ts`, no en cada servicio.
