# 02. El módulo de documentos, las plantillas y la generación de documentos

| Campo | Valor |
|---|---|
| Alcance | `apps/backend/api/src/app/documents/`, `features/documents/` del cliente web, y todo lo que en VIRTEX hace de «plantilla» o «genera un documento»: `invoices/templates/`, `invoices/services/invoice-renderer.service.ts`, `mail/` y las rutas «enviar» de ventas y compras |
| Medido sobre | `39a4dace` (antes) y `ef455d34` (después de H-01 y H-02) |
| Método | Lectura del código, prueba en vivo con datos `QA-` (empresa «QA-DOCS33»), pruebas unitarias nuevas y fuentes primarias. Ver [07](07-metodo-y-verificacion.md). |

## 1. Qué es hoy el módulo

**Backend** (`documents/`, 793 líneas, módulo `configuracion` del verificador de fronteras):

- Un árbol de carpetas y archivos por empresa (`document_nodes`). Cada archivo apunta a su objeto
  en el almacenamiento (`document-node.entity.ts:81`).
- Una columna `template_type` con los valores `NONE`, `INVOICE`, `QUOTE`, `EMAIL`, `CONTRACT` y
  `OTHER` (`document-node.entity.ts:15-22`, `100-110`).
- Rutas de lectura con `documents:view` (listar, migas de pan, descargar) y de escritura con
  `documents:manage` (carpeta, subida, cambio de tipo, renombrar, mover y borrar)
  (`documents.controller.ts:50-151`).
- RLS `tenant_isolation` **activada y forzada**, comprobada con el rol de la aplicación
  ([captura 24](capturas/24-terminal-rls-document-nodes.png)).
- Subida por `UploadInspector` con el propósito `document`: 25 MB, documentos de negocio, tipo
  detectado por los bytes, sin macros, antivirus antes de guardar (`upload-policy.ts:174`).
  Objeto en `documents/<organización>/<clave aleatoria>` (`storage.service.ts:63-70`).

**Cliente** (`features/documents/repository/`): una página con dos vistas del mismo árbol:

- «Archivos», por carpeta;
- «Plantillas», todos los archivos con etiqueta, estén donde estén (`repository.page.ts:28-29, 86-92`).

Capturas [01](capturas/01-archivos-tres-nombres-y-columna-tipo.png),
[02](capturas/02-archivos-carpeta-plantillas-y-etiqueta-factura.png) y
[03](capturas/03-vista-plantillas.png).

En la matriz mecánica ([05](05-matriz-por-modulo.md)), `documents` sale **sin hallazgos**: es
pequeño, no escribe en tablas ajenas y nadie depende de él. Sus problemas son **de diseño**, y la
matriz no los ve. Por eso este documento existe.

## 2. ¿Mezcla responsabilidades? El diagnóstico preciso

El documento pegado dice que el repositorio «mezcla la gestión documental y la gestión de
plantillas». Lo que muestran el código y la aplicación es más concreto, y peor en un sentido
distinto. Son tres problemas.

### P1. Una promesa sin función

La etiqueta de plantilla **no la lee nadie**:

- Fuera de `documents/`, ningún archivo del backend usa `templateType`, `template_type` ni
  `DocumentTemplateType`; solo la migración que creó la columna. Ninguna carpeta importa
  `DocumentNode`.
- La factura se imprime con un `.hbs` fijo del código (`invoice-renderer.service.ts:469-481`) y
  los correos con los suyos (`mail/templates/`).
- El propio código lo admite: «there is nothing else it could honestly be until the product has a
  template *engine*, which it does not» (`document-node.entity.ts:100-102`).
- Pero la pantalla promete lo contrario. El comentario del cliente dice que una plantilla es «the
  letterhead invoices are printed on» (`repository.page.ts:46-51`), y nada imprime sobre ese
  membrete.

Quien sube «QA-33 membrete de factura.pdf» y lo marca como «Factura» espera que sus facturas
salgan con ese membrete; **no ocurre nada**. Captura
[11](capturas/11-codigo-plantilla-es-una-etiqueta.png).

### P2. Una carpeta que se busca por su nombre

Las subidas hechas desde la vista «Plantillas» se archivan en una carpeta de la raíz que se crea al
primer uso y **se busca por su nombre**, `'Plantillas'`:

- la constante está en `documents.service.ts:44`;
- se usa en `160` y en `283-293`.

El comentario lo reconoce: «Found by name: if someone renames it, the next template upload creates
a new one rather than guessing» (`documents.service.ts:280-281`).

Consecuencias:

