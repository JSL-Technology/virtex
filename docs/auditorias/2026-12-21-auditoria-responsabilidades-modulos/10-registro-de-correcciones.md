# 10. Registro de correcciones

| Campo | Valor |
|---|---|
| Encargo | «Corrige cada uno de todos estos hallazgos sin omitir ninguno […] antes de solucionar cualquier problema quiero que lo cites y te cuestiones si la solución que vas a implementar cumple con las reglas de arriba» (22 de diciembre de 2026) |
| Alcance | Los hallazgos de [02](02-modulo-documentos-y-plantillas.md), [03](03-hallazgos-transversales-backend.md), [04](04-frontend.md) y [09](09-auditoria-visual.md). **Contabilidad queda fuera**: se corrige en otra sesión |
| Entorno | Desarrollo local, datos sintéticos `QA-`, sin efectos externos |
| Regla de cierre | Un hallazgo se da por corregido cuando una prueba fallaba antes y pasa después, y se comprobó en el producto en marcha si se ve en pantalla |

## Cómo se contrasta cada solución

Las reglas del encargo son muchas y varias preguntan lo mismo. Aquí se agrupan en ocho preguntas. Cada corrección
responde a las que le tocan, y dice en voz alta lo que **no** cubre.

| Pregunta | Reglas del encargo que reúne |
|---|---|
| **P1. ¿Arregla la causa, una vez?** | Mantenible, modular, cohesionado, desacoplado, reutilizable, separación de responsabilidades, arquitectura sostenible |
| **P2. ¿Protege los datos?** | Íntegro, consistente, preciso, transaccional, idempotente, integridad referencial, seguro ante concurrencia |
| **P3. ¿Es segura?** | Seguro, control de acceso granular, segregación de funciones, validaciones multinivel, cumplimiento normativo |
| **P4. ¿Aguanta un fallo y se recupera?** | Robusto, confiable, resiliente, tolerante a fallos, disponible, recuperable, gestión centralizada de errores |
| **P5. ¿Sirve igual con mucho volumen?** | Escalable, eficiente, alto rendimiento, optimizado |
| **P6. ¿La entiende y la puede usar cualquiera?** | Accesible, intuitivo, ergonómico, responsivo, multiplataforma, compatible |
| **P7. ¿Se puede vigilar y seguir su rastro?** | Auditable, trazable, observable, diagnosticable, fácil de monitorear y de administrar |
| **P8. ¿Impide que vuelva?** | Testeable, reproducible, automatizable, estandarizado, documentado, extensible sin regresiones, versionable, fácil de desplegar |

## Bloque 1. La red de seguridad y las piezas comunes del cliente

Código en `aeeb2607`. Las comprobaciones en vivo se repiten con
[`herramientas/visual/correcciones/bloque-1.js`](herramientas/visual/correcciones/bloque-1.js).

| Hallazgo | Antes | Después | Control que impide que vuelva |
|---|---|---|---|
| V-22 | 231 sitios donde un fallo podía leerse como «no hay datos» | Ninguna de 170 pantallas ni de las 29 secciones de Ajustes lo dice con la red cortada. Cinco de Contabilidad siguen pendientes | `network-cut.*.spec.ts`, `no-false-empties.spec.ts` |
| V-23 | `strictTemplates` apagado | Encendido, 0 errores | La propia compilación, en CI |
| V-24 | El menú de Usuarios se salía 25 px | 0 px | `one-dialog.spec.ts` |
| V-32 | 174 px tapados a 1280 px; 44 controles activos detrás; el foco, fuera | 0 px, 0 controles, el foco dentro tras 25 tabulaciones | `one-dialog.spec.ts`, `dialog.spec.ts` |
| V-36 | La dirección nombraba una pantalla que no se abrió | La dirección es la de la pestaña que se ve | `tab-router.service.spec.ts`, `tab-state.limit.spec.ts` |
| V-37 | El mismo texto para 26 usos | Acción y datos en las 68 rutas protegidas | `npm run verify:step-up-coverage`, en CI |

### V-23. El compilador no revisa las plantillas

**Cita.** `apps/core/client-web/tsconfig.json:32`: `strictTemplates` apagado.

**Solución.** Encender `strictTemplates`, `strictInjectionParameters`, `strictInputAccessModifiers` y
`typeCheckHostBindings`, y corregir cada error en su origen, sin `$any()` para callarlos.

**Contraste.** *P1:* la causa era la opción apagada; los errores eran la consecuencia. *P2:* dos eran datos mal leídos:
la moneda de la barra de estado, que no se veía nunca, y el nombre de los impuestos fijos, que ahora viaja traducido
desde la API (`invoices/invoices.service.ts`). *P8:* es la compilación normal; no depende de que alguien recuerde
ejecutar algo.

**Lo que no cubre.** Los textos de error que un marco recibe con el tipo correcto y el contenido equivocado. Eso lo
vigila V-22.

### V-22. Un error se muestra como «no hay datos»

**Cita.** `features/purchasing/rfqs/rfqs.page.html:6` y otras tres listas escribían «true»; 231 sitios convertían un
fallo en vacío.

**Alternativa descartada.** Corregir los 231 sitios uno a uno. Deja el siguiente al azar, y el 232 nacería igual.

**Solución.** Toda lectura pasa por un interceptor. Si falla, queda anotada en la ventana que la pidió
(`core/http/reads/window-reads.service.ts`). Las piezas que escriben «no hay…» preguntan primero ahí. Y el marco de la
ventana dice qué falta y qué hacer: reintentar si fue la red, pedir acceso si fue el permiso.

![Clientes, con la red cortada](capturas/correcciones/c-v22-clientes-con-la-red-cortada.png)

*Clientes, con la red cortada: dice que no lo sabe, qué falta y cómo seguir.*

**Contraste.** *P1:* una pieza, no 231 parches. *P4:* las lecturas que fallan por algo pasajero se repiten solas antes
de avisar; las escrituras, nunca. *P3:* ante un rechazo por permiso no se ofrece «Reintentar» ni se revela el nombre del
permiso. *P2:* al probar esto apareció un defecto grave: el editor de hojas de cálculo abría en blanco un libro que no
había podido leer, y «Guardar» lo sustituía por ese blanco. Ahora no deja guardar. *P8:* una prueba abre cada pantalla
con la red cortada y falla si alguna dice que no hay datos.

