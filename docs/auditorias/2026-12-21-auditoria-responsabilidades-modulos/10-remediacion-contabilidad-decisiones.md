# 10. Contabilidad: cada problema, su solución y por qué

Este documento se escribió **antes** de cambiar el código. Recorre los 41 hallazgos de
[08](08-modulo-contabilidad.md) y uno nuevo, C-42. Para cada uno dice cuál es el problema, qué solución se pensó
primero, qué la descarta, qué se hará y por qué.

Estado de todos al escribirlo: **ABIERTO**. Un hallazgo se da por resuelto cuando su prueba falla antes del cambio y
pasa después, no cuando el código está escrito.

## Cómo se cuestiona cada solución

Los estándares exigidos se agrupan en nueve preguntas. Una solución que falla en una se descarta y se busca otra.

| Nº | Pregunta | Estándares que cubre |
|---|---|---|
| 1 | ¿Las cifras quedan bien, también las que ya estaban mal? | íntegro, preciso, consistente, transaccional, integridad referencial |
| 2 | ¿Qué pasa si dos personas lo hacen a la vez, si se repite o si el proceso se cae a la mitad? | concurrencia, idempotente, resiliente, tolerante a fallos, recuperable, disponible |
| 3 | ¿Se puede evitar el control por otro camino? | seguro, acceso granular, separación de funciones, validación en varios niveles, cumplimiento |
| 4 | ¿Un auditor puede saber quién, cuándo, por qué y desde qué documento? | auditable, trazable, reproducible |
| 5 | ¿Aguanta cientos de miles de asientos? | escalable, eficiente, alto rendimiento |
| 6 | Si mañana se añade un módulo, un documento o un país, ¿hay que acordarse de tocar esto? | desacoplado, cohesionado, extensible, reutilizable, configurable |
| 7 | ¿Se puede instalar sobre empresas con datos, volver atrás y ver si falla? | desplegable, versionable, actualizable, observable, diagnosticable |
| 8 | ¿La persona entiende qué pasa y qué hacer? | intuitivo, accesible, ergonómico, adaptable |
| 9 | ¿Hay una prueba o un control que impida que vuelva? | testeable, sin regresiones, mantenible |

Cada hecho lleva su nivel de certeza: **[probado]** se ejecutó; **[leído]** está en el código y no se ejecutó;
**[diseño]** es una decisión todavía sin construir.

---

## Lo que apareció al cuestionar las soluciones

### C-42 (nuevo, ALTA). Reabrir un ejercicio duplica su resultado

**Problema [probado].** Una venta de 20,000 es el único movimiento del año.

| Momento | Estado de resultados | Resultados acumulados | ¿El balance dice que cuadra? |
|---|---|---|---|
| Antes de cerrar | 20,000 | 0 | sí |
| Cerrado | 20,000 | 20,000 | sí |
| Reabierto | **40,000** | 0 | sí |
| Cerrado otra vez | **40,000** | **40,000** | sí |

El asiento de cierre es de tipo `CLOSING_ENTRY` y los informes lo excluyen. Su reversión se guarda como
`SYSTEM_GENERATED` y los informes la suman. El segundo cierre traslada entonces el doble.

**Primera idea.** Que los informes excluyan también «la reversión de un cierre». *La descarta la pregunta 6:* cada
consulta, presente y futura, tendría que recordar esa regla.

**Solución.** Una reversión hereda el tipo del asiento que revierte. Una migración corrige el tipo de las reversiones
de cierre ya guardadas; no cambia ningún importe, cuenta ni fecha. Un diagnóstico lista los ejercicios que se
volvieron a cerrar después de una reapertura, porque su traslado quedó doble: se corrigen reabriendo y cerrando otra
vez con el código ya arreglado.

**Por qué.** El par asiento y reversión siempre se anula en cualquier informe, sin que ninguno tenga que saberlo.

**Prueba.** Cerrar, reabrir y cerrar da el mismo resultado las tres veces.

---

## Fase A. Que nada deje cifras equivocadas