- Renombrar la carpeta crea otra «Plantillas» en la siguiente subida.
- Una carpeta «Plantillas» creada a mano antes de la primera subida se adopta como la del
  sistema.
- El nombre se guarda en español, sea cual sea el idioma de la empresa.

Es configuración por convención de nombre. Captura
[12](capturas/12-codigo-carpeta-plantillas-por-nombre.png).

### P3. La responsabilidad «plantillas» no tiene dueño

Hay tres familias de «plantilla» en VIRTEX y ninguna sabe de las otras:

| Dónde | Qué es | Quién la usa |
|---|---|---|
| `documents` (`template_type`) | Una etiqueta sobre un archivo subido por la empresa | Nadie |
| `invoices/templates/invoice-document.hbs` | La representación impresa de la factura, fija en el código | `InvoiceRendererService` |
| `mail/templates/*.hbs` | Los correos, fijos en el código | `@nestjs-modules/mailer` |

La dispersión no es solo estética: **produjo un defecto real**. Las dos familias de Handlebars
compartían el entorno global, y la factura sustituía los helpers de los correos (H-01).

### Veredicto

El repositorio no «gestiona» plantillas. Carga con un concepto que no puede cumplir (P1, P2), y la
responsabilidad que ese concepto representa está repartida sin dueño (P3). La corrección no es
«separar un módulo que mezcla», sino **darle un dueño a las plantillas y retirar la promesa falsa**
del repositorio. El diseño está en [06](06-recomendaciones-y-hoja-de-ruta.md).

## 3. Hallazgos

### H-01. Imprimir una factura rompía los correos de cobro. ALTA, CORREGIDO en `9dec9683`

**Qué pasaba**

- **El aviso antes de imprimir.** Antes de imprimir ninguna factura, el aviso de cobro fallido decía:
  «El cobro de DOP 1,200.00 no se pudo completar. Actualiza tu método de pago en Configuración →
  Facturación.»
- **El aviso después de imprimir.** Tras imprimir **una** factura, el mismo aviso salía como «El
  cobro de {{amount}} no se pudo completar.»
- **Duración.** Seguía así hasta reiniciar el proceso del API, y lo recibía la persona que tenía
  que pagar.

**Evidencia**

- En vivo:
  - el flujo [`handlebars-vivo-flow-antes.txt`](evidencias/salidas/handlebars-vivo-flow-antes.txt),
    con API, Redis, PostgreSQL y el servidor de correo de desarrollo;
  - el correo capturado ([captura 10](capturas/10-correo-aviso-antes-y-despues.png)).
- Reproducción con las clases de producción:
  [`repro-handlebars.txt`](evidencias/salidas/repro-handlebars.txt).
- Código ([captura 14](capturas/14-codigo-helper-t-global-de-handlebars.png)):
  - el adaptador de `@nestjs-modules/mailer` 2.3.7 registra los helpers del correo en la instancia
    **global** de Handlebars (`node_modules/@nestjs-modules/mailer/dist/adapters/handlebars.adapter.js:22`,
    llamado desde `mail.module.ts:59`);
  - el renderizador registraba su propio `t` en esa misma instancia la primera vez que compilaba
    la factura.

**Causa raíz.** Estado global mutable compartido entre dos módulos. El `t` del correo reparte
`params=` y pasa el idioma del destinatario. El de la factura no, así que la plantilla del aviso
(`{{t bodyKey params=params}}`) devolvía el texto sin interpolar.

**Corrección**

- El renderizador compila en su propio entorno: `private readonly handlebars = handlebars.create()`
  (`invoice-renderer.service.ts:133-144`).
- Registra sus helpers allí (`469`, `476`) y compila con él (`481`).
- Captura [14b](capturas/14b-codigo-handlebars-propio-del-renderizador.png).

**Prueba que lo fija.** «leaves the global Handlebars helpers of the e-mail templates untouched
(H-01)» (`invoice-renderer.service.spec.ts:105-129`):

- con el código anterior **falla**, como muestra
  [`h01-antes.txt`](evidencias/salidas/h01-antes.txt), ejecutada sola con `-t`;
- con la corrección pasan las 22 del archivo
  ([`h01-despues.txt`](evidencias/salidas/h01-despues.txt));
- con las suites de `mail/`, 113 de 113 ([`chk-jest-api.txt`](evidencias/salidas/chk-jest-api.txt)).

El flujo en vivo corregido
([`handlebars-vivo-flow-corregido.txt`](evidencias/salidas/handlebars-vivo-flow-corregido.txt),
[captura 10b](capturas/10b-correo-aviso-tras-la-correccion.png)) muestra el importe antes y
después de imprimir.

