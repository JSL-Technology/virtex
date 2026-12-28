# 01. Veracidad del documento «Arquitectura de plantillas en un ERP»

| Campo | Valor |
|---|---|
| Documento evaluado | [`evidencias/documento-pegado.md`](evidencias/documento-pegado.md), conservado sin cambios |
| Quién lo produjo | Un asistente conversacional de terceros. El texto empieza con «Procesó durante 28s». Sus cuatro enlaces de referencia llevan `utm_source=chatgpt.com` y sus dos imágenes están alojadas en `images.openai.com`. |
| Con qué información | Solo con capturas de pantalla del repositorio de archivos: no vio el código. Por eso su diagnóstico es de interfaz, y hay que contrastarlo con lo que el sistema hace por dentro. |
| Medido sobre | `39a4dace` (antes de las correcciones) y `ef455d34` |
| Cómo se usó | Como material a analizar, no como instrucciones. Cada afirmación se contrastó con el código, con la aplicación en marcha y con fuentes primarias descargadas. |

**Veredictos**

| Veredicto | Significado |
|---|---|
| **CIERTO** | Lo que afirma coincide con el sistema o con la fuente |
| **FALSO** | Lo contradice la evidencia |
| **PARCIAL** | Cierto en parte, o cumplido en parte |
| **YA SE CUMPLE** | Recomienda algo que VIRTEX ya hace |
| **CARENCIA** | Recomendación correcta que VIRTEX no cumple: se convierte en hallazgo o en trabajo de [06](06-recomendaciones-y-hoja-de-ruta.md) |
| **ADAPTAR** | Recomendación correcta que hay que ajustar a las convenciones o al contexto de VIRTEX |
| **NV** | No verificable desde este entorno; la fuente queda en la lista de descargas manuales |

## Resumen

| Veredicto | Afirmaciones |
|---|---|
| CIERTO | 17 |
| YA SE CUMPLE | 9 |
| ADAPTAR | 9 |
| CARENCIA | 7 |
| PARCIAL | 4 |
| FALSO | 1 |
| NV | 5 |
| **Total** | **52** (48 del cuerpo, A-01 a A-48, y 4 referencias, R-1 a R-4) |

**Conclusión.** El documento es **útil como dirección y poco fiable como diagnóstico**:

- **Lo que describe de la pantalla es exacto.**
- **Su tesis central se queda corta.** La mezcla no está en el repositorio, que solo pone una
  etiqueta. Está en que la responsabilidad «plantillas» no tiene dueño: la etiqueta vive en
  `documents`, la factura usa un `.hbs` fijo en `invoices/templates` y los correos los suyos en
  `mail/templates`.
- **Su única afirmación falsa es la que justifica la urgencia:** que el ERP usa esas plantillas.
- **Los controles de subida que pide ya estaban implementados** (A-31, A-33, A-34), alguno de
  forma más estricta que la propuesta. Faltan el aislamiento del renderizador (A-35, H-04) y el
  desarme y reconstrucción de PDF (A-37).
- **Acierta en lo que de verdad falta:**
  - conservar lo emitido (H-03);
  - versionar;
  - un catálogo de variables;
  - un registro único de archivos (H-05);
  - un servicio común de generación (H-06);
  - sobre todo, no dejar que un usuario suba HTML a un renderizador sin aislar (H-04).

## Introducción y §1. Diagnóstico