### C-01. Quien llama elige el tipo del asiento

**Problema.** La API acepta `entryType`. Un alquiler de 77,000 registrado como `CLOSING_ENTRY` sale en la balanza y
no en el estado de resultados.

**Primera idea.** Quitar el campo de la API. *La descartan las preguntas 1 y 3:* los asientos ya mal tipados seguirían
sin arreglo, y su reversión tampoco los corregiría (es C-42). Además la reapertura seguiría buscando los cierres «por
tipo y fecha» y revertiría asientos ajenos.

**Solución.**
- El tipo lo pone el servidor, en el contexto de contabilización. Enviarlo responde 400.
- La reapertura revierte los asientos que ese cierre generó, por su origen. Incluye el traslado de los ajustes de
  auditoría: si no se revirtiera, el nuevo cierre lo contaría dos veces.
- La base rechaza insertar un asiento de tipo especial que no venga de un proceso del sistema.
- Un listado enseña los mal tipados, y se corrigen con reversión y asiento nuevo.

**Por qué un disparador al insertar y no una restricción `CHECK`.** La restricción se evalúa también al actualizar las
filas viejas: impediría marcar como revertido justo el asiento que hay que corregir.

**Prueba.** 400 al enviarlo, y los cuatro estados coinciden entre sí.

### C-02. La aprobación mira dos puertas de siete

**Problema.** Corregir, importar, ajustar, los recurrentes y revertir contabilizan 300,000 sin aprobación. Quien
aprueba no ve qué aprueba, y su enlace está roto.

**Primera idea.** Llamar a la política en los cinco caminos que faltan. *La descarta la pregunta 6:* es el mismo
defecto con más copias; el octavo camino volvería a olvidarla.

**Solución.** Una sola vía para todo asiento que origina una persona: cupo, validación, política y, según el caso,
contabilizar o dejar pendiente. Ningún otro método público contabiliza por una persona. Además:
- **Corregir** se aprueba por el mayor importe entre el original y el nuevo. Si solo contara el nuevo, bajar 300,000 a
  100 no pediría aprobación. Hasta que se aprueba, el original no se toca.
- **Revertir** pasa por la misma política y tiene su propio permiso. La auditoría pedía al menos el permiso; deshacer
  300,000 mueve los libros igual que registrarlos.
- **Recurrentes:** se evalúa cada vencimiento, con el autor de la plantilla como solicitante. Aprobar solo la
  plantilla permitiría cambiarla después.
- No puede aprobar ni quien lo escribió ni quien lo envió.
- Al aprobar se vuelve a comprobar todo: período, cuentas, presupuesto y que el original siga sin revertir.

**Prueba.** Una por camino.

### C-03. Fusionar una cuenta del producto detiene la facturación

**Problema.** Las protecciones miran `isSystemAccount`, que ninguna cuenta tiene, en vez de `systemRole`.

**Primera idea.** Cambiar la marca que miran las protecciones. *La descarta la pregunta 3:* una cuenta también se usa
desde los ajustes de la empresa, bancos, categorías de activos, proveedores, plantillas o reglas, y ninguna de esas
referencias lleva marca.

**Segunda idea.** Deducir los usos de las claves foráneas de la base. *También se descarta:* de las cuentas por
defecto de la empresa solo dos columnas tienen clave foránea **[probado contra el esquema]**, y las plantillas guardan
sus líneas en JSON.

**Solución.** Un registro donde cada módulo declara dónde usa cuentas y cómo se trasladan. Con él, fusionar mueve la
función y los usos a la cuenta de destino en la misma transacción, o se rechaza diciendo cuáles lo impiden. La vista
previa y la ficha muestran «Dónde se usa». Se elimina `isSystemAccount`.

**Por qué.** Contabilidad no necesita conocer a los demás módulos, y un control compara las columnas que apuntan a
cuentas con lo declarado: una referencia nueva sin declarar rompe la CI.

**Prueba.** Recorre todas las funciones.