**Lo que no cubre.** Una lectura hecha por un temporizador de una pestaña oculta se anota en la ventana activa. Y
quedan cinco pantallas de Contabilidad, anotadas en `src/testing/network-cut.ts` para la sesión que lleva ese módulo:
`/accounting/audit-adjustments/new`, `/accounting/consolidation`, `/accounting/reconciliation/import`,
`/accounting/fixed-assets/categories/:id/revaluation`, y `/accounting/chart-of-accounts/:id/edit`, que se rompe si su
lectura falla.

### V-32 y V-24. El diálogo de emitir queda debajo del menú, y el menú de Usuarios se sale

**Cita.** `features/invoices/detail/detail.page.scss:213-222`: un diálogo hecho a mano, con altura 60 bajo un menú a 101.
`features/settings/user-management/user-management.page.ts:612`: un menú propio.

**Solución.** Un solo diálogo (`vx-dialog`) y un solo menú de fila en todo el producto. Se convirtieron el de emitir, la
ventana de Ajustes, invitar, editar y eliminar usuarios, «Añadir widget» y el segundo factor. Las alturas sueltas pasan
a la escala con nombre, también en la caja.

![Emitir, a 1280 px](capturas/correcciones/c-v32-emitir-a-1280.png)

*Emitir a 1280 px: el diálogo está entero y nada de lo de atrás responde.*

![Usuarios](capturas/correcciones/c-v24-menu-de-usuarios.png)

*Usuarios: el menú se recoloca dentro de la ventana y solo trae lo que la persona puede hacer.*

**Contraste.** *P1:* se borraron los diálogos propios y sus estilos; queda una pieza. *P6:* el foco entra y no sale, lo
de atrás queda inerte, `Escape` cierra y «atrás» también. En un teléfono, Ajustes ocupa la pantalla entera
([captura](capturas/correcciones/c-v32-ajustes-en-telefono.png)). *P8:* una prueba falla si otra pieza se declara modal,
tapa la ventana por su cuenta o escribe una altura con un número.

**Hallado de camino.** Los avisos y tres menús eran translúcidos y se leía el texto de detrás. La regla correcta
(`popover-surface`) existía y no la usaban. Corregido, con su prueba.

### V-37. La verificación de seguridad no dice qué autorizas

**Cita.** `shared/components/password-confirm-modal/password-confirm-modal.component.html:16`: «Acción protegida» en los
26 usos.

**Solución.** Una tabla (`core/services/step-up-actions.ts`) con las 68 rutas protegidas: qué acción es y qué datos la
identifican. Quien llama está obligado por el compilador a darlos. La ventana los enseña y dice si la autorización vale
una vez o unos minutos.

![La verificación nombra la acción](capturas/correcciones/c-v37-la-verificacion-dice-que-autorizas.png)

*Nombra la acción, sobre qué se hace y cuánto dura el permiso.*

**Contraste.** *P3:* cumple lo que pide OWASP, que la persona reconozca los datos de la operación. El servidor sigue
decidiendo; la ventana solo informa. *P1:* un texto por acción, en un sitio. *P6:* el campo de la contraseña queda
descrito por la acción, también para un lector de pantalla. *P8:* `verify:step-up-coverage` compara la tabla con los
controladores en los dos sentidos y falla si a una ruta le falta el texto en alguno de los tres idiomas.

**Lo que no cubre.** El texto lo compone el cliente con los mismos datos que envía. La prueba de identidad no va atada
criptográficamente a esos datos: un cliente manipulado podría enseñar una cosa y enviar otra. Las acciones de más
riesgo consumen su autorización en un solo uso.

### V-36. Al llegar a 12 pestañas, la pantalla y la dirección se contradicen

**Cita.** `core/tabs/tab-state.service.ts:397-428`.

**Solución.** Abrir una pestaña responde ahora si se abrió. Si no, la dirección vuelve a la activa sin dejar rastro en el
historial. Cuando el producto cierra solo la más antigua para hacer sitio, lo dice y ofrece «Reabrir». Si ninguna se
puede cerrar, explica por qué y lleva a la más antigua. «Cerrar todas», «Cerrar otras» y «Cerrar a la derecha» dicen
cuáles siguen abiertas.

| | |
|---|---|
| ![La 13.ª](capturas/correcciones/c-v36-se-cerro-la-mas-antigua.png) | ![Cerrar todas](capturas/correcciones/c-v36-cerrar-todas-dice-cual-queda.png) |
| *La 13.ª cierra la más antigua sin cambios, y se puede reabrir* | *«Cerrar todas» nombra la que queda y lleva a ella* |

**Contraste.** *P2:* nunca se cierra una con cambios sin guardar. *P4:* lo que se cierra, solo o de golpe, se puede
reabrir desde «Cerradas recientemente»; antes eso solo valía para las cerradas de una en una. *P1:* el mismo camino
sirve para el rechazo por permiso, que tenía el mismo defecto: la dirección quedaba nombrando la pantalla denegada.

**Diferencia con lo propuesto en 09.** La auditoría pedía que el aviso *ofreciera* cerrar la más antigua. El producto ya
la cerraba sola; preguntar cada vez estorbaría en el trabajo de todos los días. Se avisa después y se puede deshacer.

## Bloque 2. La pantalla solo ofrece lo que la persona puede hacer

Código en `4baf6498`, `fdc4cf9d`, `fb53d49b`, `9bffee86` y `595a9d3f`. Las comprobaciones en vivo se repiten con
[`bloque-2.js`](herramientas/visual/correcciones/bloque-2.js), que entra con una persona por cada rol de fábrica y otra
que solo puede mirar.

| Hallazgo | Antes | Después | Control que impide que vuelva |
|---|---|---|---|
| V-06 | 166 acciones ofrecidas sin permiso, en 57 pantallas, y 20 protegidas con otro | 0 fuera de Contabilidad, donde quedan 20 | `npm run verify:screen-permissions`, en CI |
| V-21 | El Contador recibía más de doce rechazos al entrar | 0, con los cuatro roles de fábrica y la persona que solo mira | `overview.spec.ts`, `overview.page.spec.ts` y el recorrido en vivo |
| V-11 | «Análisis» se enseñaba con una sola entrada que no servía | El área no aparece si nada de ella sirve | `active-module.service.spec.ts`, `route-access.spec.ts` |
| V-12 | «Nueva factura» dos veces; 24 peticiones | Una vez; de 14 a 17 peticiones, 5 de la propia pantalla | `overview.page.spec.ts` |
| V-17 | El tablero, en el navegador | En la cuenta de la persona, por empresa | `user-preferences.spec.ts`, `board.service.spec.ts` |

**La prueba de aceptación**, en vivo: una persona que solo puede mirar recorre las 104 pantallas con dirección propia y
las 29 secciones de Ajustes. El servidor no rechaza nada. Lo único que se le ofrece cambiar es «Editar» en Diarios, que
es de Contabilidad.