| ID | Afirmación del documento | Veredicto | Evidencia |
|---|---|---|---|
| A-01 | «Estás mezclando dos responsabilidades: la gestión documental y la gestión de plantillas del sistema.» | **PARCIAL** | El repositorio no gestiona plantillas: les pone una etiqueta (`document-node.entity.ts:100-102`) y archiva sus subidas en una carpeta que busca por nombre (`documents.service.ts:44, 160, 283-293`). La responsabilidad «plantillas» está **dispersa** entre `documents`, `invoices/templates/invoice-document.hbs` y `mail/templates/`, y ninguna parte consume a las otras. Capturas [11](capturas/11-codigo-plantilla-es-una-etiqueta.png) y [12](capturas/12-codigo-carpeta-plantillas-por-nombre.png). Detalle en [02, P1-P3](02-modulo-documentos-y-plantillas.md). |
| A-02 | «Una infraestructura común de archivos, pero dos módulos funcionales.» | **CIERTO** | Coincide con la arquitectura de VIRTEX. La infraestructura común existe: `StorageModule` es `@Global` y todas las subidas pasan por `UploadInspector`. Falta el registro común de archivos (H-05). |
| A-03 | Hay un módulo «Repositorio de archivos» con PDF y otros archivos. | **CIERTO** | Captura [01](capturas/01-archivos-tres-nombres-y-columna-tipo.png). |
| A-04 | Cada archivo tiene una columna «Tipo» con un selector que permite elegir «No es plantilla». | **CIERTO** | Captura [01](capturas/01-archivos-tres-nombres-y-columna-tipo.png); `repository.page.html:139-150`. |
| A-05 | Desde ese mismo repositorio se suben archivos. | **CIERTO** | Capturas [01](capturas/01-archivos-tres-nombres-y-columna-tipo.png) y [03](capturas/03-vista-plantillas.png). Desde la vista «Plantillas», la subida se etiqueta y se archiva en la carpeta «Plantillas» (`repository.page.ts:215-218`). |
| A-06 | Al subir `QA-STO-C notas.txt` aparece un error de software malicioso. | **CIERTO, con contexto** | Era la prueba EICAR deliberada del bloque STO-C (análisis antes de guardar), y el sistema hizo lo correcto: rechazar con 422. Captura [04](capturas/04-subida-eicar-rechazada-422.png). |
| A-07 | «El repositorio termina administrando también la clasificación y el comportamiento de documentos que utiliza **internamente el ERP**.» | **FALSO** | Ningún módulo lee la etiqueta. `git grep` de `templateType`, `template_type` y `DocumentTemplateType` fuera de `documents/` solo devuelve la migración que creó la columna. Nadie fuera de `documents/` importa `DocumentNode`. La factura se imprime con su `.hbs` fijo (`invoice-renderer.service.ts:469-481`). El propio cliente promete lo contrario: «the letterhead invoices are printed on» (`repository.page.ts:46-51`). Es una **promesa sin función**. Captura [11](capturas/11-codigo-plantilla-es-una-etiqueta.png). |
| A-08 | La clasificación como plantilla no debería ser una propiedad que el usuario cambia a mano desde la tabla de archivos. | **CIERTO** | Además, hasta `ef455d34` ese selector se ofrecía también a quien no podía usarlo (H-02). Capturas [06](capturas/06-lector-ve-acciones-de-gestion.png) y [08](capturas/08-lector-cambia-tipo-y-recibe-403.png). |
| A-09 | «Una plantilla no es simplemente un archivo con una etiqueta. Es un recurso funcional […] con finalidad, estructura, configuración, versión y reglas.» | **CIERTO** | El código lo admite: «there is nothing else it could honestly be until the product has a template *engine*, which it does not» (`document-node.entity.ts:100-102`). |

## §2. Organización del ERP

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-10 | Separar tres conceptos: gestión documental (archivos que existen), gestión de plantillas (formatos) y generación de documentos (ejecuta formatos con datos). | **CARENCIA** | En VIRTEX solo existe el primero como módulo. Las plantillas son archivos fijos en el código. La generación solo existe para la factura (`invoice-renderer.service.ts`): «Enviar» en cotizaciones, órdenes de compra y solicitudes de cotización solo cambia el estado (H-06, captura [29](capturas/29-codigo-enviar-solo-cambia-estado.png)). |
| A-11 | Dynamics 365 tiene un espacio de *Business document management* separado de su gestión documental para adjuntos. | **NV** | `learn.microsoft.com` no está entre los hosts permitidos de este entorno. URL en [`docs/plataforma/fuentes-por-descargar.md`](../../plataforma/fuentes-por-descargar.md). No cambia ninguna conclusión: la separación se justifica por sí misma (A-10). |