### C-04. Una cuenta inactiva sigue recibiendo asientos

**Problema.** La vigencia se mira solo al crear; que esté activa, nunca.

**Primera idea.** Comprobarlo en todos los asientos, sin excepción. *La descarta la pregunta 1:* no se podría anular
una factura cuya cuenta se desactivó después, ni cerrar un año con saldo en una cuenta bloqueada. El bloqueo ya causa
hoy ese problema **[leído]**: la fusión bloquea la cuenta de origen, y la reversión pasa por la misma comprobación.

**Solución.** `assertPostable(cuenta, fecha)` en el único punto donde se compone un asiento, para todo **hecho nuevo**.
Lo que el libro copia de sí mismo (reversión, cierre) sí puede tocar una cuenta cerrada. Si la cuenta se fusionó, la
reversión va a su sucesora, que es donde está ahora el saldo. Desactivar exige saldo cero en cuentas de balance; en
las de resultado no, porque el cierre anual las salda. Esa misma regla la usan el formulario y la API.

**Prueba.** Crear, corregir, importar y contabilizar un documento dan la misma respuesta; anular uno viejo funciona.

### C-07. Una fecha mal escrita crea un ejercicio

**Problema.** Un asiento rechazado con fecha de 2016 deja creado el ejercicio 2016 y bloquea el cierre de 2026.

**Primera idea.** Que nada abra un ejercicio por su cuenta. *La descarta la pregunta 2:* el 1 de enero nadie podría
facturar hasta que un contador entrara en «Períodos».

**Solución.** La guarda solo consulta. Al contabilizar se abre como mucho el ejercicio **siguiente y contiguo**, en la
misma transacción: si el asiento se rechaza, no queda nada. Hacia el pasado, nunca solo: es una acción con permiso en
«Períodos», contigua y con confirmación. Un ejercicio vacío en un extremo se puede quitar, para arreglar los que ya
dejó este defecto.

**Prueba.** Una petición rechazada no deja ejercicio, y un control impide escribir desde una guarda.

### C-08. Las cuentas de control aceptan asientos manuales

**Problema.** Un asiento manual de 50,000 a clientes, sin cliente: el mayor dice 63,600 y las facturas, 13,600.

**Primera idea.** Exigir el cliente o el proveedor. *La descarta la pregunta 1:* el mayor de terceros y la antigüedad
suman documentos, no asientos. Con el cliente puesto, la diferencia de 50,000 seguiría ahí.

**Solución.** El tercero se guarda en la línea del asiento, y lo ponen también los módulos. El mayor de terceros y la
antigüedad incluyen esas líneas como partidas propias, así que submayor y mayor salen de la misma fuente. Clientes y
proveedores exigen tercero (422). Inventario solo lo mueve su módulo: un asiento no puede mover existencias. La lista
de cierre incluye el cuadre de cada submayor.

**Límite.** Una partida manual aparecerá en la antigüedad, pero aplicarla contra una factura concreta es otra
función.

**Prueba.** 422 sin cliente; con él, el submayor cuadra.

### C-15. El libro mayor se corta en 100 líneas

**Problema.** La pantalla y el CSV muestran 100 de 169 movimientos sin avisar.

**Primera idea.** Subir el límite. *La descarta la pregunta 5:* solo aleja el corte.

**Solución.** Páginas en el servidor con saldo arrastrado, en un orden fijo (fecha, número, línea), y exportación
completa generada en el servidor por partes. Saldo inicial y final siempre visibles. Cada línea enlaza a su asiento y
muestra documento, tercero y dimensiones. Selector de libro y varias cuentas.

**Por qué.** El saldo corrido lo calcula quien tiene todas las líneas.

**Prueba.** El último saldo corrido es igual al final con cualquier número de líneas, en pantalla y en el archivo.

### C-17. El flujo de efectivo clasifica mal préstamos y activos

**Problema.** Un préstamo sale en operación, y un camión pagado por factura no aparece en inversión. La categoría de
la cuenta se pide y nadie la lee.