### V-06. La pantalla ofrece lo que el servidor va a negar

**Cita.** La lista entera está en el [anexo](evidencias/acciones-ofrecidas-sin-permiso.md): 166 acciones en 57 pantallas.

**Alternativa descartada.** Añadir un `*appHasPermission` a cada botón. Repite el permiso en 166 sitios, y el siguiente
botón volvería a nacer sin él.

**Solución.**

1. Cada pantalla declara una sola vez con qué permiso se cambia (`editPermission`) y qué más necesita para leerse
   (`alsoNeeds`, `anyOf`). El armazón común la pone en modo consulta a quien solo puede mirar: sin «Guardar» y con los
   campos bloqueados.
2. Las acciones de cada documento se declaran en un solo sitio, con su permiso y sus estados. Lo que impide el permiso
   no se enseña. Lo que impide el estado se enseña bloqueado, con el motivo.
3. Los enlaces preguntan a la ruta que abren (`appRecordLink`, `appCanOpen`). Un botón que cambia la pantalla lleva
   `appEditOnly`; un grupo de campos, `appEditLock`; lo que depende de un permiso, `appReveal`.
4. El menú «Crear nuevo», los atajos de teclado y su ventana de ayuda salen de la misma pregunta
   (`core/keyboard/shortcuts.service.ts`).

| | |
|---|---|
| ![Tickets de punto de venta, solo lectura](capturas/correcciones/c-v06-solo-lectura-tickets-de-caja.png) | ![Comprobantes fiscales, solo lectura](capturas/correcciones/c-v06-solo-lectura-ajustes-fiscal.png) |
| *Quien no vende en la caja no ve «Nueva venta», ni el botón «+» si no puede crear nada* | *Ajustes dice qué permiso haría falta, y bloquea los campos* |

**Contraste.** *P1:* el permiso se escribe una vez, en la ruta, y todo lo demás lo pregunta. *P3:* el servidor sigue
siendo quien decide; esconder no es proteger. De paso se cerraron dos huecos en el servidor: quien pide una compra ya no
puede aprobarla, y los adjuntos de una factura capturada exigen permiso de cambiarla. *P6:* con la cabecera bloqueada no
queda un formulario que se llena para nada. *P8:* el control cruza cada botón, enlace, menú y campo que guarda al
cambiar con el permiso que exige la API. También falla si un atributo de permiso no hace nada porque su pieza no está
importada, o si el cliente llama a una ruta que no existe. Con cuatro defectos puestos a propósito, encontró los cuatro.

**Lo que el recorrido en vivo encontró y el control no.** Dos botones, «Nuevo libro» en DataSheets y «Nueva venta» en
Tickets de punto de venta. El primero caía en la ruta de un libro existente, que se abre para mirar. El segundo lleva a
la caja, que es otra aplicación. El control reconoce ahora las dos clases. Y dos secciones de Ajustes pedían datos que
la persona no podía leer. En una de ellas, Comprobantes fiscales, el fallo se veía como un dato falso: enseñaba «Ambos»
como modo de emisión, fuera el que fuera.

**Lo que no cubre.** El control mira las acciones, no las lecturas: que una pantalla lea con el permiso de otro módulo es
V-20, en el bloque 5.

**Un error propio.** `4baf6498` dejó en rojo el lint del cliente en CI. Se corrigió en `fdc4cf9d`, y desde entonces el
lint completo se ejecuta antes de cada envío.

### V-21 y V-12. Inicio pide lo que la persona no puede ver, repite y acumula

**Cita.** `dashboard/dashboard.controller.ts:54-139`: todo el tablero exigía `dashboard:view`, y la pantalla lo pedía a
todos. «Nueva factura» salía dos veces.

**Alternativa descartada.** Que la pantalla comprobara el permiso antes de cada petición. Deja en el cliente una regla
que es del servidor y mantiene las 24 peticiones.

**Solución.** Inicio se compone en el servidor. Tres rutas (`/overview/activity`, `/events` y `/figures`) devuelven solo
lo que esa persona puede ver, en sus sucursales y con la fecha de la empresa. Los pendientes salen de los mismos dos
buzones que usa «Aprobaciones». Primero va «Te espera»; después, cuatro cifras como mucho, que llevan a Indicadores del
negocio.

| | |
|---|---|
| ![Inicio del Contador](capturas/correcciones/c-v21-inicio-contador.png) | ![Inicio de quien administra](capturas/correcciones/c-v12-inicio.png) |
| *El Contador ve lo suyo: una acción, tres cifras y ningún rechazo* | *Quien administra ve cada acción una sola vez* |

**Contraste.** *P1:* el tablero ejecutivo completo se mudó a Análisis; Inicio quedó con un solo trabajo. *P3:* quien está
limitado a unas sucursales ya no ve cifras ni actividad de las demás. *P4:* si falla un buzón, se dice cuál; antes
parecía vacío. *P5:* nueve peticiones que recalculaban lo mismo pasaron a una. *P2:* los importes se corrigieron en su
origen, como detalla la tabla de más abajo.

**Diferencia con lo propuesto en 09.** La auditoría pedía llegar a la mediana de 10 peticiones. Quedan entre 14 y 17 al
entrar, de las que cinco son de Inicio. Las demás son del marco: sesión, avisos, pestañas y periodo contable.

### V-11. Un área entera que no sirve a quien la ve

**Cita.** `core/modules/manifests/analisis.manifest.ts:35`: «Calidad de datos» se enseñaba a cualquiera.

**Solución.** La entrada pide poder cambiar clientes, proveedores o productos, que es lo que hace falta para decidir
sobre un duplicado. Un área sin ninguna entrada útil no se enseña. El menú, la ruta y las pestañas usan la misma regla
(`core/modules/route-access.ts`), que estaba escrita tres veces.

| | |
|---|---|
| ![Inicio de Miembro](capturas/correcciones/c-v21-inicio-miembro.png) | ![Calidad de datos, con el rol Vendedor](capturas/correcciones/c-v11-calidad-vendedor.png) |
| *Miembro ya no ve «Análisis»* | *Vendedor sí, porque puede corregir clientes. No se le pregunta por proveedores, que no puede ver* |

**Contraste.** *P3:* también el servidor cambió: «Buscar duplicados ahora» exigía solo ver. *P6:* Miembro ve ahora tres
áreas, y las tres le sirven.

**Lo que no cubre.** Calidad de datos sigue en Análisis. Su sitio es Ajustes › Conexiones y datos (V-10, bloque 8).

