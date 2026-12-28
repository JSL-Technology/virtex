# Plataforma documental — análisis inicial

**Fecha:** 2026-12-28 · **Estado:** registro del análisis, sin cambios en el código.

Analiza los dos documentos que presentó el responsable del producto y el problema del que parten:

- **Documento 1**, «Arquitectura de plantillas en un ERP: cómo deberías implementarla». Es el mismo que ya se comprobó
  [frase por frase](../../auditorias/2026-12-21-auditoria-responsabilidades-modulos/01-veracidad-del-documento.md) el 21-12-2026.
- **Documento 2**, «Propuesta de arquitectura empresarial para el sistema de plantillas de tu ERP». Es nuevo: está guardado en
  [00](00-propuesta-original.txt), corregido en [01](01-propuesta-corregida.md) y con cada cambio justificado en [02](02-cambios-y-justificacion.md).

Si en otros módulos pasa lo mismo se responde aparte, módulo por módulo, en la
[auditoría de conceptos sin dueño](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/README.md). Lo regulatorio va marcado **[PC]**: se verifica con contador o abogado local.

## La idea en una frase

Un archivo, un diseño y un documento emitido son tres cosas distintas, con reglas opuestas, y VIRTEX las guarda hoy como si fueran una.

| | Archivo | Diseño | Documento emitido |
|---|---|---|---|
| ¿Se puede cambiar? | Sí, por otro | Solo en borrador; publicado, nunca | Nunca |
| ¿Quién? | Quien puede subir | Pocas personas, con permiso propio | Nadie: se anula y se emite otro |
| Si está mal | Se vuelve a subir | Salen mal todos los documentos desde ese momento | Es una prueba, también cuando está mal |
| ¿Hasta cuándo? | Hasta que alguien lo borre | Mientras exista un documento hecho con él | Lo que diga la ley |

## 1. ¿El problema es real?

**Sí.** Se comprobó otra vez hoy, en el código y en la aplicación funcionando.

| Lo que dice el documento | ¿Es cierto? | Evidencia |
|---|---|---|
| Las plantillas viven en el repositorio de archivos | Sí | Una pestaña, una columna y una etiqueta de «Todos los documentos» ([SD-01](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-01)) |
| Eso las convierte en el diseño de las facturas | **No, y es peor** | Nadie las usa. Se sube una plantilla de factura, se ve guardada y la factura sale igual. El propio código lo reconoce (`documents/entities/document-node.entity.ts:82-92`) |
| Un documento emitido debe quedar como salió | Es la regla, y no se cumple | Se cambió la dirección de la empresa y una factura de hace ocho días salió con la nueva ([SD-05](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-05)) |
| Falta un sistema de generación común | Sí | Seis maneras de sacar un documento ([SD-13](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-13)), y casi ninguno se puede imprimir ([SD-11](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-11)) |
| La captura del error demuestra que falta un proceso de análisis de archivos (§8.2) | No | El proceso existe y actuó bien: sin veredicto, no guardó. Falta la constancia del veredicto ([SD-12](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-12)) |

![Una plantilla de factura subida al repositorio, con su etiqueta, que ningún documento usa](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/capturas/sd-01-plantilla-de-factura-que-nadie-usa.png)

![La misma factura emitida, antes y después de cambiar la dirección de la empresa](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/capturas/sd-04-la-misma-factura-con-dos-direcciones.png)

**El documento 1, hoy.** De sus 52 afirmaciones, las siete carencias siguen abiertas, y la única falsa (que las facturas usan esas plantillas) sigue siéndolo. Cinco que no se pudieron comprobar, las de Dynamics 365 (A-11, A-20, A-25,
R-1 y R-2), ya tienen respaldo en páginas de Microsoft a través del buscador: los diseños se editan en Office, se apoyan en una configuración con versiones y viven en un espacio propio, *Business document management*
([Microsoft](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management)). Falta descargar la página para citarla de primera mano.

## 2. Lo que VIRTEX ya tiene

La propuesta se escribió sin conocer el sistema. De lo que pide, esto es lo que hay:

| Pieza | Estado | Dónde |
|---|---|---|
| Almacenamiento de objetos con versiones, cifrado, réplica y sin acceso público | **Está** | `deploy/terraform/modules/bucket/main.tf`, `deploy/terraform/foundation/storage.tf` |
| Enlaces firmados de corta duración | **Está** | `storage/storage-links.ts` |
| Antivirus antes de guardar, que no confunde un fallo con «limpio» | **Está** | `common/uploads/scanning/` |
| Cola con reintentos y trabajadores aparte | **Está** (BullMQ) | `mail/mail.queue.ts`, entre otras |
| Motor de variables sin código | **Está** (Handlebars) | `invoices/services/invoice-renderer.service.ts`, `mail/mail-template.helpers.ts` |
| HTML a PDF | **A medias**: solo la factura, dentro de la API y sin aislar | `invoices/services/invoice-renderer.service.ts:561` |
| Excel | **A medias**: uno se arma en la pantalla | `features/invoices/detail/detail.page.ts:763-770` |
| Seguridad por fila | **Está**, y el CI la exige | `tools/verify/rls-isolation.ts` |
| Auditoría sellada y registro de lecturas sensibles | **Está**; faltan tablas ([SD-04](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-04)) | `audit/`, `contracts/audit/access-audit.contract.ts` |
| Motor de aprobaciones | **Está** | `workflow-engine/`, [ADR-0031](../../arquitectura/adr/0031-un-solo-motor-de-procesos.md) |
| Partes obligatorias de cada comprobante | **Están declaradas** por mercado | `markets/contracts/documents.ts` |
| Conservación fiscal de diez años **[PC]** | **Está** para las filas | [conservación fiscal](../../operacion/conservacion-fiscal.md) |
| Instantánea del emisor | **No está** | — |
| Registro único de archivos | **No está**: ocho sitios | — |
| Archivo final de lo emitido, con su huella | **No está** | — |
| Diseños con versiones, publicación y asignación | **No está** | — |
| Catálogo de variables | **No está** | — |
| Historial de entregas | **No está** | — |
| Bandeja de salida de eventos | **No está**: hoja de ruta 1.6 | [ADR-0009](../../arquitectura/adr/0009-integracion-interna-y-outbox.md) |
| OpenTelemetry | **No está**: hoja de ruta 1.7. Hay métricas de Prometheus | [ADR-0016](../../arquitectura/adr/0016-confiabilidad-y-observabilidad.md) |

La infraestructura está casi entera. Faltan los conceptos.

## 3. Qué hace la competencia