**Primera idea.** Leer la categoría de la cuenta. *Resuelve el préstamo, no el camión:* el pago toca proveedores, no
el activo.

**Solución.** La categoría pasa a ser un campo validado de la cuenta, con un valor propuesto. El pago de una factura
se reparte según lo que esa factura compró. Intereses, dividendos e impuestos van en líneas propias. Lo que no se
pueda atribuir se muestra como tal, nunca se reparte a ojo.

**Pendiente de un contador.** La clasificación propuesta por tipo de cuenta.

**Prueba.** Los dos casos caen en su sección y la diferencia sin explicar es cero.

### C-23. La baja de un activo anuncia otro resultado

**Problema.** La pantalla anuncia pérdida de 2,000; lo correcto era ganancia de 150.54. No se puede deshacer.

**Primera idea.** Corregir la fórmula del cliente. *La descarta la pregunta 6:* seguiría habiendo dos cálculos.

**Solución.** La vista previa la calcula el servidor con el mismo código que contabiliza; el cliente solo la muestra.
La baja pasa a ser un evento del activo, con anulación mientras el período esté abierto. Anularla devuelve la
depreciación, el deterioro y la revaluación al estado anterior.

**Prueba.** Vista previa y asiento coinciden en los cuatro convenios; anular deja el activo como estaba.

### C-34. Un devengo que no se puede revertir

**Problema.** La tarea que los revierte no está registrada y nunca se ha ejecutado.

**Primera idea.** Registrarla. *La descarta la pregunta 2, por dos motivos* **[leído]**: corre una vez al mes, así que
si el servidor está parado el día 1 ese mes se pierde; y solo mira períodos todavía abiertos, así que cerrar pronto
deja el devengo sin revertir para siempre.

**Solución.** Corre a diario y procesa todo lo que ya venció. Cada devengo lleva una clave que impide revertirlo dos
veces. El que falla se reintenta al día siguiente y sale en la lista de cierre con su motivo. También se puede
revertir a mano, y la aprobación del devengo cubre su reversión, porque quien aprueba la ve anunciada.

**Prueba.** Crear, avanzar un mes y encontrarlo revertido una vez. Un control falla si una tarea no está registrada.

---

## Fase B. Control y acceso

### C-05. El presupuesto no ve lo etiquetado

**Problema.** Tres gastos de 9,000 contra un límite de 10,000, y el control solo ve uno.

**Primera idea.** Sumar todo el gasto de la cuenta. *La descarta la pregunta 2* **[leído]**: se lee el gastado y luego
se contabiliza, sin bloqueo. Dos asientos simultáneos ven el mismo saldo y pasan los dos. El comentario del código
afirma lo contrario.

**Solución.** El límite de la cuenta suma todo, y el de una combinación suma esa combinación; se comprueban los dos.
La línea del presupuesto se bloquea durante la comprobación. Se vuelve a comprobar al aprobar. El formulario conserva
las dimensiones, y metas de ingreso y límites de gasto van aparte. Después, presupuesto anual con reparto mensual,
versiones y aprobación.

**Prueba.** Dos asientos a la vez: uno se rechaza. Guardar sin cambios no altera la línea.

### C-06. Una casilla cambia el libro de todos los informes

**Problema.** La balanza pasa de 140,000 a 7,000 al marcar una casilla.

**Primera idea.** Pedir confirmación. *La descarta la pregunta 1:* confirmar no hace correcto un libro incompleto.

**Solución.** El libro principal queda fijo cuando tiene asientos, también en la base. Cambiarlo es un proceso aparte,
con permiso, motivo y comparación antes y después; se rechaza si al libro nuevo le falta algún asiento o tiene otra
moneda. Cada informe elige su libro, así que casi nunca hará falta.

### C-09. El rol «Contador» no puede llevar la contabilidad

**Problema.** 35 de 64 pantallas le responden que no.

**Primera idea.** Añadirle los permisos que faltan. *La descarta la pregunta 3:* un solo rol que prepara, contabiliza,
aprueba y cierra es lo contrario de separar funciones.