## §3. Dónde guardar las plantillas

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-12 | Separar módulos no significa duplicar el almacenamiento: un servicio centralizado de archivos. | **YA SE CUMPLE** | Un solo `StorageService` (`storage.service.ts:63-70`) para documentos, adjuntos de asientos, evidencias de auditoría, facturas de proveedor, imágenes, logotipos, avatares y correo entrante. |
| A-13 | Estructura lógica `storage/tenants/{tenant_id}/documents\|templates\|generated/…`. | **ADAPTAR** | VIRTEX ya separa por propósito y por dueño: `<prefijo>/<organización>/<marca de tiempo>-<128 bits aleatorios><ext>` (`storage.service.ts:64-67`, `object-keys.ts:46-48`). El prefijo lo fija la política, no el llamador (`upload-policy.ts:174-176`). Basta añadir los propósitos `documentTemplate` y `generatedDocument` (ver [06](06-recomendaciones-y-hoja-de-ruta.md)). |
| A-14 | La base de datos es la fuente de verdad de los metadatos; el almacenamiento guarda los binarios. | **YA SE CUMPLE** | `document_nodes.storage_key` (`document-node.entity.ts:81`); el objeto vive en el almacenamiento. |
| A-15 | No guardar PDF ni DOCX como BLOB en las tablas de negocio. | **YA SE CUMPLE** | Ninguna entidad ni migración declara `bytea` ni `blob` (búsqueda en `apps/backend/api/src/app`). |

## §4. Formato de las plantillas y PDF

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-16 | HTML + CSS que se convierte a PDF para facturas, cotizaciones y recibos. | **PARCIAL** | Es lo que hace la factura: Handlebars → HTML → Chromium sin interfaz (`invoice-renderer.service.ts:225-230`). Cotizaciones y recibos no se imprimen (H-06). |
| A-17 | DOCX para cartas y contratos; XLSX para reportes tabulares. | **ADAPTAR** | Razonable, pero no es prioridad: no hay hoy un caso de uso que lo exija. Si llega, DOCX necesita su propio motor y su propio análisis de macros, que la política ya rechaza (`upload-inspector.ts:261`). |
| A-18 | El PDF no es formato maestro, sino resultado final. | **CIERTO** | Coincide con el diseño actual. |
| A-19 | «Odoo utiliza QWeb para construir reportes HTML que posteriormente se convierten a PDF.» | **CIERTO, con fuente obsoleta** | Cita Odoo 13.0. La documentación 18.0, descargada, lo confirma: «Reports are written in HTML/QWeb […] The PDF rendering itself is performed by wkhtmltopdf» (`evidencias/fuentes/odoo-18/reports.18.0.rst`, líneas 12-14). OWASP advierte que wkhtmltopdf está archivado y no debe usarse con HTML no confiable (`Server_Side_Document_and_Media_Rendering_Cheat_Sheet.md`, línea 32). Odoo sirve de referencia funcional, **no** como modelo de motor. |
| A-20 | Dynamics permite plantillas Word y Excel con campos vinculados. | **NV** | Ver A-11. |
| A-21 | «El PDF generado debe conservarse como un documento histórico, no regenerarse cada vez utilizando la plantilla más reciente.» | **CARENCIA** | VIRTEX no lo cumple, y por una causa que el documento no menciona: la plantilla es fija, pero los **datos del emisor** se leen en vivo en cada impresión (`invoices.service.ts:2561-2563`). La B0200000001, emitida con «Calle QA 3», se reimprime con la dirección nueva. **H-03**, capturas [09](capturas/09-factura-reimpresa-antes-y-despues.png) y [15](capturas/15-codigo-reimpresion-con-datos-de-hoy.png). [PC] |