Dónde se diseña un documento y dónde se guarda un archivo, producto por producto, está en la
[auditoría visual](../../auditorias/2026-12-21-auditoria-responsabilidades-modulos/09-auditoria-visual.md#4-la-pregunta-de-las-plantillas). Se compararon Odoo, Business Central, ERPNext, NetSuite, Zoho Books, QuickBooks, Xero y SAP, y
**en ninguno de los que se pudo comprobar está el diseño de la factura dentro del almacén de archivos.** Esto agrega lo que la propuesta pide de más:

| Tema | Quién lo hace | Qué se toma |
|---|---|---|
| Diseños con versiones y ciclo de vida | Dynamics 365 Finance: configuraciones con versiones, editadas en Office ([Microsoft](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/general-electronic-reporting)) | Las versiones. No la dependencia de Office |
| Qué diseño, qué canal y a quién | SAP S/4HANA: tablas de decisión, gana la primera regla que coincide ([SAP Learning](https://learning.sap.com/courses/customizing-output-control-in-sap-s-4hana-sales/determining-output-parameters)) | La determinación automática, con una lista cerrada (cambio [C8](02-cambios-y-justificacion.md#c8)) |
| Diseño por empresa, con vista previa | Odoo: *Configure Document Layout*, por empresa, y un editor aparte en Studio ([Odoo 19](https://www.odoo.com/documentation/19.0/applications/studio/pdf_reports.html)) | Las dos capas: opciones para casi todos y editor para pocos |
| Diseños del fabricante que no se tocan y diseños del cliente | Business Central: los de la extensión no se modifican; los del usuario van aparte ([Microsoft](https://learn.microsoft.com/en-us/dynamics365/business-central/ui-manage-report-layouts)) | El estándar de VIRTEX no se edita: se copia |

## 4. Robustez, escalabilidad y buenas prácticas

- **Robusta: sí, con [A1](02-cambios-y-justificacion.md#a1) y [C8](02-cambios-y-justificacion.md#c8).** Lo emitido es un archivo con su huella, y lo que no puede pasar lo impide la base.
- **Escalable: sí.** Generar es un trabajo en cola, y los procesos que generan crecen solos sin tocar la API. El límite es la memoria: cada Chromium la consume por documento abierto, así que se limita cuántos a la vez, como ya hace la factura.
- **Segura: solo con C3, C4, A2 y [C12](02-cambios-y-justificacion.md#c12).** Tal como venía, una empresa habría podido ejecutar código en el servidor.
- **Mantenible: sí.** Un documento nuevo es una declaración, no otro generador.
- **Excesiva en un punto.** El editor visual cuesta más que todo lo demás junto, y es lo único que nadie ha demostrado que haga falta. Por eso queda para tu decisión.

## 5. Pros y contras

**A favor**

- Lo emitido no cambia nunca, y se puede probar con su huella. Es lo que pedirá un auditor.
- Todos los documentos se imprimen, se envían y dejan rastro, no solo la factura.
- La persona cambia su factura sin llamar a soporte y ve el resultado antes de publicarlo.
- Una sola puerta para generar: un arreglo de seguridad se hace una vez.
- API Platform y Business Network necesitan el mismo archivo y el mismo registro. Hacerlo ahora evita hacerlo tres veces.

**En contra**

- Toca todos los documentos del sistema. Se compensa haciéndolo por etapas, cada una útil por sí sola.
- Cada factura guarda un archivo más. Con diez años de conservación, el almacenamiento crece sin parar: es el precio de la prueba.
- Un proceso más que desplegar y vigilar.
- Dar libertad de diseño es dar soporte de diseño: habrá empresas que llamen porque «se ve mal» algo que hicieron ellas.
- Lo emitido antes de este cambio no se puede recuperar tal como salió, porque nadie lo guardó.

## 6. Problemas que podría crear y cómo se evitan

| Problema | Cómo se evita |
|---|---|
| El diseño de un cliente roba datos o ejecuta código | Motor sin código, contexto explícito, sin JavaScript, sin red y sin credenciales en el proceso |
| Un diseño publicado con un error arruina mil facturas | Pruebas obligatorias antes de publicar, vista previa con datos reales de la empresa y volver a la versión anterior en un paso |
| La factura queda sin su QR o su leyenda | Los bloques del mercado no se pueden quitar ([A2](02-cambios-y-justificacion.md#a2)) |
| La factura se emite y el PDF falla | Emitir no depende del PDF. El trabajo se reintenta, y si se agota avisa a alguien; con la instantánea sale igual una hora después |
| Se sube Chromium de versión y cambia el aspecto | Lo emitido ya es un archivo. Lo nuevo lo vigila la comparación visual |
| Se confunde el PDF con el comprobante electrónico | El comprobante es el XML firmado; el PDF es su representación impresa ([§11](01-propuesta-corregida.md#11-integridad-y-conservación-de-documentos-emitidos)). Cada uno se guarda con su huella |
| Datos personales guardados para siempre | Plazo por tipo de documento, y bloqueo irreversible solo en comprobantes emitidos ([A7](02-cambios-y-justificacion.md#a7)) |
| Durante el cambio conviven dos generadores | La factura pasa primero por el módulo nuevo y se compara, documento por documento, con el resultado del anterior |

## 7. La decisión que necesito de ti

> **Contestada el 28-12-2026:** la opción C, con los dos editores sobre el mismo modelo ([encargo](04-encargo-de-construccion.txt)). Lo que sigue es la pregunta como se hizo.

Es una sola, y no detiene nada: las etapas 1 a 5 se hacen igual.

**¿Cuánto podrá cambiar una empresa en sus documentos?**

| Opción | Qué ofrece | A favor | En contra |
|---|---|---|---|
| **A. Diseños con opciones** | Varios diseños de VIRTEX. La empresa elige logo, colores, columnas, textos, papel y orden de los bloques | Siempre sale bien, en todos los idiomas. Nadie rompe un comprobante | Quien quiera algo muy suyo no puede |
| **B. Opciones y un modo avanzado con HTML** | Lo anterior, y para quien sabe, el código del diseño con sus variables, sus pruebas y su aprobación | Cubre a quien ya tiene un diseño hecho | Más soporte |
| **C. Además, un editor visual de arrastrar** | Lo anterior y un editor | El más vistoso para vender | El más caro de construir y de mantener. Arrastrar sobre una hoja de papel es donde más diseños quedan mal |

**Recomiendo B**, y construirla de modo que C se pueda agregar sin rehacer nada, porque los tres guardan lo mismo: un diseño con versiones. C se decide después, con clientes que lo pidan. Si no dices nada, sigo con las etapas 1 a 5, y te lo vuelvo a preguntar antes de la 6.

Después habrá preguntas comerciales, que también son tuyas: si el modo avanzado va en todos los planes y si VIRTEX ofrece hacer el diseño como servicio. No hacen falta ahora.

## 8. Cómo va a funcionar

1. Alguien abre **Ajustes › Documentos y envío**, elige «Factura» y ve su factura con el diseño actual.
2. Cambia los colores y oculta una columna. A la derecha ve el resultado, con una factura suya. El QR tiene un candado.
3. Pulsa «Publicar». VIRTEX prueba el diseño con doce facturas de muestra (una muy larga, una sin dirección, una en dólares). Si una sale mal, dice cuál y no publica.
4. Un vendedor emite una factura. En ese instante se guardan los datos de las dos partes. El vendedor sigue trabajando.
5. Unos segundos después el archivo está hecho y guardado con su huella. El correo sale con ese mismo archivo, y la factura anota a quién y cuándo.
6. Tres años después la empresa se mudó y cambió de logo. Alguien abre la factura: es el mismo archivo, byte por byte.
7. Un auditor pregunta cómo se hizo. VIRTEX le enseña el diseño, su versión, quién la publicó y la huella.

## Fuentes

- Las búsquedas de hoy, con sus enlaces: [registro del 28-12-2026](../busquedas-web-plataforma-documental-2026-12-28.md).
- Las que falta descargar para citarlas de primera mano: [fuentes por descargar, sección 9](../fuentes-por-descargar.md#9-plataforma-documental).
- El código citado está en la rama de este documento; las rutas del servidor parten de `apps/backend/api/src/app/`, y las que empiezan por `features/`, de `apps/core/client-web/src/app/`.
