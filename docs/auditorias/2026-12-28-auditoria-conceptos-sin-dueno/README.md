# Auditoría de conceptos sin dueño

28 de diciembre de 2026, sobre `12ec5bd51`. Servidor, cliente web, caja, librerías, motor de IA y base de datos.

Nace de dos documentos sobre las plantillas de documentos. El primero ya se había validado el 21-12-2026; el segundo es una propuesta nueva, la **plataforma documental**, que se analiza en su
[propia carpeta](../../plataforma/plataforma-documental/README.md). Aquí se contesta la otra mitad del encargo: **¿qué otras partes de VIRTEX tienen el mismo problema?**

## La pregunta

El caso de partida: en Archivos se puede marcar un PDF como «plantilla de factura». Se guarda, tiene su etiqueta, su carpeta y su pestaña. Y ninguna factura la usa. La factura no sabe que existe, y el
repositorio está haciendo un trabajo que no es suyo.

Dicho en general, un concepto del negocio que no tiene dueño. Se nota de siete maneras, y las siete se le preguntaron a cada módulo, tabla, campo, permiso, ruta y componente:

| | |
|---|---|
| **P-1** | ¿Se pide o se ofrece algo que nadie usa? |
| **P-2** | ¿Vive un concepto dentro del registro de otro? |
| **P-3** | ¿Decide un nombre o un texto libre? |
| **P-4** | ¿Hacen varios sitios lo mismo porque no es de ninguno? |
| **P-5** | ¿Cambia algo del pasado con los datos de hoy? |
| **P-6** | ¿Se cambia sin rastro, versión ni fecha algo que decide dinero, documentos o acceso? |
| **P-7** | ¿Promete la pantalla algo que no pasa? |

## La respuesta

**Sí, el problema es real y no es solo de las plantillas.** Hay 20 hallazgos: 7 altos, 9 medios y 4 bajos. De 79 carpetas del servidor, 46 tienen alguno y 33 están limpias; de 31 grupos de pantallas, 21 y 10.

Doce son nuevos. Los otros ocho ya se conocían en parte y se volvieron a comprobar hoy: siguen abiertos.

Lo que una persona nota hoy:

- ✔ **El reporte de antigüedad de una fecha pasada estaba mal**, y encima pedía investigar un descuadre que no existe ([SD-07](01-hallazgos.md#sd-07), [corregido](04-registro-de-correcciones.md)).
- ✔ **Quien aprueba podía ver RD$12.00 en un gasto de 185,000** ([SD-06](01-hallazgos.md#sd-06), [corregido](04-registro-de-correcciones.md)).
- **Una factura de hace una semana sale con la dirección de hoy** ([SD-05](01-hallazgos.md#sd-05)).
- **Quitarle a un rol el permiso de reversar asientos no se lo quita** ([SD-03](01-hallazgos.md#sd-03)).
- **El pago a un proveedor no dice a qué cuenta va**, aunque la ficha asegura que ahí se le paga ([SD-02](01-hallazgos.md#sd-02)).

Y lo que no se nota y es igual de serio: cambiar un rol, una política de aprobación, la cuenta de un proveedor o el nombre de la empresa **no deja rastro** ([SD-04](01-hallazgos.md#sd-04)).

![Tras cinco cambios delicados, la pista de auditoría solo tiene el del cliente](capturas/sd-09-cambios-que-no-constan.png)

**La causa es una sola.** Se construyó el dato antes que la función que lo usa, y nada obligó a terminar. Guardar un campo pasa todas las pruebas; que el campo sirva para algo no lo comprobaba nadie. Por eso
cada hallazgo se cierra con una puerta que lo impide, no solo con el arreglo.

## Qué leer

| Documento | Qué es |
|---|---|
| [01 · Hallazgos](01-hallazgos.md) | Los veinte, con su evidencia, su captura, la solución de raíz y lo que impide que vuelvan |
| [02 · Matriz por módulo](02-matriz-por-modulo.md) | Carpeta por carpeta: cuánto se miró y qué salió, también donde está limpio |
| [04 · Registro de correcciones](04-registro-de-correcciones.md) | Lo ya corregido: qué se pensó, qué cambió, la prueba y el control |
| [03 · Método y límites](03-metodo-y-limites.md) | Con qué se miró, qué se descartó y por qué, y qué no cubre |
| [evidencias/](evidencias/) | Las listas completas que produjeron los detectores |
| [capturas/](capturas/) | En vivo, con datos `QA-`: catorce de los hallazgos y, con el prefijo `sdv-`, las de lo corregido |
| [herramientas/](herramientas/) | Los programas, para repetirlo |
| [Plataforma documental](../../plataforma/plataforma-documental/README.md) | La propuesta: su nota, qué se mantiene, qué cambia y cómo se construye |

## Lo que está bien

Son los modelos a copiar; no hace falta inventar nada:

- **Los procesos de aprobación** guardan versión, fecha y autor, y una solicitud termina con la versión con la que empezó.
- **Lo enviado a la autoridad fiscal** conserva el archivo exacto, su huella, cada intento y cada respuesta.
- **El bloqueo de un proveedor** es una sola función que aplican órdenes, facturas y pagos.
- **Los diarios contables** que se buscan por código tienen ese código protegido.
- **Los impuestos y los parámetros legales** tienen vigencia: el documento del pasado usa la tasa del pasado.
- **El antivirus** actúa antes de guardar y, si no contesta, no se guarda.

## Cómo se corrige

Nada nuevo en la cola: cada hallazgo entra en el bloque o la etapa donde ya se toca ese código, para no abrirlo dos veces.

| Cuándo | Qué | Por qué ahí |
|---|---|---|
| ✔ **Primero, sueltos** | SD-06 y SD-07 | Enseñan cifras equivocadas y son correcciones acotadas |
| Bloque 5 · Identidad y permisos | SD-03, SD-04, SD-18 | El mismo código de roles, permisos y membresías |
| Etapa 6 · Tercero y dinero | SD-08, SD-09, SD-10, SD-17 | Con FU-18, FU-19 y FU-43 |
| **Bloque 6 · Documentos** | SD-01, SD-05, SD-11, SD-12, SD-13 | Es la [plataforma documental](../../plataforma/plataforma-documental/README.md) |
| Bloques 8 y 9 | SD-02, SD-14, SD-16 | Funciones sin puerta |
| Etapa 10 | SD-19 | Con FU-53 |
| Sesión de Contabilidad | SD-20 y su parte de SD-03 | No se toca desde aquí |

El [encargo del 28-12-2026](../../plataforma/plataforma-documental/04-encargo-de-construccion.txt) confirma que se cierran los veinte, y lo que aparezca al corregirlos.

SD-15 no tiene un sitio propio: cada bloque le pone vigencia, publicación o rastro a la configuración que toque.