### V-17. El tablero de cada persona vive en el navegador

**Cita.** `core/services/dashboard.ts:220`: la disposición se guardaba en el equipo, sin distinguir persona ni empresa.

**Alternativa descartada.** Una columna más en la persona. Una persona trabaja en varias empresas, y cada una tiene su
tablero.

**Solución.** Una tabla de preferencias por persona y empresa (`users/preferences/`), con aislamiento por fila en la base
de datos y una lista cerrada de claves con tamaño máximo. El tablero se guarda ahí y se restaura al entrar desde otro
equipo.

| | |
|---|---|
| ![Indicadores del negocio](capturas/correcciones/c-v17-indicadores.png) | ![Organizando el tablero](capturas/correcciones/c-v17-organizando.png) |
| *Cada cifra dice de qué fechas es y qué significa* | *Se ordena arrastrando o con el teclado, y no quedan huecos* |

**Contraste.** *P2:* dos ventanas abiertas no se pisan sin avisar. *P4:* si la preferencia no se puede leer, se enseña el
tablero de fábrica y se dice; no se guarda nada encima. *P6:* cada tarjeta se mueve también con el teclado, y el orden
de lectura es el que se ve (WCAG 1.3.2). *P3:* al borrar a la persona o la empresa, sus preferencias se van con ella.

### Defectos hallados de camino, corregidos

No estaban en la auditoría. Se encontraron al tocar estas pantallas y se corrigieron con su prueba.

| Dónde | Qué pasaba |
|---|---|
| Cifras de ventas | Una factura acreditada por completo se restaba dos veces. La tendencia sumaba facturas anuladas |
| Antigüedad de cobros | La gráfica pintaba porcentajes inventados |
| Indicadores | «Presupuesto y real» sumaba en valor absoluto. El flujo de caja libre cubría el año natural y no el ejercicio. Un denominador en cero salía como 0.00. Los «vs. mes anterior» no comparaban nada |
| Productos más vendidos | Los importes salían rotulados como unidades |
| Gastos | Los ocho mayores se dibujaban como si fueran el total |
| Flujo de efectivo | La tarjeta leía campos que nadie envía |
| Fechas | Varias cifras usaban la zona horaria del servidor y no la de la empresa |
| Exportar una gráfica | Podía enviar cifras de la empresa al servidor público de Highcharts. Ahora se hace en el navegador |
| `/me/inbox` | Daba a cualquiera el número de borradores y vencidos, sin mirar permiso ni sucursal |
| Actividad reciente | Repetía líneas; los pagos a proveedor y las cotizaciones salían sin frase ni destino |
| Vencimientos | «Cobrar» no podía aparecer nunca. Las facturas de proveedor vencidas no estaban en ningún buzón, y las que esperan aprobación estaban en dos |
| Buzón | El título decía 5 y la insignia decía el número real. Al cambiar de empresa se veían los pendientes de la anterior |
| Aprobaciones | Exigía `workflows:decide`, así que quien aprueba por otra vía no entraba |
| Avisos | Uno enseñaba el importe sin formato. Llevaban la dirección de una pantalla; ahora llevan su tipo (parte de V-34) |
| Existencias bajas | El contador se paraba en 500 |
| Barra de estado | Pedía el periodo contable a quien no puede verlo: el último rechazo que quedaba en Inicio |
| Foto de un producto | La foto nueva de un producto que ya existía se veía y se perdía al guardar |
| Nombres de cuenta | En las gráficas salían siempre en español |
| Protecciones sin efecto | `appCanOpen` escrito sin valor no escondía nada, en cinco pantallas |
| Un enlace dentro de una fila | Abría dos cosas a la vez |

### Para la sesión de Contabilidad

Se encontraron aquí y **no se tocaron**, porque ese módulo se corrige en otra sesión:

- Las 20 entradas de `tools/verify/screen-permissions.baseline.json`.
- `/accounting/journals` ofrece «Editar» a quien solo mira. Su ruta de cambio se abre con `journal_entries:view`
  (`core/modules/manifests/contabilidad.manifest.ts:302`), y la API exige `accounting:manage_ledgers`
  (`journal-entries/journals.controller.ts:42`). La de alta pide `journal_entries:create`, que tampoco basta.
- `DELETE /chart-of-accounts/:id` se llama desde el cliente y no existe en la API.
- `consolidation/consolidation.service.ts:1069` excluye las facturas anuladas y además resta sus notas de crédito.
- Las cinco pantallas del bloque 1 que todavía confunden un fallo con un vacío.

### Anotado para otros bloques

- **Bloque 4:** `/unauthorized` no tiene región principal y enseña la dirección interna; «1 factura(s)» en unos 200
  textos; en Ajustes › Inteligencia artificial, «Solo lectura» sale dos veces y con dos nombres para el mismo permiso.
- **Bloque 5:** quien tiene `dashboard:view` y está limitado a una sucursal ve en Indicadores las cifras de toda la
  empresa.

## Bloque 3. Las acciones avisan y los enlaces llegan

Código en `de87cf46` (V-31) y `2341f716` (V-34). Las comprobaciones en vivo se repiten con
[`bloque-3.js`](herramientas/visual/correcciones/bloque-3.js) y
[`enlaces-de-correo.js`](herramientas/visual/correcciones/enlaces-de-correo.js).

| Hallazgo | Antes | Después | Control que impide que vuelva |
|---|---|---|---|
| V-31 | 31 de 98 acciones con consecuencias se ejecutaban al pulsar | Las 122 que hay hoy declaran su nivel; fuera de Contabilidad ninguna se ejecuta sin avisar | `npm run verify:consequences`, en CI, y el compilador |
| V-34 | 3 de 101 direcciones rotas en los avisos; 4 enlaces de correo y 38 artículos de ayuda, también | El servidor nombra 66 destinos y todos abren | `npm run verify:destinations`, `destinations.spec.ts` y `remedies.spec.ts`, en CI |

### V-31. Acciones con consecuencias que no preguntan