**Solución.** Auxiliar contable, Contador, Contador general y Auditor. `journal_entries:post` se separa de
`journal_entries:create`, y revertir usa el suyo. La migración añade el permiso nuevo a los roles que hoy ya
contabilizan, para que nadie pierda acceso.

**Prueba.** Cada rol contra cada pantalla.

### C-10. Se pueden eliminar diarios que el producto necesita

**Problema.** Se elimina ACT-FIJOS y ya no se puede dar de alta un activo.

**Primera idea.** Añadir los dos códigos que faltan a la lista. *La descarta la pregunta 6:* es lo que ya se hizo
antes, y volvió a pasar.

**Solución.** La protección lee el catálogo único. Cada diario declara si admite asientos manuales: sí el general,
bancos y caja; no ventas, compras, cobros, pagos, nómina, depreciación, cierre, conciliación, activos ni inflación.
En los diarios de la empresa se elige.

### C-11. Dos puertas para cerrar un mes

**Problema.** Una pantalla no deja cerrar y la otra cierra sin avisar.

**Primera idea.** Un parámetro «forzar». *La descarta la pregunta 4:* reconoce pendientes que quizá nadie vio.

**Solución.** El servidor responde con la lista de pendientes. Para seguir hay que enviar un motivo y la huella de esa
lista: si entre tanto aparece otro pendiente, la huella no coincide y se vuelve a mostrar. Lo que no se puede saltar,
como un asiento sin contabilizar o un mes anterior abierto, no admite reconocimiento. «Periodos» lleva a la lista.

### C-18. La lista de cierre mezcla meses

**Problema.** Enero se detiene por aprobaciones de diciembre, y sus enlaces no filtran.

**Solución.** Cada punto define **una** consulta, y de ella salen la cifra y el enlace: no pueden discrepar. Ventas,
cobros, nómina e inventario registran sus pendientes. Se descartó corregir solo la fecha, porque los enlaces seguirían
abriendo la lista entera.

### C-30. La evidencia de un ajuste no se puede abrir

**Problema.** Se ve el nombre del archivo, sin descarga; sin política, no se puede ni adjuntar.

**Solución.** Se adjunta en el formulario, antes de enviar. La empresa decide si es obligatoria. Se descarga por la vía
segura de los demás archivos, la lectura queda auditada y la API deja de mostrar la clave interna. Se descartó añadir
solo el enlace: seguiría contabilizándose sin evidencia.

### C-41. El evento solo corre con los asientos aprobados

**Problema.** Cuatro asientos contabilizados, una sola ejecución del flujo.

**Primera idea.** Emitirlo en `markPosted` tras confirmar la transacción, como sugiere la auditoría. *La descarta la
pregunta 2:* si el proceso cae entre la confirmación y la emisión, el evento se pierde. Un control que a veces no corre
es peor que no tenerlo.

**Solución.** Bandeja de salida: el evento se guarda en la **misma transacción** que el asiento y un proceso lo
entrega, con reintentos. El consumidor lleva registro de lo ya procesado. Es lo que decide el
[ADR-0009](../../arquitectura/adr/0009-integracion-interna-y-outbox.md), aceptado y todavía sin construir para estos
eventos.

**Prueba.** Interrumpir entre confirmar y entregar: el flujo corre igual, y una sola vez.

---

## Fase C. Una sola experiencia