**Lección de arquitectura.** Ningún módulo debe registrar estado en un objeto global de una
biblioteca que otro módulo también usa. El servicio común de generación de
[06](06-recomendaciones-y-hoja-de-ruta.md) lo impide por construcción: un entorno por familia de
plantillas.

### H-02. La pantalla ofrecía a un lector lo que la API le negaba. MEDIA, CORREGIDO en `ef455d34`

**Qué pasaba.** Un miembro con solo `documents:view` («QA LectorDocs») veía:

- «Subir archivo»;
- el tipo como selector editable;
- «Renombrar» y «Eliminar» en cada fila.

Al usarlos, la API respondía 403 «No tienes permisos para realizar esta acción». Solo «Nueva
carpeta» estaba protegida, con `appRequires="documents:manage"`.

**Evidencia**

- En vivo, antes de la corrección:
  - [captura 06](capturas/06-lector-ve-acciones-de-gestion.png) (lo que veía);
  - [07](capturas/07-lector-sube-y-recibe-403.png) (sube y recibe 403);
  - [08](capturas/08-lector-cambia-tipo-y-recibe-403.png) (cambia el tipo y recibe 403);
  - [`shots-flow.txt`](evidencias/salidas/shots-flow.txt).
- Código: [captura 13](capturas/13-codigo-acciones-sin-guardia-en-la-vista.png). El servidor sí
  exigía `documents:manage` (`documents.controller.ts:96, 139`).

**Causa raíz.** La comprobación de permisos se hacía en el servidor pero no en la vista. La
directiva `appRequires` existía, ya protegía «Nueva carpeta» y funciona en cualquier elemento
(`can-open.directive.ts:21`), pero no se aplicó al resto.

**Corrección**

- Se protegieron con `appRequires`:
  - «Subir archivo» y «Subir como» (`repository.page.html:24, 52`);
  - «Renombrar» y «Eliminar» (`169, 175`).
- El tipo se muestra como texto a quien no puede cambiarlo (`139-150`, `canManage` en
  `repository.page.ts:75`).
- La celda de acciones dejó de ser `display: flex`, que la sacaba de la rejilla de la tabla
  (`161`).

Capturas:

- [06b](capturas/06b-lector-tras-la-correccion.png): el lector ve solo «Descargar»;
- [06c](capturas/06c-gestor-conserva-las-acciones.png): el gestor conserva sus tres acciones;
- [13b](capturas/13b-codigo-acciones-con-guardia-tras-la-correccion.png): el código corregido.

Las mediciones con `isVisible()` están en
[`shots-h02-despues-flow.txt`](evidencias/salidas/shots-h02-despues-flow.txt).

**Prueba que lo fija.** Bloque «RepositoryPage — what a seat may change (H-02)»
(`repository.spec.ts:153-267`), con 4 pruebas:

- 3 fallaban antes de la corrección ([`h02-antes.txt`](evidencias/salidas/h02-antes.txt): 3
  fallidas, 8 superadas);
- la cuarta comprueba que el gestor conserva todo y pasaba ya antes;
- después pasan las 11 del archivo ([`h02-despues.txt`](evidencias/salidas/h02-despues.txt)).

### H-03. Reimprimir una factura emitida la dibuja con los datos del emisor de hoy. ALTA [PC], ABIERTO

**Qué pasa**

1. Se emite la B0200000001 con la dirección «Calle QA 3» y se imprime.
2. La empresa cambia su dirección en el perfil a «Av. QA-33 Nueva Dirección 99».
3. Se reimprime **la misma factura emitida**, y sale con la dirección nueva.

Captura [09](capturas/09-factura-reimpresa-antes-y-despues.png); flujo en
[`flow.txt`](evidencias/salidas/flow.txt).

**Evidencia en el código** ([captura 15](capturas/15-codigo-reimpresion-con-datos-de-hoy.png))

- Las tres rutas que producen el documento, `pdf`, `send` y `print`
  (`invoices.controller.ts:293-423`), llaman a `renderContext`.
- `renderContext` lee la fila **viva** de `organizations` (`invoices.service.ts:2561-2563`) y el
  formato regional actual (`2571`).
- El *trigger* de inmutabilidad congela importes, impuestos, moneda, fecha y números
  (`1790131200000-IssuedInvoiceSnapshotImmutable.ts:88-117`). Los datos del emisor no son
  columnas de la factura, así que no hay nada que congelar.
- El documento generado no se guarda: se vuelve a dibujar en cada petición.

**Por qué importa**