**Cita.** Hallazgo [V-31](09-auditoria-visual.md#v-31-acciones-con-consecuencias-que-no-preguntan). Un clic en Ajustes ›
Retenciones borraba el régimen, y otro en el formulario de factura la emitía.

**Alternativas descartadas.** Un interceptor que pregunte antes de cada petición: pregunta tarde, cuando la pantalla ya
cree que se hizo. Un decorador en el servidor: el servidor no sabe qué enseñar ni en qué ventana. Preguntar en todo: quien
confirma cincuenta veces al día deja de leer.

**Solución.** Un catálogo único por ruta (`consequences.contract.ts`) con dos niveles:

- **Se hace y se puede deshacer.** La acción corre al momento y el aviso trae «Deshacer», que llama a la ruta que la
  revierte.
- **Pregunta antes.** La ventana dice qué va a pasar, con el número, el importe o el nombre de lo que se toca, y pide el
  motivo cuando la ley o el rastro lo necesitan. El botón seguro es «Volver».

Las acciones que ya piden la contraseña conservan ese tercer paso (V-37). El método del cliente que llama a cada ruta
exige una **prueba de consentimiento** que solo fabrica la ventana: sin ella, no compila. Las rutas que no necesitan aviso
están en una segunda lista, con su motivo escrito.

| | |
|---|---|
| ![Pregunta antes de eliminar](capturas/correcciones/c-v31-pregunta.png) | ![Se hace y se puede deshacer](capturas/correcciones/c-v31-deshacer.png) |
| *Pregunta y dice qué se pierde. «Volver» no toca nada* | *Enviar a aprobación se hace al momento y se deshace* |

![Emitir desde el formulario también explica qué va a pasar](capturas/correcciones/c-v31-formulario-explica.png)

*«Emitir factura» en el formulario enseña lo mismo que en el detalle. Antes emitía con un clic.*

**En vivo.** Una solicitud de compra se envía, queda «Por aprobar», se pulsa «Deshacer» y vuelve a borrador. En
«Eliminar cliente», «Volver» no envía ninguna petición. «Emitir factura», en el formulario, abre la explicación y no
llama a la ruta que emite.

**Contraste.** *P1:* el nivel se declara una vez, no en cada pantalla. *P2:* «Deshacer» usa las mismas reglas del
servidor que la acción contraria. *P3:* el motivo queda en el rastro, y el permiso lo sigue decidiendo el servidor.
*P6:* se maneja entero con el teclado, y el aviso con «Deshacer» espera mientras se lee. *P8:* CI falla si aparece una
ruta que borra, anula, emite o envía sin nivel declarado, o si una pantalla la llama sin respetarlo.

**Lo que no cubre.** Las 32 acciones de Contabilidad quedan en la lista de pendientes de esa sesión. Quien llame a la
API por fuera del cliente no ve la ventana: ahí protegen el permiso, el motivo obligatorio y la contraseña.

### V-34. Avisos con un botón que no lleva a ninguna parte

**Cita.** Hallazgo [V-34](09-auditoria-visual.md#v-34-avisos-con-un-botón-que-no-lleva-a-ninguna-parte): «El servidor
escribe a mano direcciones que son del cliente. Nadie se entera cuando una cambia».

**Alternativa descartada.** Corregir las tres direcciones y añadir una prueba que las compare. Las seguiría escribiendo
el servidor, y lo guardado —un aviso de hace un mes— seguiría apuntando a la pantalla vieja.

**Solución.** El servidor dice **qué** es (`{ type: 'invoice', id }`) y nunca dónde se abre. La única tabla que conoce las
direcciones es `destinations.contract.ts`, con 66 nombres. La usan los avisos, el buzón, las aprobaciones, el buscador,
los procesos, el asistente, los correos, los artículos de ayuda y los remedios de un error. Una migración pasó a este
formato lo ya guardado.

Tres piezas más salieron de la misma causa:

- **El enlace trae datos y llega.** El código de un correo o el pago recién hecho viajan con la sección de Ajustes que
  los usa y se leen una sola vez. Lo que va dirigido a la aplicación entera no se convierte en filtro de una pestaña.
- **Un error dice dónde se resuelve.** El servidor adjunta el destino al rechazo, y el aviso de error lo ofrece como botón
  en cualquier pantalla, solo a quien puede abrirlo.
- **El aviso de agotados abre las existencias filtradas**, con la misma regla que lo cuenta. Si la lista ya estaba
  abierta, se filtra esa; no se abre otra.

| | |
|---|---|
| ![El aviso de agotados](capturas/correcciones/c-v34-agotados-aviso.png) | ![Las existencias, ya filtradas](capturas/correcciones/c-v34-agotados-lista.png) |
| *El aviso es un enlace* | *Abre las existencias con «Agotadas» elegido, y son los mismos dos* |
| ![El remedio de un bloqueo](capturas/correcciones/c-v31-emitir-explica.png) | ![La sección donde se resuelve](capturas/correcciones/c-v34-remedio-abre.png) |
| *Emitir sin RNC: el bloqueo ofrece ir a completarlo* | *Y abre esa sección sobre la factura, sin perderla* |
| ![Antes: el enlace del correo no hacía nada](capturas/correcciones/c-v34-correo-antes.png) | ![Después: entrega el código y responde](capturas/correcciones/c-v34-correo-despues.png) |
| *Antes. «Confirmar correo nuevo» abría el perfil y no enviaba el código* | *Después. Lo envía y dice qué pasó. Aquí, con un código de prueba* |
| ![Volver de pagar sin haber pagado](capturas/correcciones/c-v34-pago-sin-confirmar.png) | ![Volver de pagar](capturas/correcciones/c-v34-pago-confirmado.png) |
| *Volver con un pago que no consta. Antes decía «¡Pago completado!»* | *Volver después de comprar un plan, con el proveedor de pagos simulado* |

**En vivo.** Un navegador abre los 66 destinos desde Inicio: 26 pantallas, 12 secciones de Ajustes y 28 de un registro,
14 con un registro real de la empresa de pruebas. Ninguno acaba en «Página no encontrada» ni en un acceso denegado. Los
otros 14 de registro abren su pantalla; esa empresa no tiene ningún documento de esas clases. Con el proveedor de pagos
simulado, comprar un plan y volver dice «Estamos confirmando tu pago…», después «¡Pago completado!», y el plan ya es el
nuevo.

**Contraste.** *P1:* mover una pantalla es cambiar una línea, y también arregla los avisos ya guardados. *P2:* la
migración es compatible con la versión anterior mientras se despliega. *P3:* el enlace se ofrece solo a quien puede
abrirlo; el nombre se queda como texto para los demás. *P4:* un nombre que esta versión no conoce no abre nada, en vez de
fallar. *P7:* un aviso guardado dice de qué documento es, y se puede consultar. *P8:* CI falla si el servidor vuelve a
escribir una dirección, si un destino no existe en el cliente, si la pantalla no lee el parámetro que se le manda, o si
un remedio cuelga de un código que el servidor nunca lanza.

**Lo que no cubre.** Las 17 direcciones que siguen escritas en archivos de Contabilidad, anotadas como pendientes de esa
sesión; hoy todas abren. Y los errores que una pantalla enseña dentro del formulario, sin aviso flotante, todavía no
llevan botón: dicen la sección con palabras.

### Defectos hallados de camino, corregidos

| Dónde | Qué pasaba |
|---|---|
| Correo «confirma tu dirección nueva» | El código se perdía por el camino: nadie podía cambiar su correo |
| Volver de pagar el plan | El pago no se confirmaba al volver, y la pantalla decía «¡Pago completado!» antes de preguntarlo, también con el pago abandonado. Ahora dice «confirmando», «completado», o «todavía no; no vuelvas a pagar» |
| El servidor ante un pago sin cobrar | Respondía que todo estaba bien, con el plan viejo. Ahora lo rechaza y dice por qué |
| Uso de recursos tras cambiar de plan | Enseñaba los topes del plan que se acababa de dejar |
| Proveedor de pagos caído | Salía un «error interno». Ahora dice que el proveedor no responde y que se vuelva a intentar |
| Comprar un plan en desarrollo | La ruta solo aceptaba sesiones con la forma de Stripe y rechazaba las del proveedor simulado: el plan nunca cambiaba. Y el servidor anunciaba el simulado aunque estuviera usando Stripe |
| Verificar la identidad con el proveedor | Al volver no se decía si había salido bien |
| Segundo factor obligatorio | Mandaba a «Política de seguridad», que solo abren los administradores: el resto no podía activar el suyo ni entrar |
| Reabrir una conciliación | Mandaba el motivo vacío y el servidor la rechazaba siempre |
| Conciliación | «Deshacer lo automático» no deshacía lo de «Aplicar seguras» |
| Eliminar varios productos | Si uno fallaba, los demás no se intentaban y no se decía |
| Reabrir una orden de compra | Pedía el permiso de aprobar, y ninguna pantalla lo ofrecía |
| Solicitud de cotización | «Enviar a los proveedores» no enviaba nada. Ahora el botón dice lo que hace; el envío es H-06 |
| Bandejas de correo | Archivar no tenía vuelta atrás. Crear la dirección y cambiarla por otra eran la misma llamada |
| Caja | La tecla Entrar en el efectivo contado cerraba el turno |
| Certificado de firma | Un clic lo desactivaba |
| Ajuste de inventario | El enlace a las cuentas predeterminadas recargaba la aplicación y se perdía el borrador |
| Asistente | El cliente de una factura enlazaba con otra factura |
| Remedios de un bloqueo | Tres estaban puestos en códigos que el servidor nunca lanza: no podían aparecer |
| Ajustes sobre una lista filtrada | Abrir una sección borraba los filtros de la pantalla de debajo |

### Anotado para otros bloques y otras sesiones

- **Bloque 4:** «2 producto(s) agotados», y otros textos con «(s)».
- **Bloque 7:** los avisos del navegador no pueden llegar nunca: la aplicación registra `ngsw-worker.js`, que ninguna
  compilación genera, y al mensaje le falta el envoltorio que ese programa espera.
- **PR 213.** Al juntarlo con esta rama:
  - Sus textos ya corrigen los nombres de sección que no existían («Ajustes › Contabilidad», «Ajustes › Impuestos»…) y
    traen su propio control. Aquí no se tocaron, para no pisarlos.
  - Añade las dispensas de devolución dentro de `emission-mode-card.component.ts › loadMode()`, una lectura que aquí se
    quitó. Quien junte después debe leerlas aparte, solo con permiso de edición, y tomar la modalidad de
    `context().emissionMode`.
  - Un aviso nuevo que mande `link:` o `route:` no compila: hay que cambiarlo por `destination`.
- **Contabilidad:** las 32 acciones de `tools/verify/consequences.baseline.json` y las 17 direcciones de
  `tools/verify/destinations.baseline.json`. El enlace del asiento que espera aprobación, que abría «Página no
  encontrada», quedó corregido con la tabla común.

## Bloque 4. Accesibilidad, teléfono y coherencia visual

Código en `d1bb50b0`, `6c5e9293`, `41c209ae` y `5df057d0`. Todo lo que sigue se mide en un navegador de verdad con
`npm run verify:screens` (209 pantallas, en claro, en oscuro y a 320 px) y `npm run verify:phone` (el armazón a 320 px,
solo con el teclado). Las dos corren en CI.

| Hallazgo | Antes | Después | Control que impide que vuelva |
|---|---|---|---|
| V-15 | Cuatro defectos repetidos en 24 pantallas; 71 reglas de texto con un color de relleno | 0 fallos de axe en 209 pantallas y en los dos temas | `verify:screens`, `lint:contrast`, `lint:tokens` y `verify:accessible-names`, en CI |
| V-25 | A 390 px la barra medía 582: no se podía cerrar la sesión | A 320 px se busca, se navega, se cambia de empresa y se cierra la sesión, también con teclado | `verify:phone` y la regla `reflow` de `verify:screens`, en CI |
| V-16 | Tres márgenes, tres tamaños de título, 161 clases que nadie definía en 157 plantillas | Siete maneras de empezar una ventana, y un solo vocabulario de clases | `verify:style-classes` y la regla `heading` de `verify:screens`, en CI |
| V-14 | «Usted», textos en inglés, «1 factura(s)», «e-NCF» en un B02, claves sin comprobar | Una sola voz por idioma, escrita en la [guía de voz](../../guia-de-voz.md) | Doce reglas de `i18n:verify` y la regla `untranslated` de `verify:screens`, en CI |

### V-15. Accesibilidad: cuatro defectos que se repiten

**Cita.** Hallazgo [V-15](09-auditoria-visual.md#v-15-accesibilidad-la-base-es-buena-y-cuatro-defectos-se-repiten): el
botón de cerrar dentro de la pestaña, botones sin nombre, casillas sin etiqueta y contraste de 2.26 a 1 en el tema oscuro.

**Alternativas descartadas.** Corregir las 24 pantallas revisadas: el defecto estaba en las piezas comunes y volvería con la
siguiente. Oscurecer el color de marca para que sirviera de fondo y de letra: el propio producto explica por qué un mismo
color no puede hacer los dos papeles, y la marca la elige cada empresa.

**Solución.** La pestaña y su botón de cerrar son dos controles hermanos. El color de marca tiene tres papeles con nombre
—relleno, texto sobre la página y texto sobre el relleno— y `lint:tokens` rechaza el que no toca. `verify:screens` entra
con una empresa que tiene un registro de cada clase, abre las 209 pantallas y pasa axe en los dos temas. Donde axe no puede
decidir, porque hay algo encima, el contraste se mide sobre los píxeles que se ven.

| | |
|---|---|
| ![Antes: la entrada activa, a 2.26 a 1](capturas/v15d-tema-oscuro-contraste.png) | ![Después, en el mismo tema](capturas/correcciones/c-v15-oscuro.png) |
| *Antes. La entrada activa del menú, a 2.26 a 1* | *Después. Cero fallos de contraste en el tema oscuro* |
| ![Antes: los pasos de un proceso, uno encima de otro](capturas/correcciones/c-v15-flujo-antes.png) | ![Después: cada paso en su sitio](capturas/correcciones/c-v15-flujo-despues.png) |
| *Antes. Los pasos, dibujados en el mismo punto: solo se veía el último. Lo encontró la medida del contraste* | *Después. Se colocan en el orden del proceso* |

**Contraste.** *P1:* cuatro piezas comunes, no 24 pantallas. *P5:* las pantallas se reparten entre varios procesos.
*P6:* es la pregunta entera. *P8:* una pantalla nueva entra sola en la medida, porque la lista sale de los manifiestos; una
ficha sin registro de muestra hace fallar la verificación, en vez de quedarse sin mirar.

**Lo que no cubre.** axe no revisa todo WCAG: cero fallos no es una declaración de conformidad. Dos fichas no se abren,
porque las escribe el motor de IA y en las pruebas no hay: la propuesta de un agente y el ajuste propuesto por el
asistente de cierre. Y el interior de las hojas de datos lo dibuja Handsontable: se comprueba lo que lo rodea.

### V-25. En el teléfono no se puede cerrar la sesión

**Cita.** Hallazgo [V-25](09-auditoria-visual.md#v-25-en-el-teléfono-no-se-puede-cerrar-la-sesión): «Los avisos, el tema y
el menú de la cuenta quedan fuera de la pantalla. «Cerrar sesión» y «Ajustes» solo están ahí».

**Alternativa descartada.** Dejar que la barra se desplace de lado: la sesión se seguiría cerrando solo quien supiera que
hay algo más a la derecha, y con teclado no se vería dónde está el foco.

**Solución.** Por debajo de 768 px, la barra deja el menú, el buscador, las pestañas abiertas, los avisos y la cuenta; lo
demás pasa al menú de la cuenta. El menú lateral cerrado sale del recorrido del teclado. Las ventanas y Ajustes ocupan la
pantalla, con el índice y la sección por turnos. Todo botón mide al menos 44 px donde se toca con el dedo.

![El armazón a 320 px](capturas/correcciones/c-v25-telefono.png)

*A 320 px: la pantalla, el menú, las empresas y la cuenta, con «Cerrar sesión».*

![El asistente y Ajustes a 320 px](capturas/correcciones/c-v25-asistente-y-ajustes.png)

*El asistente, el índice de Ajustes y una sección.*

**En vivo.** El verificador hace el recorrido entero con el teclado: busca un cliente, cambia de pantalla, vuelve a la de
antes por las pestañas, abre el asistente y una sección de Ajustes, cambia de empresa y cierra la sesión. En cada parada
comprueba que el foco se ve, que nada se sale de los 320 px y que, al cerrar algo, el foco vuelve a donde estaba.

**Contraste.** *P3:* cerrar la sesión en un teléfono prestado es seguridad. *P6:* 320 px es el ancho que pide WCAG 1.4.10,
y lo que mide una ventana normal con la página al 400 %. *P8:* corre en CI, y `verify:screens` mide además que ninguna de
las 209 pantallas quede cortada a ese ancho.

**Lo que no cubre.** No se probó en un teléfono físico: es el modo teléfono de un navegador real, con pantalla táctil.

### V-16. Márgenes, títulos y botones que cambian de una pantalla a otra

**Cita.** Hallazgo [V-16](09-auditoria-visual.md#v-16): «Todas las pantallas usan uno de los armazones comunes […]. CI falla
si una plantilla usa una clase que nadie define».

**Medido antes de tocar.** 557 usos, en 157 plantillas, de 161 clases que no existían en ninguna hoja; 320 reglas que ya no
usaba nadie; márgenes de 0 en siete pantallas; el título a 24, 20 o 30 px. Cuarenta hojas volvían a definir la tarjeta, el
campo o el botón principal, y por eso el mismo botón medía distinto según dónde estuviera.

**Alternativa descartada.** Definir las 161 clases que faltaban. Cada pantalla se vería bien, y seguiría habiendo catorce
versiones de un campo.

**Solución.** Una ventana empieza de una de siete maneras —lista, documento, borrador, bandeja, resumen, aviso o lienzo—,
cada una con su pieza. Los botones, las tablas, los formularios y los avisos se escriben con un vocabulario común de
clases, que ningún componente puede volver a definir. Salieron unas 9,000 líneas de hojas de estilo repetidas.

| | |
|---|---|
| ![Antes: seis pantallas, tres márgenes](capturas/v16a-seis-pantallas-tres-margenes.png) | ![Después: el mismo comienzo](capturas/correcciones/c-v16-seis-pantallas.png) |
| *Antes. Seis pantallas, tres márgenes* | *Después. El mismo margen, el mismo título y la acción en el mismo sitio* |
| ![Antes: la ficha, sin márgenes](capturas/v16c-ficha-sin-margenes.png) | ![Después: la ficha de una factura de proveedor](capturas/correcciones/c-v16-factura-proveedor.png) |
| *Antes. La ficha de una factura de proveedor, sin márgenes* | *Después* |

**Contraste.** *P1:* una pieza por manera de empezar. *P5:* menos hojas que descargar. *P6:* lo aprendido en una pantalla
sirve en las demás. *P8:* CI falla si una plantilla usa una clase que nadie define, si una hoja define una que nadie usa, si
un componente redefine una del vocabulario o si una pantalla empieza de otra manera.

**Lo que no cubre.** Contabilidad conserva seis clases propias para sus avisos y sus botones de fila: se corrigen en su
sesión.

### V-14. La voz y los textos

**Cita.** Hallazgo [V-14](09-auditoria-visual.md#v-14): «usted» en nueve textos, mensajes del acceso en inglés, «e-NCF» en
un B02, «se envió a aprobación» para lo que se contabiliza al momento, y claves que se componen sin que nadie las revise.

**Alternativa descartada.** Corregir los textos citados. Al medir el catálogo entero aparecieron muchos más de la misma
clase, y sin una regla que se compruebe sola volverían.

**Solución.** Cuatro partes:

- **Una voz por idioma**, escrita en una página: la [guía de voz](../../guia-de-voz.md). Lo que se puede comprobar, se
  comprueba.
- **El texto dice lo que ocurrió.** Una factura de proveedor enviada responde contabilizada, en aprobación o retenida. El
  número se llama «NCF» o «e-NCF» según su tipo. El acceso con otra cuenta dice por qué se rechazó.
- **Un número concuerda con su nombre.** Había 77 textos con «(s)» y dos maneras de escribir un plural; el cliente nunca
  usaba el singular. Ahora el servidor, la web y la caja eligen la forma con la misma función.
- **Las claves compuestas leen sus valores del tipo que los declara.** La copia a mano se había quedado corta en once
  listas, y lo que faltaba salía como un código entre corchetes.

| | |
|---|---|
| ![Antes: Inicio](capturas/correcciones/c-v14-inicio-antes.png) | ![Después: Inicio](capturas/correcciones/c-v14-inicio-despues.png) |
| *Antes. «1 factura(s) sin cobrar» y «2026-12-26 · DOP 2300.00»* | *Después* |

**El portugués.** El catálogo es brasileño y tenía unos 430 textos escritos como en Portugal o de «tu», entre ellos casi
todos los errores del acceso: «Inicia sessão novamente», «Não encontrámos o que procuravas», «A guardar…». Se reescribieron
y el control rechaza las formas que en Brasil no se usan.

**Contraste.** *P1:* una función elige el plural en los tres programas. *P6:* quien lee en portugués o en inglés recibe la
misma calidad que en español. *P8:* CI falla con un «(s)», una palabra de otra variedad, un texto escrito en la plantilla o
una pantalla que pida un texto que no existe.

**Lo que no cubre.** 38 textos de Contabilidad con «(s)» o sin singular: son de su sesión y tienen su propia cuenta, que
solo puede bajar. El nombre de un período se guarda en español («Noviembre 2026») y se lee igual en los tres idiomas:
también es de Contabilidad. Y el tono no lo decide un programa: se mira al revisar.

### Defectos hallados de camino, corregidos

| Dónde | Qué pasaba |
|---|---|
| Hojas de datos | La cuadrícula no se veía, las cifras del ERP no calculaban y guardar no guardaba. En el teléfono, el panel tapaba la hoja |
| Pestañas | Al recargar podía perderse la pestaña en la que se estaba |
| Formularios de edición | Un formulario cuyo registro no se pudo leer se podía guardar en blanco con la tecla Entrar |
| Buscador general | Su texto de resultados no existía con la cantidad: salía el final de la clave |
| Acuerdos de compra | Se ofrecía liberar uno a quien solo puede verlo |
| Acuerdos y cotizaciones | La lista no decía el nombre del proveedor |
| Número de documento | Una pantalla enseñaba la clave de su texto, y otra «null» como identificación fiscal |
| Mapa de relaciones | Quedaba en blanco al cambiar el tamaño de la ventana y en el teléfono |
| Filas de varias tablas | Solo se abrían con el ratón, y sus botones solo se veían al pasar por encima |
| Avisos flotantes | Tapaban el título y la acción principal de la pantalla |
| Aplicación conectada | Pedir permiso con una dirección mal formada respondía «no tienes acceso» |
| Entrada | «Show password» y «Hide password» salían en inglés para todos, y al botón no se llegaba con el teclado |
| Botón del tema | Siempre en español |
| Mi perfil | Enseñaba un teléfono dominicano de ejemplo a todo el mundo, y no dejaba elegir portugués como idioma inicial |
| Impuestos | El país era un código que se escribía a mano, y dejarlo vacío daba error |
| Sector de la empresa | Había tres listas distintas; el perfil enseñaba `technology`. Hay una, y el servidor la comprueba |
| Barra de estado | El período salía como `2026-12` |
| Jurisdicciones y retenciones | Las tablas enseñaban `STATE`, `VAT` y la fecha sin formato |
| Idioma del servidor | Contestaba en el idioma del navegador, no en el de la pantalla: con el navegador en inglés, «Province» y «Postal code» en un formulario en español, y también los motivos de un rechazo. La web y la caja dicen ahora en qué idioma están |
| Pista de auditoría | 35 clases de registro —órdenes, empleados, roles, almacenes— no tenían nombre y salían en inglés. Hay una sola lista, con tipo: quien escribe en la pista y el catálogo la leen |
| Plan | Se describía de dos maneras: «Sin subsidiarias» al contratarlo y «Hasta 0 subsidiarias» al cambiarlo |
| Campo del teléfono | Un número de un país que no servimos enseñaba otro país, y sin la lista de países la pantalla fallaba |
| Elegir un archivo | Al importar datos, solo se podía con el ratón, y soltar el archivo donde la pantalla lo pide sacaba de la aplicación. En otras cinco pantallas el teclado llegaba al selector y no se veía. En tasas de cambio hablaba el idioma del navegador |
| Ajustes en el teléfono | «Configuración» y «Mi perfil» abrían lo mismo. La primera abre ahora el índice, y al pasar de una sección al índice no se pierde el foco |
| Asistente | Al cerrarlo, el foco se perdía. Vuelve al control que lo abrió |
| Aviso de prueba | Una ruta que nadie usaba mandaba un aviso escrito en español. Se quitó |
| Los verificadores | Varios medían de menos y terminaban en verde: ahora una pantalla mal escrita, una sin registro o un texto tapado se dicen |

Al subir el bloque, CI encontró dos más. La copia de seguridad lógica no podía leer once tablas nuevas de esta rama. Y el
despliegue en AWS no llevaba el antivirus que la API exige para arrancar. Los dos están corregidos, con su control.

Y una tercera, en el propio verificador: `verify:phone` salió en rojo en `41c209ae` por tres textos que un panel abierto
tapaba o dejaba en su sombra. El texto estaba bien y la medida no. Ahora se mide sin sombras, y lo tapado no se mide. Con la
medida de antes se repiten los tres fallos en local; con la nueva pasan las 53 comprobaciones.

### Anotado para otros bloques y otras sesiones

- **Bloque 5:** el oficio por defecto de quien entra con la cuenta de la empresa se pide como un identificador escrito a mano.
- **Bloque 7:** las listas de acuerdos y de cotizaciones se cortan en 200, y la cotización nueva solo lee 100 solicitudes.
- **Contabilidad:** 38 textos con «(s)» o sin singular; el nombre de los períodos, solo en español; la lista de cierre
  enseña textos del servidor en inglés.
- **Licencia:** las hojas de datos usan Handsontable con la clave de evaluación, que no sirve para uso comercial. Hay que
  comprar la licencia o cambiar la pieza antes de vender el producto.