| ID | Problema | Primera idea y por qué no | Solución y por qué |
|---|---|---|---|
| C-12 | «Asientos» no busca; «Libro diario» no actúa y exporta sin filtros | Añadir a cada una lo que le falta: quedarían dos pantallas iguales | «Asientos» es la lista de trabajo, con filtros y acciones visibles. «Libro diario» es el informe que la API ya tiene. Cada una responde a una pregunta distinta |
| C-13 | El asiento solo se ve en un formulario; no hay borrador | Poner el formulario en solo lectura: sigue sin número, autor, historia ni adjuntos | Ficha del asiento para quien solo consulta. Borrador y contabilizar separados. Un borrador puede no cuadrar, porque para eso sirve; la base comprueba el cuadre al dejar de serlo. Un pendiente se retira o se corrige |
| C-14 | Un asiento automático no dice su documento | Enviar la clave de idempotencia desde cada módulo: seguiría adivinándose de un texto | `source_type` y `source_id`, obligatorios en el contrato: un módulo que no los declare no compila. Una referencia a treinta tipos de documento no admite clave foránea; la cubren la inmutabilidad en la base y un control de datos |
| C-16 | Un filtro dice «no hay» cuando sí hay | Abrir el árbol desplegado: ilegible con cientos de cuentas | El filtro despliega solo los grupos con resultados. «Eliminar» se sustituye por «Desactivar» y «Bloquear», con «Dónde se usa» |
| C-19 | El balance por centro de costo anuncia un descuadre falso | Ocultar el aviso: también ocultaría uno verdadero | El balance no ofrece ese filtro, y el servidor lo rechaza |
| C-20 | No lee el CSV del propio producto y calla el motivo | Cambiar la coma por punto y coma: rompería los otros archivos | Detecta el separador o se elige; muestra el motivo del servidor; ofrece un ejemplo. Un archivo repetido pide confirmación en vez de prohibirse, porque a veces es legítimo |
| C-22 | Un concepto con tres nombres | Corregir los tres textos: se separarían de nuevo | Glosario, y menú, pestaña y título leen la misma clave, con un control que los compara |
| C-24 | Cuatro pantallas de activos se ven mal | — | Anchos mínimos por columna, número de factura en vez del código interno, y «Guardar» activo solo con vista previa válida |
| C-25 | Inflación sale como error a quien no le aplica | — | La entrada depende de la política de la empresa, que se cambia en Ajustes |
| C-26 | Condiciones de pago, monedas e impuestos solo se miran | Hacer editable la tabla actual: se calcula de textos sueltos | Catálogo real que eligen clientes, proveedores y facturas. Una factura emitida conserva sus condiciones. Cambiar una tasa crea una vigencia nueva |
| C-27 | Para usar una plantilla hay que editarla | — | «Usar plantilla» en la lista y en «Nuevo asiento» |
| C-28 | Tres campos que nadie lee | — | Queda la categoría de flujo (C-17); se quitan las otras dos |
| C-29 | El buscador no encuentra cuentas ni asientos | — | Dos fuentes más en el registro que ya existe, con sus permisos |
| C-32 | 32 entradas ordenadas por tipo de ventana | Reordenar y cambiar direcciones: rompería los favoritos | Seis grupos por tarea, más Activos fijos e Impuestos. Las direcciones de hoy siguen funcionando |
| C-33 | Los estados no se comparan, no se abren y no se imprimen | Añadirlo a cada estado: cuatro copias | Un solo armazón: comparar con el período anterior o el presupuesto, abrir cada cifra, elegir libro y PDF. El balance separa los resultados anteriores sin cerrar |
| C-38 | La fusión promete avisar y no avisa | Escuchar el aviso en esa pantalla: se pierde al cerrarla | Aviso guardado en el centro de notificaciones, y un solo texto, el que es verdad |
| C-39 | Siete pantallas usan la fecha del equipo | Corregir las siete | `tenantToday()` en las siete y un control que impide volver a la del equipo |
| C-40 | Textos fijos, líneas sin orden, piezas muertas | — | Claves de traducción, número de línea guardado, borrar lo muerto y separar los controladores |

---

## Fase D. Capacidades que faltan

### C-35. El ejercicio siempre va de enero a diciembre

**Problema.** La ley permite cerrar en marzo, junio o septiembre, y el producto no.

**Primera idea.** Un campo «mes de cierre». *La descarta la pregunta 1:* cambiarlo con asientos dejaría meses fuera de
todo ejercicio o en dos a la vez.