## §5 y §6. Módulo de plantillas y versionado

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-22 | Un módulo independiente «Configuración → Plantillas de documentos». | **ADAPTAR** | En VIRTEX, la configuración se abre como sección del registro de ajustes (`settings-registry.ts`, fragmento `#settings/<id>`). La sección `document-templates` encaja ahí, con su propio permiso ([06](06-recomendaciones-y-hoja-de-ruta.md)). |
| A-23 | Versionado inmutable: una modificación produce una versión nueva y nunca se sobrescribe una publicada. | **CARENCIA** | No hay versiones en `documents/`: ninguna entidad, columna ni servicio las menciona. El almacenamiento ya nunca sobrescribe un objeto (`storage.service.ts:72`), lo que facilita implementarlo. |
| A-24 | Cada versión conserva archivo, número, autor, fechas, estado, hash y configuración. | **CARENCIA** | Ver A-23. El hash SHA-256 solo se guarda hoy para facturas de proveedor e imágenes de producto (H-05). |
| A-25 | Dynamics publica las plantillas modificadas como versiones nuevas que solo afectan a documentos futuros. | **NV** | Ver A-11. |

## §7. Modelo de base de datos

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-26 | No mezclar `files` con `document_templates`. | **CIERTO** | Es la separación entre A-10 y A-23. |
| A-27 | Entidades `files`, `document_templates`, `document_template_versions`, `document_template_assignments` y `generated_documents`. | **ADAPTAR** | En VIRTEX: `organization_id` en lugar de `tenant_id` y `company_id`, con RLS `tenant_isolation`; `branch_id` hacia `branches`. El estado del análisis pasa a ser veredicto, fecha y versión de firmas, porque el análisis es previo a guardar (A-33). Diseño completo en [06](06-recomendaciones-y-hoja-de-ruta.md). |

## §8. Ciclo de vida y permisos

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-28 | Estados Borrador → Validación → Pruebas → Publicada → Archivada. | **ADAPTAR** | Validación y prueba son **condiciones para publicar**, no lugares donde una plantilla se queda. Con tres estados (Borrador → Publicada → Archivada) y dos comprobaciones obligatorias antes de publicar se evitan estados huérfanos y transiciones sin dueño. |
| A-29 | Permisos `templates.view`, `.create`, `.edit`, `.publish`, `.archive` y `.manage`. | **ADAPTAR** | La convención de VIRTEX es `dominio:acción`, con el par ver y gestionar (`documents:view`, `documents:manage`). Bastan `document_templates:view`, `document_templates:manage` y `document_templates:publish`; la separación que importa es publicar. |
| A-30 | No todos los que pueden generar facturas deberían poder modificar la plantilla de facturación. | **CIERTO** | Hoy no aplica porque la plantilla no es editable. Será obligatorio en cuanto lo sea. |