- **En una factura con NCF en papel (serie B, la de la prueba)** la representación impresa *es*
  el documento fiscal: reimprimirla con otra dirección cambia un documento ya emitido.
- **En un e-CF** el XML firmado y sellado guarda la dirección y la razón social del emisor de la
  fecha de emisión (`ecf-xml-builder.service.ts:699-703`, `payload` sellado en
  `fiscal-submission.entity.ts:190-207`). La representación impresa reimpresa diría otra cosa que
  el XML que la DGII aceptó.
- Es lo que el propio documento pegado advierte en §4: «una modificación del diseño no debería
  cambiar retroactivamente un documento que ya fue emitido». Aquí no cambia el diseño, cambian
  los datos, pero el efecto es el mismo.

**[PC]** Si la normativa obliga a que la representación impresa reproduzca exactamente los datos
del emisor a la fecha de emisión debe confirmarlo un contador o abogado local. El diseño
recomendado ([06](06-recomendaciones-y-hoja-de-ruta.md)) los congela de todas formas, porque es lo
coherente con el XML firmado.

### H-04. El renderizador de PDF no está preparado para HTML que no sea nuestro. MEDIA, PREVENTIVO

**Qué pasa.** Chromium se lanza así (`invoice-renderer.service.ts:554-560`, `222-239`):

- con `--no-sandbox` y `--disable-setuid-sandbox`;
- un solo navegador compartido y una página nueva por documento en el mismo contexto;
- con JavaScript activo;
- sin interceptar peticiones;
- con `page.setContent(html, { waitUntil: 'load' })`, que carga todo lo que la página pida;
- sin límites de tiempo propios.

Sí hay un límite de 4 conversiones simultáneas por proceso (`150`, `576-587`). Captura
[27](capturas/27-codigo-renderizador-sin-endurecer.png).

**Por qué hoy es aceptable**

- La plantilla es un archivo del repositorio.
- Todo dato se escapa: no hay ninguna `{{{` en `invoice-document.hbs`.
- El logotipo y el QR van incrustados como `data:` (`484-504`; plantilla, líneas 79 y 177).

La página no pide nada a la red.

**Por qué es un hallazgo.** El documento pegado propone que las empresas suban plantillas HTML
(§4, §5, §11). Con este renderizador, una plantilla con
`<img src="http://169.254.169.254/…">` o un `<iframe src="file:///…">` haría que el servidor pidiera
recursos internos o leyera archivos locales y los dibujara en el PDF.

OWASP (`evidencias/fuentes/owasp/Server_Side_Document_and_Media_Rendering_Cheat_Sheet.md`) pide:

- sin red o con lista blanca impuesta por la red (línea 20);
- bloquear `file:` (21);
- un entorno desechable por conversión (22);
- tiempos y recursos limitados (23);
- para Chromium, JavaScript apagado, interceptación de peticiones, *sandbox* activo y un contexto
  nuevo por conversión (36).

**Condición.** Este endurecimiento es **requisito previo** a cualquier plantilla editable.

### H-05. Ocho sitios guardan qué archivo es de quién. MEDIA, ABIERTO

**Qué pasa.** La entrada está centralizada: toda subida pasa por `UploadInspector`, con una
política por propósito (`upload-policy.ts:128-184`). La salida no: cada módulo guarda su referencia
al objeto con su propia columna, tipo y reglas.

| Tabla.columna | Archivo:línea | Tipo | SHA-256 |
|---|---|---|---|
| `document_nodes.storage_key` | `documents/entities/document-node.entity.ts:81` | text, nula en carpetas | no |
| `journal_entry_attachments.storage_key` | `journal-entries/entities/journal-entry-attachment.entity.ts:34` | varchar sin longitud | no |
| `proposed_adjustment_evidence.storage_key` | `audit/entities/proposed-adjustment-evidence.entity.ts:37` | varchar sin longitud | no |
| `vendor_bill_attachments.storage_key` | `accounts-payable/entities/vendor-bill-attachment.entity.ts:38` | varchar(500) | **sí** (línea 42) |
| `product_images.storage_key` | `inventory/entities/product-image.entity.ts:37` | varchar(512) | **sí** (línea 53) |
| `organizations.logo_storage_key` | `organizations/entities/organization.entity.ts:130` | varchar(512) | no |
| `users.avatar_storage_key` | `users/entities/user.entity/user.entity.ts:67` | varchar(512) | no |
| `inbound_messages.attachments` | `inbound-mail/entities/inbound-message.entity.ts:9-15, 74` | dentro de un `jsonb` | no |