**Solución.** Se elige al registrarse, entre los que admite el país, y se cambia mientras no haya asientos. Después, un
proceso guiado crea un ejercicio corto que une los dos calendarios sin huecos. Todo el que pregunta «¿qué ejercicio
es?» lee el calendario de la empresa, nunca el año de la fecha. **Pendiente de un contador:** que el artículo 300 siga
vigente.

**Prueba.** Un ciclo completo con cierre en junio.

### C-36. Los libros paralelos están a medias

**Problema.** Se crean libros que no se pueden leer ni cerrar.

**Primera idea.** Ocultarlos, como la propia auditoría acepta. *Se descarta:* es una función que se ofrece, y el núcleo
ya la admite.

**Solución.** Selector de libro en cada informe, pantalla de mapeos y cierre anual por libro: cada uno traslada su
propio resultado.

**Prueba.** Dos libros cerrados, cada uno con sus cuentas de resultado en cero.

### C-21. La consolidación pide un mapa que no tiene pantalla

**Problema.** No se puede completar una corrida sin usar la API.

**Solución.** La cuenta del grupo se elige en la propia cuenta; hay una pantalla de operaciones entre compañías; el
consolidado usa el armazón de C-33. La eliminación usa la cuenta con la que se contabilizó cada operación, no la
configurada hoy: si no, cambiar un ajuste cambiaría consolidados de años pasados.

### Otras de la fase

Presupuesto anual con versiones y aprobación (con C-05), y pantallas para lo que la API ya hace: devengos, bloqueo de
una cuenta en un período y cierre por módulo. La presentación según la NIIF 18 queda **pendiente de un contador**: sin
la fecha de adopción confirmada, construirla sería inventar una norma.

---

## Fase E. Arquitectura y controles

### C-31. El mayor no tiene una puerta pública

**Problema.** 17 carpetas ajenas importan su interior: 110 imports.

**Primera idea.** Mover todas las carpetas a una. *La descarta la pregunta 7:* un cambio enorme, imposible de revisar,
que no impide un import nuevo.

**Solución.** Dos contratos, contabilizar y consultar. Se migra cada módulo y la CI cuenta lo que queda: la cifra solo
puede bajar, hasta cero.

### C-37 (preventivo). Todo saldo se suma desde el primer asiento

**Problema.** 1.8 segundos de flujo de efectivo con 300,000 asientos.

**Primera idea.** Una tabla de saldos al día. *Se descarta:* la auditoría pide conservar que no exista, porque dos
fuentes pueden discrepar.

**Solución.** Una foto solo de ejercicios cerrados, que por definición no cambian. Se borra al reabrir o al ajustar, y
una comprobación la compara con la suma real. Sin foto, el informe suma como hoy: más lento, nunca distinto.

### Los diez controles de la CI

Los de la [sección 11](08-modulo-contabilidad.md#11-plan-por-fases-y-controles), más uno por C-42: cerrar, reabrir y
cerrar no cambia el resultado. Cada uno se verifica con un caso que lo rompe: un control que nunca ha fallado no se
sabe si funciona.

---

## Orden y por qué

1. **C-42 y C-01.** Son los únicos que dan cifras distintas del mismo año según el informe.
2. **Origen, tercero y vía única** (C-14, C-02, C-04, C-08, C-10, C-34, C-41). Comparten el mismo cambio en el
   corazón del mayor; hacerlos por separado sería abrirlo siete veces.
3. **El resto de la fase A, y luego B, C y D.** Las pantallas van después de que las cifras sean fiables.
4. **C-31 avanza en cada paso,** no al final.

Una migración por cambio, con vuelta atrás donde sea posible; donde no lo sea, lo dirá. Los asientos contabilizados no
cambian de importe, cuenta ni fecha en ninguna.

## Lo que hace falta de un contador

- La clasificación del flujo de efectivo (C-17).
- La vigencia del artículo 300 y del plazo ante la DGII (C-35).
- El formato impreso del libro diario (C-12).
- La fecha de adopción de la NIIF 18.

Todo lo demás se puede construir y comprobar sin esperar.