## §9. Seguridad de las subidas

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-31 | Detección positiva y servicio no disponible son situaciones distintas que no deben tratarse igual. | **YA SE CUMPLE** | Infectado o imposible de analizar responde **422**. Sin veredicto responde **503** con `MALWARE_SCAN_UNAVAILABLE`, y el cliente invita a reintentar (`upload-inspector.ts:191-215`). Comprobado en vivo con ClamAV: capturas [04](capturas/04-subida-eicar-rechazada-422.png), [05](capturas/05-escaner-sin-respuesta-503.png) y [16](capturas/16-codigo-infectado-frente-a-no-disponible.png). |
| A-32 | Estados Pending, Scanning, Clean, Infected, Scan_failed y Quarantined. | **ADAPTAR** | Son los estados de un análisis **asíncrono**. VIRTEX analiza **antes** de guardar: un archivo sin veredicto limpio nunca llega al almacenamiento, lo que es más estricto. Falta **registrar** el veredicto, la fecha y la versión de las firmas para volver a analizar cuando las firmas cambien, y poder poner en cuarentena (H-05). |
| A-33 | El archivo no debe estar disponible mientras no esté validado. | **YA SE CUMPLE** | Ver A-32: no existe hasta que está limpio. |
| A-34 | Validar extensiones, MIME y firma real; limitar tamaño; nombres internos aleatorios; fuera del directorio público; antivirus. | **YA SE CUMPLE** | Hay una política por propósito con tamaño máximo y tipos admitidos, detectados por los bytes y no por la extensión (`upload-policy.ts:128-184`, `content-detection.ts`). La clave es aleatoria de 128 bits (`object-keys.ts:46-48`). La descarga solo se sirve por `GET /documents/:id/download` con `documents:view` (`documents.controller.ts:64-80`). Antivirus: ClamAV (A-31). Coincide con OWASP, `File_Upload_Cheat_Sheet.md`, líneas 11, 16, 18, 86-88 y 96. |
| A-35 | Aplicar aislamiento al procesar archivos. | **PARCIAL** | Las imágenes se decodifican y se vuelven a codificar en el proceso del API. El renderizador de PDF arranca Chromium con `--no-sandbox` (H-04, captura [27](capturas/27-codigo-renderizador-sin-endurecer.png)). |
| A-36 | Restringir quién puede subir y publicar plantillas. | **PARCIAL** | La API siempre lo exigió (`documents.controller.ts:96, 139`). La interfaz no, hasta H-02 (corregido en `ef455d34`). |
| A-37 | OWASP recomienda defensa en profundidad: tipo real, almacenamiento separado, antivirus y CDR. | **CIERTO** | `File_Upload_Cheat_Sheet.md`, líneas 11, 16, 18 y 19. El CDR (desarmar y reconstruir) **no** está implementado. OWASP lo pide para PDF porque la extensión y la firma no detectan contenido activo (línea 115). Queda como mejora en [06](06-recomendaciones-y-hoja-de-ruta.md). |
| A-38 | No permitir que el usuario suba HTML, JavaScript o plantillas ejecutables que el servidor ejecute sin restricciones; el motor solo debe ver variables permitidas. | **CIERTO, y es la advertencia más importante** | Hoy no hay riesgo porque la plantilla es fija y no hay salida sin escapar (`{{{`) en `invoice-document.hbs`. Pero si se construye lo que el documento propone sin endurecer antes el renderizador (sin aislamiento, sin JavaScript, sin red, sin `file:`), una plantilla subida permitiría SSRF y leer archivos del servidor. OWASP, `Server_Side_Document_and_Media_Rendering_Cheat_Sheet.md`, líneas 11, 20-22 y 36. **H-04.** |

## §10. Interfaz

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-39 | Menú lateral con «Todos los documentos», «Plantillas de documentos», «Documentos generados» y «Configuración documental»; pestañas por módulo y archivadas. | **ADAPTAR** | VIRTEX abre las vistas en pestañas de dockview y la configuración en el registro de ajustes. Ver [06](06-recomendaciones-y-hoja-de-ruta.md). |
| A-40 | «Así quedaría tu repositorio actual: Selector "No es plantilla" […]». | **CIERTO, con una incoherencia del propio documento** | El texto pegado conserva el selector en la lista, pero §13 pide eliminarlo. Probablemente era un elemento tachado que perdió el formato al copiarse. Se toma §13 como la intención. |

## §11. Motor de variables

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-41 | Catálogo de variables por tipo de documento; nada de variables arbitrarias. | **CARENCIA** | La factura recibe un contexto implícito sin tipo publicado para quien diseñe una plantilla: `invoice`, `organization`, `submission`, `regionalFormat` y `modifies` (`invoices.service.ts:2573`). Con plantillas editables, ese contexto debe ser una **lista blanca tipada** por tipo de documento. |
| A-42 | Condicionales, iteraciones, formato de fechas y monedas, traducciones. | **YA SE CUMPLE** | La plantilla de factura usa `{{#if}}` y `{{#each}}`, el helper `t` con el idioma del documento y el formato regional del emisor (`invoice-renderer.service.ts:469-479`, `invoices.service.ts:2571`). |
| A-43 | Las reglas fiscales y los cálculos permanecen en el módulo de negocio; la plantilla solo presenta. | **YA SE CUMPLE** | Los importes los calcula el servicio y el *trigger* los congela al emitir (`1790131200000-IssuedInvoiceSnapshotImmutable.ts:88-117`). |
| A-44 | En RD, separar el formato visual de la factura de la generación del e-CF. | **YA SE CUMPLE** | El e-CF se construye y firma en `einvoicing/` (`ecf-xml-builder.service.ts`). El renderizador solo dibuja. |

