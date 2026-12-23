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