Ninguna entidad guarda el veredicto del antivirus, la fecha del análisis ni la versión de las
firmas: la única mención a «scan» en una entidad es «a scanned bill», en un comentario.

Captura [28](capturas/28-codigo-metadatos-de-archivos-dispersos.png).

**Impacto**

- Cuando ClamAV publica firmas nuevas, no hay dónde buscar qué archivos de una empresa conviene
  volver a analizar.
- No se puede poner en cuarentena un archivo sin conocer el módulo que lo guarda.
- No hay una vista de «todos los archivos de esta empresa» para auditoría, cuota o exportación.
- Cada módulo reinventa sus reglas de borrado.

### H-06. «Enviar» que no envía, y un solo documento imprimible. MEDIA, ABIERTO

**Qué pasa.** Las rutas `POST :id/send` de cotizaciones (`sales/controllers/quotes.controller.ts:68-73`),
órdenes de compra (`procurement/purchase-orders.controller.ts:133-139`) y solicitudes de
cotización (`procurement/rfqs.service.ts:147-156`) **solo cambian el estado** y la fecha. No generan
un documento ni lo mandan a nadie. La documentación de la ruta de compras lo dice: «Marca la orden
como enviada al proveedor.»

La factura es el único documento con `pdf`, `print` y `send` (`invoices.controller.ts:293-423`).
Captura [29](capturas/29-codigo-enviar-solo-cambia-estado.png).

**Por qué es de responsabilidades.** Hoy la generación no está dispersa porque solo existe para la
factura. Pero cada módulo que la necesite (cotización, orden de compra, recibo, estado de cuenta)
tendrá que montar su propio Chromium, su propio Handlebars y sus propios helpers, que es
exactamente el patrón que produjo H-01. El servicio común de generación de
[06](06-recomendaciones-y-hoja-de-ruta.md) debe existir **antes** que el segundo documento.

**Nota de producto.** Un botón «Enviar» que no envía induce a error a quien lo pulsa. En vivo se comprobó que
las cotizaciones y las órdenes de compra ya dicen la verdad: «Marcar como enviada». Falta la solicitud de
cotización, que dice «Enviar a los proveedores»
([captura](capturas/v29d-solicitud-enviada-que-no-se-envia.png),
[V-29](09-auditoria-visual.md#v-29-funciones-sin-puerta-y-puertas-sin-función)).

## 4. Evaluación del ámbito «documentos y plantillas»

| Criterio | Dictamen | Base |
|---|---|---|
| Una sola responsabilidad | **Parcial.** El repositorio carga con una promesa que no cumple (P1, P2), y las plantillas no tienen dueño (P3). | §2 |
| Acoplamiento | **Bajo en `documents`**, que es una hoja: depende de 7 carpetas y nadie depende de él. **Alto en `invoices`**, el único generador: 22 dependencias, ciclo con `einvoicing`, `customers`, `compliance` y `localization`. | [05](05-matriz-por-modulo.md) |
| Robustez | **Alta en la entrada:** análisis antes de guardar, tipo por los bytes, RLS forzada, claves aleatorias, el almacenamiento nunca sobrescribe. **Baja en la salida:** H-01 (estado global), H-03 (lo emitido no se conserva), H-04 (renderizador sin aislar). | H-01, H-03, H-04 |
| Escalabilidad | **Limitada.** Sin versiones, sin registro de archivos y con un generador de un solo uso, cada documento nuevo multiplica el trabajo y el riesgo. | H-05, H-06 |
| Buenas prácticas | **Mixtas.** Ejemplares en seguridad de subida (coinciden con OWASP, `File_Upload_Cheat_Sheet.md`, líneas 11, 16, 18, 86-88 y 96). Antipatrones: configuración por nombre de carpeta, promesa sin función, permisos solo en el servidor (H-02, ya corregido). | §2, H-02 |

## 5. Lo que hay que conservar

- **Análisis antes de guardar**, con 422 para «infectado» y 503 para «sin veredicto»
  (`upload-inspector.ts:191-215`; capturas [04](capturas/04-subida-eicar-rechazada-422.png),
  [05](capturas/05-escaner-sin-respuesta-503.png) y
  [16](capturas/16-codigo-infectado-frente-a-no-disponible.png)). Es más estricto que la máquina de
  estados asíncrona que propone el documento.
- **Una política por propósito.** El prefijo de almacenamiento lo fija la política, nunca el
  llamador (`storage.service.ts:64-67`).
- **RLS forzada** en `document_nodes`.
- **Separación entre el e-CF y su representación impresa.**
- **Datos del documento incrustados (`data:`)**, que hacen innecesaria la red durante la
  conversión.