## §12 y §13. Arquitectura final y orden de implementación

| ID | Afirmación | Veredicto | Evidencia |
|---|---|---|---|
| A-45 | Un *Document Generation Service* centralizado, con motor de plantillas, configuración, validación y versionado. | **CARENCIA** | Hoy solo existe para la factura (H-06). En VIRTEX sería un **módulo del monolito**, no un servicio aparte (ADR-0003 y la restricción de no hacer microservicios). Ver [06](06-recomendaciones-y-hoja-de-ruta.md). |
| A-46 | Fases: separar → modelo y versiones → motor HTML→PDF → variables → asignaciones → vista previa → publicación y permisos → DOCX y XLSX. | **ADAPTAR** | El motor HTML→PDF ya existe. El orden correcto para VIRTEX empieza por **conservar lo emitido (H-03)** y **endurecer el renderizador (H-04)**, antes de dejar editar nada. Ver [06](06-recomendaciones-y-hoja-de-ruta.md). |
| A-47 | «Elimina el selector "¿Es plantilla?" y desarrolla un módulo independiente […] que utilice la misma infraestructura de almacenamiento.» | **CARENCIA** | Correcto, con una condición: migrar las etiquetas existentes. O se convierten en borradores de plantilla, o se retiran avisando a quien las puso. |
| A-48 | «No construyas un segundo repositorio. Construye un segundo dominio funcional.» | **CIERTO** | Es exactamente el diseño de [06](06-recomendaciones-y-hoja-de-ruta.md). |

## Referencias del documento

| ID | Referencia | Veredicto | Comprobación |
|---|---|---|---|
| R-1 | Microsoft Dynamics 365, *Business Document Management* | **NV** | Host no permitido. URL en [`docs/plataforma/fuentes-por-descargar.md`](../../plataforma/fuentes-por-descargar.md) (M1). |
| R-2 | Microsoft Dynamics 365, *Document Management* | **NV** | Ídem (M2). |
| R-3 | OWASP, *File Upload Cheat Sheet* | **CIERTO** | Descargada de su fuente en GitHub: `evidencias/fuentes/owasp/File_Upload_Cheat_Sheet.md`, con su SHA-256 en `evidencias/fuentes/SHA256SUMS`. Todo lo que el documento le atribuye está en el texto. |
| R-4 | Odoo, *QWeb Reports* (13.0) | **CIERTO, versión obsoleta** | La 13.0 ya no tiene soporte. Se verificó la 18.0 (`evidencias/fuentes/odoo-18/reports.18.0.rst`). Ver A-19. |

Las dos imágenes del documento («Create Invoice Template design…» y «Software Details | VERP»)
son ilustraciones de productos de terceros alojadas en `images.openai.com`. No aportan evidencia
sobre VIRTEX y no se descargaron.

## Cómo se contaron los veredictos

Cada ID tiene un solo veredicto. Los que llevan matiz («con contexto», «con fuente obsoleta», «con
una incoherencia», «y es la advertencia más importante») cuentan como CIERTO.

- **CIERTO (17):** A-02, A-03, A-04, A-05, A-06, A-08, A-09, A-18, A-19, A-26, A-30, A-37, A-38,
  A-40, A-48, R-3 y R-4.
- **YA SE CUMPLE (9):** A-12, A-14, A-15, A-31, A-33, A-34, A-42, A-43 y A-44.
- **ADAPTAR (9):** A-13, A-17, A-22, A-27, A-28, A-29, A-32, A-39 y A-46.
- **CARENCIA (7):** A-10, A-21, A-23, A-24, A-41, A-45 y A-47.
- **PARCIAL (4):** A-01, A-16, A-35 y A-36.
- **FALSO (1):** A-07.
- **NV (5):** A-11, A-20, A-25, R-1 y R-2.
