# 09. La auditoría visual: qué hace cada pantalla y dónde debería estar

| Campo | Valor |
|---|---|
| Alcance | El cliente web completo: 8 áreas, 88 entradas de menú, 175 rutas y 29 secciones de Ajustes. Contabilidad tiene además su propio documento, el [08](08-modulo-contabilidad.md) |
| Medido sobre | `bbe84482`, 21 y 22 de diciembre de 2026; los recorridos completos de la sección 6, sobre `25a32100`. Las rutas de código son relativas a `apps/core/client-web/src/app` (cliente) o a `apps/backend/api/src/app` (servidor) |
| Empresas de prueba | Tres, sintéticas (`QA-`), de República Dominicana: una sin RNC y dos con comprobantes tradicionales. Ninguna tiene certificado de firma. Sin efectos externos |
| Personas | Propietario, los roles de fábrica Miembro, Vendedor y Contador, un rol que solo consulta y tres a medida: almacén, compras y nómina |
| Anexos | [El producto, entrada por entrada](evidencias/mapa-del-producto.md) · [acciones ofrecidas sin permiso](evidencias/acciones-ofrecidas-sin-permiso.md) · [mediciones](evidencias/visual/) · [herramientas](herramientas/README.md#auditoría-visual) |
| Estado | [V-26](#v-26-las-funciones-del-plan-desaparecían-al-minuto-de-entrar) y [V-35](#v-35-lo-que-se-veía-en-una-línea-no-era-lo-que-se-guardaba) están **CORREGIDOS**: eran defectos que engañaban sobre dinero o sobre lo contratado. Los demás se corrigen por bloques: cada hallazgo dice su estado, y el [registro de correcciones](10-registro-de-correcciones.md), con qué se comprobó. Los de Contabilidad se corrigen en su propia sesión |
| Naturaleza | Dictamen técnico. Lo marcado **[PC]** debe confirmarlo un contador público autorizado o un abogado local |

**Contenido.** [1. Respuesta corta](#1-respuesta-corta) · [2. Cómo se revisó](#2-cómo-se-revisó) · [3. Qué hace
cada área hoy](#3-qué-hace-cada-área-hoy) · [4. La pregunta de las plantillas](#4-la-pregunta-de-las-plantillas)
· [5. Hallazgos](#5-hallazgos) · [6. Los flujos](#6-los-flujos-de-punta-a-punta) · [7. Arquitectura
propuesta](#7-arquitectura-de-la-información-propuesta) · [8. La competencia y los
estándares](#8-la-competencia-y-los-estándares) · [9. Lo que está bien](#9-lo-que-está-bien-y-hay-que-conservar)
· [10. Plan](#10-plan-por-fases-y-controles) · [11. Límites](#11-límites) · [12. Fuentes](#12-fuentes)

---

## 1. Respuesta corta

**No: la pantalla del repositorio no debe manejar plantillas de facturas ni de ningún otro documento.** Su
trabajo es guardar archivos. Hoy, además, promete algo que no hace: el archivo que marcas como «Factura» no
cambia ninguna factura. El diseño de los documentos necesita su propia pantalla, **Diseño de documentos**,
dentro de Ajustes, con versiones, vista previa y publicación. Así lo separan los ocho productos revisados
([sección 4](#4-la-pregunta-de-las-plantillas)).

No es un caso aislado, y casi todos comparten la misma causa: **la pieza compartida ya sabe hacerlo bien, pero
la mayoría de las pantallas no la usa**. El marco de los documentos tiene un modo de solo lectura y lo activan 2
de 35 plantillas. El marco de las listas trae buscador y lo usan 11 de 73. El borrado seguro existe y lo usan 3
pantallas.

| Pregunta | Respuesta |
|---|---|
| ¿Qué áreas mezclan trabajos distintos? | «Mi trabajo» y «Contabilidad», con claridad. Las demás, a medias ([sección 3](#3-qué-hace-cada-área-hoy)) |
| ¿Hay funciones dispersas? | Sí. Diseñar documentos, aprobar, cerrar el mes, los impuestos, la moneda y las importaciones tienen entre dos y seis puertas |
| ¿La arquitectura de la información es correcta? | A medias. De 117 entradas (88 de menú y 29 de Ajustes), 71 están bien donde están. Otras 27 deberían cambiar de sitio, 14 de nombre y 5 integrarse en otra ([sección 7](#7-arquitectura-de-la-información-propuesta)) |
| ¿Los flujos son correctos? | De doce, tres se completan de punta a punta, cuatro tienen cortes y cinco se rompen para quien debería poder hacerlos ([sección 6](#6-los-flujos-de-punta-a-punta)) |
| ¿Hay acoplamiento a la vista? | Sí. 54 pantallas necesitan el permiso de otro módulo para cargar todos sus datos |
| ¿Es seguro? | El servidor, sí: rechazó cada acción que no correspondía. La pantalla no acompaña: ofrece 166 acciones que se van a rechazar |
| ¿Escala? | Todavía no. 55 de 73 listas no tienen páginas: con 5,000 clientes, la pantalla los pide todos de una vez |

**37 hallazgos: 9 de gravedad ALTA (dos ya corregidos), 19 MEDIA y 9 BAJA.** Los nueve altos:

| ID | Qué pasa hoy | Qué riesgo trae |
|---|---|---|
| [V-01](#4-la-pregunta-de-las-plantillas) | El diseño de los documentos está repartido en cuatro sitios, y el que se llama «Plantillas» no hace nada | Alguien sube su factura, cree que la cambió y sigue enviando la de siempre |
| [V-06](#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar) | 57 pantallas ofrecen acciones a quien no tiene el permiso | La persona llena el formulario y el rechazo llega al guardar |
| [V-19](#v-19-cuatro-roles-de-fábrica-para-ocho-áreas) | Hay cuatro roles de fábrica para ocho áreas | Nadie puede ser comprador, almacenista, tesorero ni cajero sin que se arme un rol a mano |
| [V-20](#v-20-pantallas-que-necesitan-el-permiso-de-otro-módulo) | Una pantalla propia falla porque lee con el permiso de otro módulo | Almacén no puede trasladar mercancía, y quien paga la nómina no puede elegir de qué cuenta |
| [V-26](#v-26-las-funciones-del-plan-desaparecían-al-minuto-de-entrar) **CORREGIDO** | Las funciones del plan desaparecían del menú un minuto después de entrar | El dueño que paga leía «No incluido en tu plan» |
| [V-28](#v-28-dos-puertas-para-cerrar-el-mes-y-una-no-mira-los-pendientes) | Hay dos puertas para cerrar un mes, y una no mira los pendientes | Se cerró enero con una factura de proveedor sin aprobar |
| [V-30](#v-30-listas-que-lo-traen-todo-o-se-cortan-sin-avisar) | Unas listas lo traen todo y otras se cortan sin avisar | 5,002 clientes en una sola respuesta; 506 transferencias que la pantalla cuenta como 500 |
| [V-31](#v-31-acciones-con-consecuencias-que-no-preguntan) | Acciones con consecuencias que no preguntan | Un clic borra un régimen de retención; otro emite un comprobante fiscal |
| [V-35](#v-35-lo-que-se-veía-en-una-línea-no-era-lo-que-se-guardaba) **CORREGIDO** | En 14 formularios, la fila enseñaba una línea y el documento guardaba otra | Un cobro mostraba 3 y aplicaba 118 |

**Por dónde empezar.** Por la fase A del [plan](#10-plan-por-fases-y-controles): lo que hoy engaña a quien usa
el producto o deja pasar un error sin preguntar.

## 2. Cómo se revisó

1. **Inventario.** Las rutas, el menú y las secciones de Ajustes se leyeron del código: 13 módulos declarados
   en 8 manifiestos y un registro de Ajustes.
2. **Recorrido.** Las 88 pantallas del menú se abrieron con el propietario. De cada una se midió el nombre en
   el menú, la pestaña y el título, el margen, la acción principal, las llamadas a la API y el tiempo de carga.
3. **Permisos, acción por acción.** Se siguió el código desde cada botón hasta la ruta de la API y su permiso,
   en 204 pantallas y secciones. Después se comprobó en vivo con cuatro personas.
4. **Flujos.** Se hicieron con el producto en marcha y con varias personas, no solo con el propietario. Cuatro se
   recorrieron enteros usando solo los botones de cada pantalla: la venta a crédito, la caja, la compra y la nómina.
5. **Volumen.** En una base aislada, borrada después, se cargaron 5,000 clientes y 506 transferencias sintéticos.
6. **Accesibilidad.** Se usó axe 4.10.2 en el acceso y 24 pantallas, y se midió el contraste en los dos temas, el
   recorrido con teclado y el uso a 390 y 320 px de ancho.
7. **Competencia y estándares.** Las citas se tomaron de documentos guardados en
   [`evidencias/fuentes`](evidencias/fuentes/) y se comprobó que cada una existe allí ([sección 12](#12-fuentes)).

**Cómo leer las capturas.** Son del producto en marcha. Los recuadros y etiquetas de color los puso la
herramienta: rojo señala un problema, verde algo que está bien y hay que conservar.

## 3. Qué hace cada área hoy

### 3.1 Las áreas, una por una

![Las ocho áreas de hoy. En rojo, lo que está en el área de otro; Contabilidad va resumida](capturas/v00a-las-areas-de-hoy.png)

*Las ocho áreas de hoy. En rojo, lo que está en el área de otro; Contabilidad va resumida.*

| Área | Veredicto | Qué mezcla o qué le falta | Hallazgos |
|---|---|---|---|
| Mi trabajo | **Mal** | Junta tres trabajos: la bandeja de cada persona, la administración de los procesos y el archivo de toda la empresa | [V-02](#v-02-mi-trabajo-junta-lo-personal-con-la-administración-de-la-empresa), [V-03](#v-03-se-aprueba-en-tres-sitios-y-se-configura-en-otros-tres), [V-12](#v-12) |
| Ventas | A medias | El área está bien cortada. Un solo permiso abre facturas, cotizaciones y tickets, y su configuración queda en «Operaciones» | [V-04](#v-04-la-configuración-de-un-mismo-tema-está-partida-en-dos), [V-07](#v-07-permisos-demasiado-anchos) |
| Compras | A medias | Reúne dos oficios, abastecer y pagar, en un solo grupo de diez entradas. La requisición, que es el primer paso, sale la última | [V-08](#v-08-contabilidad-tiene-32-entradas-en-una-sola-barra), [V-20](#v-20-pantallas-que-necesitan-el-permiso-de-otro-módulo) |
| Inventario | A medias | Las reservas y los lotes son registros de trabajo y están bajo «Análisis». Los almacenes piden un permiso que Inventario no incluye | [V-10](#v-10), [V-20](#v-20-pantallas-que-necesitan-el-permiso-de-otro-módulo) |
| Tesorería | A medias | Reúne lo suyo, pero su pantalla principal tiene tres nombres y las transferencias se listan sin poder registrarse | [V-09](#v-09-una-pantalla-tres-nombres), [V-27](#v-27-aplicar-reglas-aplica-reglas-que-nadie-puede-crear), [V-29](#v-29-funciones-sin-puerta-y-puertas-sin-función) |
| Contabilidad | **Mal** | 32 de las 88 entradas en una barra. Mezcla activos fijos, impuestos y catálogos que usa toda la empresa | [V-08](#v-08-contabilidad-tiene-32-entradas-en-una-sola-barra) y el [documento 08](08-modulo-contabilidad.md) |
| RR.HH. y nómina | A medias | Administra la nómina y además enseña «Mis volantes», que es de cada empleado. Pagarla exige un permiso de Tesorería | [V-02](#v-02-mi-trabajo-junta-lo-personal-con-la-administración-de-la-empresa), [V-20](#v-20-pantallas-que-necesitan-el-permiso-de-otro-módulo) |
| Análisis | A medias | Seis pantallas de consulta y una que no lo es: «Calidad de datos» sirve para fusionar duplicados | [V-10](#v-10), [V-11](#v-11) |
| Ajustes | A medias | «Usuarios y acceso» incluye integraciones, inteligencia artificial y extensiones. «Operaciones» junta tres temas sin relación | [V-04](#v-04-la-configuración-de-un-mismo-tema-está-partida-en-dos), [V-05](#v-05-usuarios-y-acceso-guarda-lo-que-no-es-de-usuarios) |

El menú de cada área se agrupa por **clase de pantalla**: bandeja, documentos, maestros, análisis y
configuración. Es un patrón conocido, y con pocas entradas funciona. Deja de funcionar en Compras y en
Contabilidad, donde el grupo «Documentos» tiene diez entradas cada uno: quien va a cerrar el mes o a pagar una
factura no piensa «busco un documento», piensa en la tarea.

### 3.2 Cuántas puertas tiene cada responsabilidad

| Responsabilidad | Dónde está hoy | Quién debería ser su dueño |
|---|---|---|
| Diseñar los documentos | Repositorio › Plantillas (sin efecto), Ajustes › Marca (el logo), Ajustes › Perfil (los datos) y el código (todo lo demás) | **Diseño de documentos**, nuevo, en Ajustes (V-01) |
| Guardar archivos | Repositorio. Además, adjuntos solo en la factura de proveedor y en los ajustes de auditoría | Archivos, y un bloque de adjuntos igual en todos los documentos (V-01, V-29) |
| Decidir lo que espera por mí | Aprobaciones, Mis tareas y dentro de cada documento de compra | Mi trabajo › Bandeja (V-03) |
| Definir quién aprueba | Ajustes › Aprobaciones, Mi trabajo › Flujos de trabajo y las reglas propias de Compras | Ajustes › Aprobaciones y automatización (V-03) |
| Cerrar el mes | Cierre de período y Periodos contables | Contabilidad › Cierre (V-28) |
| Impuestos | Contabilidad › Impuestos y Declaraciones; Ajustes › Comprobantes, Facturación electrónica, Retenciones y Jurisdicciones | Un área Impuestos (V-04) |
| Moneda | Contabilidad › Monedas y Tipos de cambio; Ajustes › Políticas contables y Formato regional | Ajustes › Moneda y condiciones (V-04) |
| Cobrar | Ventas › Cobranza y Ajustes › Cobranza, con el mismo nombre | Ventas para trabajar; Ajustes › Ventas y caja › Recordatorios de cobro para decidir (V-04) |
| Conectar con otros sistemas | Integraciones, Extensiones y agentes de IA, bajo «Usuarios y acceso» | Ajustes › Conexiones y datos (V-05) |
| Importar y exportar datos | Una tarjeta en Integraciones, un botón en el plan de cuentas, dos pantallas sin enlace y el botón de cada lista | Ajustes › Conexiones y datos, y el botón de cada lista (V-29) |
| Limpiar catálogos | Análisis › Calidad de datos | Ajustes › Conexiones y datos (V-10) |
| Ver qué pasó y quién lo hizo | Ajustes › Pista de auditoría | El mismo: está bien |

### 3.3 Pantallas que hacen más de un trabajo

| Pantalla | Trabajos que reúne | Cómo debería quedar |
|---|---|---|
| Repositorio de archivos | Guardar archivos y clasificar «plantillas» | Solo archivos (V-01) |
| Ajustes › Marca de la empresa | La apariencia de la aplicación y el logo de las facturas | Solo la aplicación. El logo de los documentos, en su diseño (V-01) |
| Ajustes › Inteligencia artificial | Reglas de uso, consumo, el agente que crea órdenes de compra, su bitácora y las ejecuciones del motor | Reglas y consumo. El agente, en Compras (V-05) |
| Ajustes › Políticas contables | Reglas de los libros y el plazo de pago que se da a los clientes | Solo las reglas de los libros (V-04) |
| Tesorería › Tablero | Posición de efectivo, catálogo de cuentas bancarias y lista de transferencias | Tres entradas (V-29) |
| Inicio | Los pendientes de la persona y el tablero ejecutivo de la empresa | Los pendientes, y solo las cifras que la persona puede ver (V-12, V-21) |
| Solicitudes de cotización, Acuerdos de compra y Costos de importación | El formulario de alta, siempre abierto; la lista; y, debajo, el documento elegido ([v16b](capturas/v16b-alta-lista-y-documento-en-una-pantalla.png)) | Como Órdenes y Requisiciones: una lista, y cada documento en su pestaña (V-16) |

## 4. La pregunta de las plantillas

**V-01. El diseño de los documentos está repartido en cuatro sitios. ALTA, ABIERTO.**

### 4.1 Qué hay hoy

| Sitio | Qué ofrece | Qué efecto tiene en la factura |
|---|---|---|
| Mi trabajo › Todos los documentos › **Plantillas** | Una vista con los archivos marcados como «Factura», «Cotización»… | **Ninguno.** Es una etiqueta que ningún módulo lee ([01](01-veracidad-del-documento.md), [02](02-modulo-documentos-y-plantillas.md)) |
| Ajustes › Marca de la empresa | Logo, color, tipografía y bordes | Solo el logo. El color y la tipografía son de la aplicación (`invoices/services/invoice-renderer.service.ts:494`) |
| Ajustes › Perfil de la empresa | «Razón social, identificación fiscal, dirección y contacto que aparecen en los documentos» | Sí. Y al reimprimir usa los datos de hoy, no los del día de la emisión ([H-03](02-modulo-documentos-y-plantillas.md#h-03-reimprimir-una-factura-emitida-la-dibuja-con-los-datos-del-emisor-de-hoy-alta-pc-abierto)) |
| El código | El diseño, las columnas, los textos y el orden | Todo lo demás. Nadie lo puede cambiar desde el producto |

![Repositorio, vista «Plantillas»: dos archivos marcados como factura y cotización que nada usa](capturas/v01a-plantillas-en-el-repositorio.png)

*Repositorio, vista «Plantillas»: dos archivos marcados como factura y cotización que nada usa.*

![Marca de la empresa: la vista previa enseña la aplicación, no una factura, aunque el logo se imprime en ella](capturas/v01b-el-logo-de-la-factura-vive-en-marca.png)

*Marca de la empresa: la vista previa enseña la aplicación, no una factura, aunque el logo se imprime en ella.*

También: [v01c](capturas/v01c-los-datos-del-documento-viven-en-perfil.png), y las capturas del repositorio
[02](capturas/02-archivos-carpeta-plantillas-y-etiqueta-factura.png) y [03](capturas/03-vista-plantillas.png).
La factura es además el único documento con PDF
([H-06](02-modulo-documentos-y-plantillas.md#h-06-enviar-que-no-envía-y-un-solo-documento-imprimible-media-abierto)).

### 4.2 Por qué un archivo y una plantilla no son lo mismo

| | Un archivo | Una plantilla |
|---|---|---|
| Qué es | Un dato que alguien guardó | Una **configuración** que decide cómo sale cada documento |
| Quién la cambia | Cualquiera con permiso de subir | Muy pocas personas, con un permiso propio |
| Qué pasa si está mal | Se vuelve a subir | Salen mal todas las facturas desde ese momento |
| Qué necesita | Carpetas, búsqueda, permisos | Tipo de documento, variables permitidas, vista previa, versiones, publicación y vigencia |
| Al reemplazarla | La nueva sustituye a la anterior | La anterior se conserva: hay facturas emitidas con ella |
| Riesgo de seguridad | Un virus. Ya se analiza al subir | Código que se ejecuta al imprimir. Exige un renderizador endurecido ([H-04](02-modulo-documentos-y-plantillas.md#h-04-el-renderizador-de-pdf-no-está-preparado-para-html-que-no-sea-nuestro-media-preventivo)) |

Lo único que comparten es la infraestructura: subir, analizar con el antivirus y guardar. Se comparte por
debajo, no en la pantalla.

### 4.3 Cómo lo resuelve la competencia

| Producto | Dónde se diseñan los documentos | Dónde se guardan los archivos |
|---|---|---|
| Odoo 18 | En Ajustes, «Configure Document Layout»: siete diseños, vista previa al lado, y «Layout settings are company-specific but apply to all reports.» | La aplicación Documentos: «Odoo Documents allows you to store, view, and manage files within Odoo» |
| Business Central | «Report Layouts», que incluye «sales invoices and order confirmations that you send to customers as PDF files». Los diseños pasan de *Draft* a *Approved* antes de poder usarse | La pestaña *Attachments* de cada ficha |
| ERPNext | El módulo *Printing*: formato de impresión, membrete, ajustes y estilo | Otro módulo, *Core*, con el tipo *File* |
| NetSuite | [Customization › Forms › Advanced PDF/HTML Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_4453550706.html), con un permiso del mismo nombre | [File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N541319.html), con el permiso *Documents and Files* |
| Zoho Books | [Ajustes › PDF Templates](https://www.zoho.com/ae/books/help/settings/templates.html), con un editor por tipo de documento | El módulo [Documents](https://www.zoho.com/books/help/documents/documents.html) |
| QuickBooks Online | [Ajustes › Custom form styles](https://quickbooks.intuit.com/learn-support/en-us/help-article/customize-forms/customize-invoices-estimates-sales-receipts-online/L57kKA6b6_US_en_US) | Adjuntos en cada transacción |
| Xero (de segunda mano) | [Ajustes › Invoice settings, por temas de marca](https://support.ignitionapp.com/en/articles/7028638-creating-and-linking-your-xero-invoice-branding-theme-to-ignition) | No se comprobó |
| SAP S/4HANA | Una aplicación para los [formularios](https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition/using-key-user-in-app-extensibility-to-customize-output-management-templates) y otra para los logos, *Manage Logos* | No se comprobó |

**Ninguno pone el diseño de la factura dentro de su almacén de archivos.** Y todos lo tratan como configuración:
vive en Ajustes o en una aplicación propia, nunca en el trabajo diario.

### 4.4 Cómo debería ser

Una pantalla nueva, **Ajustes › Documentos y envío › Diseño de documentos**:

1. **Se entra por el tipo de documento**, no por el archivo: factura, nota de crédito, cotización, orden de
   compra, recibo, estado de cuenta, volante de pago, ticket y correos.
2. **Se parte de un diseño que ya funciona.** La persona elige logo, colores, columnas, textos y tamaño de papel.
   La gran mayoría no necesita tocar HTML; quien sí, tiene un modo avanzado con las variables permitidas.
3. **La vista previa es el documento**, con datos de ejemplo, y al lado de las opciones.
4. **Borrador, publicada, archivada.** Publicar exige otro permiso (`document_templates:publish`), valida el
   diseño y queda en la auditoría.
5. **Se asigna con fecha**: por empresa, sucursal, idioma, tipo de comprobante o cliente. Lo ya emitido no cambia.
6. **Marca y Perfil enlazan aquí** y dejan de decidir por su cuenta: Marca es la apariencia de la aplicación;
   Perfil, los datos legales, que se copian en el documento el día que se emite.

Al repositorio, que pasa a llamarse **Archivos**, se le quitan la vista «Plantillas» y la columna de tipo. Y
gana lo que sí es suyo: el bloque de adjuntos, igual en todos los documentos.

El modelo de datos, los permisos, el endurecimiento del renderizador y la migración de lo que ya existe están en
el [documento 06, sección
2](06-recomendaciones-y-hoja-de-ruta.md#2-plantillas-archivos-y-generación-de-documentos).

**Se acepta cuando.** Una persona cambia el diseño de la factura sin salir de una pantalla y lo ve antes de
publicarlo; las facturas emitidas siguen saliendo idénticas; el repositorio no menciona plantillas en ningún
sitio; y los nueve tipos de documento se diseñan en el mismo lugar.

## 5. Hallazgos

**Gravedad.** ALTA: engaña a quien usa el producto, le impide hacer su trabajo o deja pasar un error con
consecuencias. MEDIA: obliga a rodeos, confunde o multiplica el mantenimiento. BAJA: molesta, y se corrige en su
sitio. V-01 está en la [sección 4](#4-la-pregunta-de-las-plantillas).

### 5.1 Gravedad alta

#### V-06. La pantalla ofrece lo que el servidor va a negar

**Estado: CORREGIDO** en `4baf6498`, `9bffee86` y `595a9d3f` ([registro](10-registro-de-correcciones.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar)). Quedan 20 acciones, todas de Contabilidad.

**Qué pasa.** Una persona con permiso de solo consulta ve «Editar», «Eliminar», «Aprobar» o «Guardar» en 57
pantallas. Las pulsa y recibe un error. **No es un agujero de seguridad**: el servidor rechazó todos los casos.
Es la pantalla la que promete lo que no puede cumplir.

![Departamentos, visto por una persona que solo consulta: puede pulsar editar y eliminar](capturas/v06a-consulta-departamentos-ve-editar-y-eliminar.png)

*Departamentos, visto por una persona que solo consulta: puede pulsar editar y eliminar.*

![Lo que recibe al confirmar: el servidor se niega](capturas/v06b-consulta-departamentos-eliminar-rechazado.png)

*Lo que recibe al confirmar: el servidor se niega.*

| Medida | Resultado |
|---|---:|
| Acciones que necesitan un permiso | 582 |
| Ofrecidas sin comprobarlo | **166**, en 57 pantallas |
| De ellas, a la vista sin abrir ningún diálogo | 150 (100 cambian datos y 50 abren una pantalla vedada) |
| Comprueban un permiso distinto del que pide el servidor | 20 |
| Menús de clic derecho: acciones que declaran el permiso que necesitan | 67 de 68 |

La lista completa, con el botón, la línea y el permiso, está en el
[anexo](evidencias/acciones-ofrecidas-sin-permiso.md). En vivo, la persona que solo consulta abrió 44 pantallas
y encontró 63 de esas acciones a la vista y activas. Miembro encontró 13; Vendedor, 7; Contador, 15. Las demás
dependen del estado del documento o no tenían uno de prueba.

La misma fila puede tener dos reglas. En Clientes, el menú de clic derecho oculta «Editar», y el botón de al
lado lo ofrece:

![Una fila, dos reglas: el menú respeta el permiso y los botones no](capturas/v06e-misma-fila-dos-reglas.png)

*Una fila, dos reglas: el menú respeta el permiso y los botones no.*

A veces el rechazo es una página entera, con la dirección interna y un código en inglés:

![«Acceso denegado» con la ruta y «Error: 403 Forbidden»](capturas/v06d-consulta-editar-lleva-a-acceso-denegado.png)

*«Acceso denegado» con la ruta y «Error: 403 Forbidden».*

Más casos: [v06c](capturas/v06c-consulta-categorias-cuatro-acciones.png) categorías ·
[v06f](capturas/v06f-consulta-tesoreria-ve-nueva-cuenta.png) cuenta bancaria ·
[v06g](capturas/v06g-lector-inicio-ve-nueva-factura.png) y [v06h](capturas/v06h-lector-pulsa-nueva-factura.png)
«Nueva factura» en Inicio · [v06i](capturas/v06i-consulta-traslado-editable-sin-almacenes.png) transferencia
editable con los almacenes vacíos · [v06j](capturas/v06j-miembro-cotizacion-sin-cliente.png) cotización sin
clientes · [v06k](capturas/v06k-consulta-orden-de-compra-aprobar.png) aprobar una orden ·
[v06l](capturas/v06l-consulta-conciliacion-bancaria.png) conciliación ·
[v06m](capturas/v06m-contador-cerrar-periodo.png) y [v06n](capturas/v06n-contador-cerrar-periodo-rechazado.png)
cerrar un período, rechazado después de confirmar · [v06p](capturas/v06p-consulta-nomina-aprobar.png) nómina ·
[v06q](capturas/v06q-usuarios-solo-lectura-y-menu.png) usuarios: arriba dice «Solo lectura» y el menú ofrece
bloquear y eliminar.

**Por qué está mal.** La persona pierde el trabajo que ya escribió y aprende a desconfiar de los botones. La
guía de Carbon dice qué hacer: «The hidden disabled variation is used when something or someone does not have
permission to view, interact with, or take action on an element of the UI.» La guía de Fluent, en la que se basa
el diseño del producto, pide explicarlo cuando se deja a la vista: «For disabled buttons, show a tooltip that
states what is unavailable and why, and/or how to gain access to it.»

**La causa.** El marco de los documentos, `vx-draft-shell`, tiene un modo de solo lectura
(`shared/components/gestures/draft-shell.component.ts:236`), y lo usan 2 de 35 plantillas. Dentro del mismo
módulo, el ajuste de inventario mira el permiso
(`features/inventory/adjustments/adjustment-form.page.ts:168-170`) y la transferencia solo el estado
(`features/inventory/transfers/transfer-form.page.ts:108`). La orden de compra decide «Aprobar» por el estado,
sin preguntar quién mira (`features/purchasing/orders/form/form.page.ts:172-199`).

**Cómo debería ser.**

1. El permiso se declara **una vez por pantalla**: el que abre y el que cambia. El marco oculta lo que la persona
   no puede hacer y pone el documento en solo lectura.
2. Lo que no se puede por el **estado** se deja visible y desactivado, con el motivo. Lo que no se puede por
   **permiso** se oculta. Son dos cosas distintas.
3. Un control en CI cruza cada acción con el permiso de su ruta. La herramienta ya existe:
   [`acciones_vs_permisos.mjs`](herramientas/acciones_vs_permisos.mjs).

**Se acepta cuando.** La herramienta da cero acciones sin comprobar, y una persona que solo consulta recorre el
producto sin recibir un rechazo.

#### V-19. Cuatro roles de fábrica para ocho áreas

**Qué pasa.** El producto nace con Administrador, Miembro, Vendedor y Contador (`config/roles.config.ts:28-80`).
No hay ninguno para compras, almacén, tesorería, nómina, caja ni auditoría.

![Los cuatro roles con los que nace una empresa](capturas/v19a-roles-de-fabrica.png)

*Los cuatro roles con los que nace una empresa.*

| Rol | Pantallas que abre | Entradas en su menú | Acciones que se le ofrecen y se le niegan | Pantallas que abre y no puede leer |
|---|---:|---:|---:|---:|
| Administrador | 204 | 88 | 0 | 0 |
| Miembro | 21 | 7 | 26 | 1 |
| Vendedor | 27 | 8 | 15 | 2 |
| Contador | 52 | 25 | 36 | 5 |

Y los que hay tampoco encajan con lo que dicen:

- **Contador** «Lleva la contabilidad», pero no puede cerrar un período, ni crear un diario, ni ver el mayor de
  un cliente ([v19c](capturas/v19c-contador-mayor-de-terceros.png)). El [documento 08](08-modulo-contabilidad.md) lo mide: se le niegan 35 de 64 pantallas.
- **Miembro** es de «solo lectura a facturas y productos» y su menú le ofrece «Tickets de punto de venta», que
  no puede abrir. Los otros dos roles tienen la misma entrada rota.
- **Vendedor** no puede abrir la caja: no tiene ninguno de los permisos `pos`. Solo Administrador puede vender en ella.
- **La nómina necesita dos administradores.** Quien la calcula no puede aprobarla, y es un buen control. Pero
  Administrador es el único rol de fábrica que puede hacer cualquiera de las dos cosas.
- Contador incluye el permiso `bills:view`, que ninguna ruta pide (`config/roles.config.ts:65`).

![Una entrada del menú de Miembro que siempre termina en rechazo, con un botón «Reintentar» que no puede ayudar](capturas/v19b-miembro-tickets-pos.png)

*Una entrada del menú de Miembro que siempre termina en rechazo, con un botón «Reintentar» que no puede ayudar.*

**Por qué está mal.** Cada empresa tiene que armar sus roles a mano entre 169 permisos. El atajo es dar
«Administrador», que es lo contrario del mínimo privilegio y de la separación de funciones. Business Central lo
resuelve con perfiles: «Profiles allow administrators to centrally define and manage what different types of
users can access in Business Central.» En Odoo cada aplicación trae sus grupos: «*Groups* are app-specific sets
of permissions».

**Cómo debería ser.** Un rol de fábrica por oficio, que se pueda copiar y ajustar:

| Rol propuesto | Para quién | No incluye |
|---|---|---|
| Vendedor · Cajero | Vender, y operar la caja | Precios de costo; anular sin supervisor |
| Comprador | Requisiciones, órdenes y recepciones | Pagar |
| Cuentas por pagar | Facturas de proveedor y pagos | Crear la orden que se paga |
| Almacenista | Movimientos, conteos y lotes | Precios |
| Tesorero | Bancos, conciliación y transferencias | Registrar facturas de proveedor |
| Asistente contable · Contador · Contralor | Registrar · cerrar el mes · reabrir y cambiar políticas | Cada uno, lo del siguiente |
| Nómina | Personas y pagos de nómina | Contabilidad general |
| Auditor | Leer todo, con la pista de auditoría | Cambiar nada |

**Se acepta cuando.** Una prueba automática entra con cada rol de fábrica, abre todo su menú y no encuentra un
solo rechazo. Y cada área tiene al menos un rol que puede terminar su trabajo.

#### V-20. Pantallas que necesitan el permiso de otro módulo

**Qué pasa.** 54 pantallas cargan datos que están protegidos con el permiso de otra área. Quien tiene el permiso
de la pantalla, pero no el otro, la abre a medias. La persona de almacén, con **todos** los permisos de
Inventario, no puede abrir «Almacenes» ni crear una transferencia:

![Nueva transferencia para la persona de almacén: las dos listas de almacenes llegan vacías](capturas/v20b-almacen-no-puede-trasladar.png)

*Nueva transferencia para la persona de almacén: las dos listas de almacenes llegan vacías.*

![«Almacenes», en su propio menú, le niega la entrada](capturas/v20a-almacen-no-ve-almacenes.png)

*«Almacenes», en su propio menú, le niega la entrada.*

Con la nómina ocurre lo mismo. Una persona con los permisos de aprobarla y de pagarla la aprueba, pulsa «Marcar
como pagada» y no puede seguir:

![Pagar la nómina: la lista de cuentas llega vacía y «Registrar el pago» no se activa](capturas/v20d-quien-paga-la-nomina-no-ve-las-cuentas.png)

*Pagar la nómina: la lista de cuentas llega vacía y «Registrar el pago» no se activa.*

Al darle además `treasury:view`, el pago se registró. A cambio, esa persona ve ahora los saldos de todas las
cuentas.

| Permiso ajeno que se pide | Pantallas | Ejemplo |
|---|---:|---|
| `wms:view` | 15 | Transferencias, ajustes, conteos y recepciones necesitan la lista de almacenes |
| `treasury:view` | 7 | Un pago o un recibo necesita las cuentas bancarias |
| `dimensions:view` | 6 | Un asiento y los estados financieros necesitan las dimensiones |
| `invoices:view` | 6 | Un recibo de cliente necesita las facturas que cobra |

También: quien puede crear una cotización y no ver clientes no encuentra a quién hacérsela
([v06j](capturas/v06j-miembro-cotizacion-sin-cliente.png)), y «Costos de importación» se abre con el permiso de
compras, pero para añadir un tipo pide el de almacenes (`supply-chain/supply-chain.controller.ts:122-124`)
([v20c](capturas/v20c-compras-costos-de-importacion-dice-true.png)).

**Por qué está mal.** Es acoplamiento, y lo sufre quien usa el producto: el permiso de un área depende de cómo
está repartido el código de otra. Quien administra los roles no tiene forma de adivinarlo.

**Cómo debería ser.** Separar **consultar un catálogo para elegir** de **administrarlo**. La pantalla que
necesita elegir un almacén pide una lista reducida (código y nombre), autorizada por su propio permiso. Business
Central lo llama permiso indirecto: «The user can perform the action on the object, but only through another
related object that the user has full access to.»

**Se acepta cuando.** Cada pantalla declara lo que lee, y una prueba comprueba que el permiso con el que se abre
basta para leerlo todo.

#### V-26. Las funciones del plan desaparecían al minuto de entrar

**Estado: CORREGIDO** en `fb026cb4` (H-08), con pruebas que fallaban antes y pasan después.

**Qué pasaba.** Al entrar, la sesión traía las 10 funciones del plan. Un minuto después, en la primera
renovación, traía cero: el copiloto y «Flujo de caja proyectado» desaparecían del menú, y un enlace directo
decía al dueño de la empresa que su plan no los incluía.

![Antes: la misma persona, un minuto después de entrar](capturas/v26a-antes-menu-sin-lo-que-paga.png)

*Antes: la misma persona, un minuto después de entrar.*

![Antes: lo que leía quien paga ese plan](capturas/v26b-antes-propietario-acceso-denegado.png)

*Antes: lo que leía quien paga ese plan.*

![Después de la corrección, a los 63 segundos](capturas/v26c-despues-menu-completo.png)

*Después de la corrección, a los 63 segundos.*

**La causa.** Los repositorios de datos seguían atados a la conexión de una petición ya terminada. La lectura
fallaba, y el fallo se interpretaba como «sin funciones». Hubo 190 avisos en el registro. Las pruebas del código
anterior dan 4 fallos; con la corrección pasan las 26, más 332 con base de datos.

**Qué queda.** Cualquier otra lectura que se haga después de responder tiene el mismo riesgo si no abre su
propio contexto. Y falta la regla general: **un fallo al leer los permisos o el plan nunca debe mostrarse como
«no lo tienes»**.

#### V-28. Dos puertas para cerrar el mes, y una no mira los pendientes

**Qué pasa.** «Cierre de período» revisa seis puntos y no deja cerrar si falta alguno. «Periodos contables»
cierra el mismo mes con una pregunta que no menciona ningún pendiente. Se probó en vivo, con una factura de
proveedor en borrador fechada en enero:

![Puerta 1: 83 % hecho, falta una factura de proveedor, y no hay botón para cerrar](capturas/v28a-cierre-con-pendientes-no-ofrece-cerrar.png)

*Puerta 1: 83 % hecho, falta una factura de proveedor, y no hay botón para cerrar.*

![Puerta 2: la pregunta no dice que queda algo pendiente](capturas/v28b-periodos-contables-cierra-sin-avisar.png)

*Puerta 2: la pregunta no dice que queda algo pendiente.*

![El resultado: enero quedó cerrado](capturas/v28c-enero-cerrado-con-la-factura-pendiente.png)

*El resultado: enero quedó cerrado.*

**Por qué está mal.** El control existe y se salta sin saberlo. La propia página de la lista explica su regla:
«this page exists to say what stands in the way, so offering the close while something does would contradict it»
(`features/accounting/closing/checklist/checklist.page.ts:140-141`). El servidor solo comprueba que el período
haya terminado, que no haya otro anterior abierto y que no queden asientos sin contabilizar. La factura en
borrador aparecerá en un mes que ya no la admite. Odoo pide lo mismo que la lista antes de cerrar: «Confirm that
all vendor bills have been created and confirmed.»

**Cómo debería ser.** Una sola puerta: Contabilidad › Cierre. «Periodos contables» muestra el calendario y
enlaza allí. La regla vive en el servidor: si hay pendientes, devuelve la lista y solo cierra con un
reconocimiento explícito, con motivo y auditado. Es el [C-11 del documento 08](08-modulo-contabilidad.md).

**Se acepta cuando.** Cerrar con pendientes, por cualquier camino y también por la API, exige verlos y
aceptarlos.

#### V-30. Listas que lo traen todo, o se cortan sin avisar

**Qué pasa.** De 73 listas hechas con el marco común, 55 no tienen páginas y 60 no tienen buscador. Con datos de
una empresa mediana, unas piden todo de una vez y otras paran en un número fijo y no lo dicen.

![Clientes con 5,002 registros: todos en la página](capturas/v30a-clientes-5000-en-una-respuesta.png)

*Clientes con 5,002 registros: todos en la página.*

![Transferencias: hay 506 y el título cuenta 500](capturas/v30b-transferencias-cortadas-en-500.png)

*Transferencias: hay 506 y el título cuenta 500.*

| Prueba en vivo | Resultado |
|---|---|
| `GET /customers` con 5,002 clientes | 3,759 KB en una respuesta y 145,747 elementos en la página; 4.1 s frente a 1.1 s |
| Transferencias, con 506 | Llegan 500, el título dice «500» y no hay ningún aviso |

Sin límite: clientes (`customers/customers.service.ts:183-205`), proveedores
(`suppliers/suppliers.service.ts:131-153`), productos (`inventory/inventory.service.ts:320-342`), cuentas por
pagar (`accounts-payable/accounts-payable.service.ts:1892-1905`), cotizaciones
(`sales/services/quotes.service.ts:154-173`) y cobros (`customers/customer-payments.service.ts:673-687`).

Con corte silencioso, en 500: transferencias (`inventory/stock-transfers.service.ts:47`), ajustes
(`inventory/inventory-adjustments.service.ts:124`), comprobantes recibidos
(`accounts-payable/received-bills.service.ts:94`) y lotes (`inventory/stock-lots.service.ts:196`). Con corte en
200: ventas de la caja (`pos/pos.service.ts:1157`), solicitudes de cotización
(`procurement/rfqs.service.ts:79`), cobranza (`collections/collections.service.ts:209`) y las órdenes de compra
que esperan aprobación (`procurement/procurement-approval.sources.ts:50`).

**Por qué está mal.** El corte silencioso es peor que la lentitud: la transferencia 501 existe y nadie la
encuentra. Y una respuesta sin tope es un riesgo conocido; OWASP pide limitar «Number of records per page to
return in a single request-response».

**Cómo debería ser.** Todas las listas usan el buscador y el paginador del marco común, que ya existen. El
servidor pagina siempre, con un máximo, y devuelve el total. Si algo se corta, la pantalla lo dice, como ya hace
el mapa de relaciones.

**Se acepta cuando.** Ninguna ruta de lista responde sin límite, y ninguna pantalla muestra un total que no sea
el real.

#### V-31. Acciones con consecuencias que no preguntan

**Estado: CORREGIDO** en `de87cf46` ([registro](10-registro-de-correcciones.md#v-31-acciones-con-consecuencias-que-no-preguntan)). Quedan 32 acciones, todas de Contabilidad.

**Qué pasa.** De 98 acciones que borran, anulan, cierran, deciden, envían o emiten, 31 se ejecutan al pulsar. El
propio producto pregunta en 54, y en otras 13 hay un segundo paso o vuelve a pedir la contraseña.

| Acción | Total | Pregunta | Segundo paso o contraseña | Al pulsar |
|---|---:|---:|---:|---:|
| Eliminar | 37 | 26 | 2 | **9** |
| Anular o deshacer | 25 | 19 | 3 | **3** |
| Cerrar | 5 | 4 | 0 | **1** |
| Decidir | 10 | 4 | 2 | **4** |
| Pagar | 1 | 0 | 1 | 0 |
| Enviar fuera | 9 | 0 | 1 | **8** |
| Contabilizar o emitir | 11 | 1 | 4 | **6** |

Dos ejemplos, en vivo. Un régimen de retención se borra con un clic:

![Ajustes › Retenciones, antes de pulsar «Eliminar»](capturas/v31a-regimen-eliminar-antes.png)

*Ajustes › Retenciones, antes de pulsar «Eliminar».*

![Un clic después: borrado, sin pregunta y sin deshacer](capturas/v31b-regimen-eliminado-sin-preguntar.png)

*Un clic después: borrado, sin pregunta y sin deshacer.*

Y emitir una factura tiene dos conductas. Desde el detalle, el producto explica qué va a ocurrir
([v31c](capturas/v31c-emitir-desde-el-detalle-explica.png)). Desde el formulario, la emite al pulsar:

![«Emitir factura» en el formulario: un clic, ningún aviso](capturas/v31d-emitir-desde-el-formulario-no-pregunta.png)

*«Emitir factura» en el formulario: un clic, ningún aviso.*

El código ya se preocupó por esto: separa los dos botones porque «la irreversible no puede ser la que se pulsa
sin querer» (`features/invoices/new/new.page.html:20-31`). Falta el paso siguiente, que el botón pregunte.

| Al pulsar, y con consecuencias | Dónde |
|---|---|
| Desactivar el certificado de firma: la empresa deja de poder emitir comprobantes electrónicos **[PC]** | `features/settings/fiscal/shared/signing-certificate-card.component.ts:126` |
| Eliminar un régimen de retención o una jurisdicción fiscal | `features/settings/finance/withholding-regimes/withholding-regimes.page.ts:173` |
| Enviar un recordatorio de cobro a un cliente | `features/sales/collections/collections.page.ts:198` |
| Aprobar una orden de compra o una requisición. Rechazarlas sí pide un motivo | `features/purchasing/orders/form/form.page.html:201` |
| Cerrar o reabrir una conciliación, o deshacer todas las automáticas | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:17-33` |
| Marcar una cotización como aceptada. Rechazarla sí pide un motivo | `features/sales/quotes/form/quote-form.page.html:157` |
| Ejecutar el agente que prepara órdenes de compra | `features/ai/agents/agents-panel.component.html:22` |

La lista completa está en
[`evidencias/visual/acciones-sin-preguntar.json`](evidencias/visual/acciones-sin-preguntar.json). No todas
necesitan una pregunta: reintentar un envío o quitar la foto del perfil, no.

**Por qué está mal.** La misma decisión se protege en un sitio y en otro no, así que nadie sabe cuándo un botón
es definitivo. Carbon lo dice así: «Use a modal to confirm user decisions. Clearly describe the action being
confirmed and explain any potential consequences that it may cause.» Tampoco conviene preguntar por todo. La W3C
lo aclara al hablar de prevenir errores: «It is not the intent to require a confirmation for each save command».
Por eso la regla debe ser por consecuencia, no por botón.

**Cómo debería ser.** Tres niveles, decididos en un solo sitio:

| Si la acción… | La pantalla… |
|---|---|
| Se puede deshacer | La ejecuta y ofrece «Deshacer» |
| No se puede deshacer, o sale de la empresa | Pregunta, dice qué va a pasar y nombra la acción en el botón |
| Mueve dinero, cambia permisos o detiene la facturación | Además, vuelve a pedir la contraseña |

El borrado seguro que ya usan 3 pantallas es el modelo: dice por qué no se puede y ofrece la alternativa.

![Así debe ser: explica el motivo y propone desactivar](capturas/v31e-borrado-seguro-de-un-cliente.png)

*Así debe ser: explica el motivo y propone desactivar.*

**Se acepta cuando.** Cada ruta que borra, anula, emite o envía tiene declarado su nivel, y CI falla si una
pantalla la llama sin respetarlo.

#### V-35. Lo que se veía en una línea no era lo que se guardaba

**Estado: CORREGIDO** en `25a32100` (H-09), con pruebas que fallaban antes y pasan después.

**Qué pasaba.** En 14 formularios con líneas, al quitar una o al rehacerse la lista, la fila seguía enseñando
una línea que el documento ya no tenía. Lo que se escribía en ella se perdía sin ningún aviso.

![Antes: un cobro de 300 enseña «3» en la factura a la que aplica 118](capturas/v35a-cobro-que-muestra-3-y-aplica-118.png)

*Antes: un cobro de 300 enseña «3» en la factura a la que aplica 118.*

![Antes: una factura creada desde una orden. Se escribe 3 × 150 y el total sigue siendo el de la orden](capturas/v35b-factura-que-ignora-lo-escrito.png)

*Antes: una factura creada desde una orden. Se escribe 3 × 150 y el total sigue siendo el de la orden.*

| Prueba en vivo | Antes | Después |
|---|---|---|
| Recibir 300 para tres facturas de 118 | Enseña 3, 118 y 64; aplica 118, 118 y 64 | Enseña lo que aplica: 118, 118 y 64 ([v35e](capturas/v35e-cobro-corregido.png)) |
| Corregir a 100 lo aplicado a la primera | Aplica 118 de todos modos | Aplica 100 y avisa de que 18.00 quedan como anticipo |
| Factura desde una orden de 4 × 200, corregida a 3 × 150 | Envía 4 × 200 | Envía 3 × 150 ([v35f](capturas/v35f-factura-corregida.png)) |
| Asiento de 100, 200 y 300 al que se le quita la línea de 200 ([v35c](capturas/v35c-asiento-quito-la-de-200.png)) | Quedan a la vista 100 y 200, con total 400 ([v35d](capturas/v35d-asiento-desaparece-la-de-300.png)) | Quedan a la vista 100 y 300, con total 400 ([v35g](capturas/v35g-asiento-corregido.png)) |

Las 11 pantallas que se abren con «Nuevo» fallaban igual al quitar la segunda de tres líneas. Con la corrección,
las 11 van bien.

**Por qué era grave.** Quien cobra, paga o contabiliza confía en lo que lee. Aquí leía una cosa y registraba
otra, y la única pista era que el total no cuadraba con las líneas.

**La causa.** Angular busca el control de cada fila una sola vez, cuando la fila nace. Las filas se seguían por
su posición, así que sobrevivían a la línea que representaban. El patrón estaba en `main` desde mayo
(`03e57e37`).

**La corrección.** Cada fila sigue a su línea. Y una prueba lee todas las plantillas del cliente y falla si una
fila que nombra su control por posición se sigue por posición (`shared/forms/form-rows.spec.ts`). No admite
excepciones.

**Qué queda.** Las pruebas de estos formularios miraban el componente por dentro, y por dentro siempre estuvo
bien. Las de dinero tienen que leer y escribir donde lo hace la persona. Las funciones para hacerlo ya existen
(`shared/forms/form-rows.testing.ts`).

### 5.2 Gravedad media: responsabilidades y arquitectura

#### V-02. «Mi trabajo» junta lo personal con la administración de la empresa

**Qué pasa.** El área de cada persona contiene la administración de los procesos de toda la empresa («Flujos de
trabajo» y «Ejecuciones») y su archivo («Todos los documentos»). Y al revés: «Mis volantes», que es de cada
empleado, está dentro de la administración de RR.HH.

![Mi trabajo: dos bandejas personales, el archivo de la empresa y el diseño de sus procesos](capturas/v02a-mi-trabajo-mezcla-bandeja-y-administracion.png)

*Mi trabajo: dos bandejas personales, el archivo de la empresa y el diseño de sus procesos.*

![«Mis volantes», lo único personal, entre los empleados y los conceptos de nómina](capturas/v02b-mis-volantes-dentro-de-rrhh.png)

*«Mis volantes», lo único personal, entre los empleados y los conceptos de nómina.*

**Por qué está mal.** «Mi» es una promesa: lo que hay aquí es mío y me espera. Quien solo quiere ver qué tiene
pendiente se encuentra un diseñador de procesos. Y un empleado que quiere su volante tiene que entrar a la
administración de la nómina. Business Central parte de la persona: «The role determines the home page, a
starting screen that is designed for the needs of a specific role in an organization.»

**Cómo debería ser.** Mi trabajo: Inicio, Bandeja y Mis volantes. Flujos de trabajo y Ejecuciones pasan a
Ajustes › Aprobaciones y automatización. El archivo de la empresa es un área propia, Archivos.

**Se acepta cuando.** Todo lo que hay en «Mi trabajo» habla de quien ha entrado, y cualquier empleado llega a su
volante sin ver el menú de nómina.

#### V-03. Se aprueba en tres sitios y se configura en otros tres

**Qué pasa.** Lo que espera una decisión aparece en «Aprobaciones», en «Mis tareas» y dentro de cada documento
de compra. Y las reglas se definen en Ajustes › Aprobaciones, en Flujos de trabajo y en las propias de Compras.
La pantalla lo reconoce:

![La propia pantalla avisa de que conviven dos motores, y de que Compras sigue sus propias reglas](capturas/v03a-aprobaciones-politica-en-ajustes.png)

*La propia pantalla avisa de que conviven dos motores, y de que Compras sigue sus propias reglas.*

El texto dice: «Ambos conviven: si un flujo también decide sobre un tipo de documento con política, se aplican
los dos, así que evita duplicar la aprobación.» También:
[v03b](capturas/v03b-flujos-de-trabajo-en-mi-trabajo.png), donde el estado vacío propone hacer con un flujo lo
mismo que ya hacen las políticas.

**Por qué está mal.** Un control interno que hay que evitar duplicar a mano no es un control. Nadie puede
responder con una sola pantalla quién aprueba, por ejemplo, una factura de RD$ 200,000. Y ya hay consecuencias:
en Contabilidad la política solo se consulta en 2 de las 7 puertas por las que entra un asiento
([C-02](08-modulo-contabilidad.md)).

**Lo que ya está bien.** El servidor reúne las fuentes en un registro único, así que la bandeja puede ser una
sola sin rehacer nada.

**Cómo debería ser.** Un sitio para decidir y otro para definir. Business Central los separa así: «You can
process approval requests on the **Requests to Approve** page» y «You set up approval workflows on the
**Workflow** page.» La política simple es un flujo de un paso, hecho con una plantilla. Las reglas de Compras se
ven en la misma lista, aunque sean fijas.

**Se acepta cuando.** Una pantalla responde «quién aprueba qué y desde qué importe» para todos los documentos, y
un documento nunca pide dos veces la misma aprobación.

#### V-04. La configuración de un mismo tema está partida en dos

**Qué pasa.** La lista vive en el módulo y la regla en Ajustes, o al revés:

| Tema | En el módulo | En Ajustes |
|---|---|---|
| Impuestos | Contabilidad › Impuestos y Declaraciones fiscales | Comprobantes fiscales, Facturación electrónica, Retenciones y Jurisdicciones |
| Moneda | Contabilidad › Monedas y Tipos de cambio | Políticas contables y Formato regional |
| Cobranza | Ventas › Cobranza | Operaciones › Cobranza, con el mismo nombre |
| Plazo de pago a clientes | Contabilidad › Condiciones de pago | Políticas contables, bajo «Ventas, compras, caja y bancos» |
| La caja | Ventas › Punto de venta | Operaciones › Etiquetas de balanza |

![Políticas contables decide también el plazo de pago que se da a los clientes](capturas/v04a-configuracion-contable-en-dos-sitios.png)

*Políticas contables decide también el plazo de pago que se da a los clientes.*

![Ajustes › Operaciones: cobranza, balanza y aprobaciones, tres temas sin relación](capturas/v04b-operaciones-configuradas-lejos-de-su-modulo.png)

*Ajustes › Operaciones: cobranza, balanza y aprobaciones, tres temas sin relación.*

**Por qué está mal.** Quien configura tiene que adivinar en cuál de los dos sitios está cada cosa. Ventas y
Compras no tienen grupo de configuración, así que sus decisiones acaban en las políticas de otro. El plazo de
pago lo usan las cotizaciones (`sales/services/quotes.service.ts:326`) y las facturas
(`invoices/invoices.service.ts:2931`), y quien lleva las ventas no tiene por qué entrar en «Políticas
contables».

**Cómo debería ser.** Una regla sencilla de recordar: **en el área, lo que se usa cada día; en Ajustes, lo que
se decide una vez o comparten varias áreas**. Cada área termina con un enlace «Ajustes de…» que abre su grupo.
El reparto completo está en la [sección 7](#7-arquitectura-de-la-información-propuesta).

**Se acepta cuando.** Ningún tema aparece a la vez en un módulo y en Ajustes, salvo como enlace.

#### V-05. «Usuarios y acceso» guarda lo que no es de usuarios

**Qué pasa.** El grupo incluye Integraciones, Inteligencia artificial y Extensiones. Y dentro de Inteligencia
artificial está la única puerta para poner en marcha el agente que prepara órdenes de compra
(`features/ai/agents/agents.service.ts:75`):

![Integraciones, dentro de «Usuarios y acceso»](capturas/v05a-usuarios-y-acceso-con-integraciones-ia-y-extensiones.png)

*Integraciones, dentro de «Usuarios y acceso».*

![El agente que crea órdenes de compra se configura y se ejecuta desde Ajustes](capturas/v05b-el-agente-de-compras-vive-en-ajustes.png)

*El agente que crea órdenes de compra se configura y se ejecuta desde Ajustes.*

La sección además muestra las ejecuciones del motor, y ella misma dice que no es su sitio:

![«Es estado de operación, no un ajuste»: y está en Ajustes](capturas/v05c-es-estado-de-operacion-no-un-ajuste.png)

*«Es estado de operación, no un ajuste»: y está en Ajustes.*

**Por qué está mal.** Quien compra trabaja en Compras y no tiene motivo para entrar en Ajustes, que además le
estará cerrado. Un ajuste se decide; un proceso se ejecuta y se vigila. Mezclarlos deja al agente sin dueño.

**Cómo debería ser.** Un grupo nuevo, **Conexiones y datos**, con Integraciones, Inteligencia artificial,
Extensiones, Importar, Exportar y Calidad de datos. El agente de reposición pasa a Compras, junto a las órdenes
que prepara. Las ejecuciones del motor, con las demás ejecuciones.

**Se acepta cuando.** «Usuarios y acceso» solo tiene personas, roles, seguridad, acceso único y la pista de
auditoría.

#### V-07. Permisos demasiado anchos

**Qué pasa.** Un permiso abre varios oficios. `invoices:view` abre Facturas, Cotizaciones y Tickets. Condiciones
de pago se abre con `treasury:view`. Los ajustes de auditoría, con el permiso de leer la pista de auditoría. Y
`procurement:view` abre seis pantallas.

![Con un solo permiso, tres documentos distintos](capturas/v07a-consulta-un-permiso-abre-tres-documentos.png)

*Con un solo permiso, tres documentos distintos.*

También: [v07b](capturas/v07b-consulta-condiciones-de-pago-con-permiso-de-tesoreria.png).

**Por qué está mal.** No se puede dar lo uno sin lo otro. Quien cotiza no siempre debe ver lo facturado, y quien
negocia plazos no tiene que ver los bancos.

**Cómo debería ser.** Un permiso por documento y por acción (ver, crear, cambiar, aprobar, anular), y roles que
los agrupan ([V-19](#v-19-cuatro-roles-de-fábrica-para-ocho-áreas)). La migración reparte los permisos actuales
sin que nadie pierda acceso.

**Se acepta cuando.** Cada pantalla del menú tiene su propio permiso de lectura.

#### V-08. Contabilidad tiene 32 entradas en una sola barra

**Qué pasa.** Más de un tercio del menú (32 de 88, el 36 %) está en un área. «Compras» tiene diez entradas bajo
«Documentos», en el orden inverso al del proceso: la requisición, que es el primer paso, sale la última.

![Las 32 entradas de Contabilidad, en la misma barra](capturas/v08a-contabilidad-32-entradas-en-una-barra.png)

*Las 32 entradas de Contabilidad, en la misma barra.*

Nueve nombres no caben y salen cortados, sin nada que los muestre completos: «Consolidación del gru…», «Balanza
de comproba…», «Solicitudes de cotizac…», «Documentos electróni…» y otros. Y hay tres maneras de escribirlos:
«Libro: diario», «Cierre — anual», «Conciliación registro↔mayor».

**Por qué está mal.** Un menú así no se recorre: se memoriza. La guía de Fluent lo dice: «Nav is meant to be a
helpful map and out of users' way until they need it. Make it short and easy to scan.» Sobre los nombres largos,
la misma guía pide que se lean enteros, y Carbon también: «Truncated items always include a browser tooltip on
hover to show the entire string».

**Cómo debería ser.** Contabilidad se divide en tres áreas: Contabilidad (18 entradas), Activos fijos (5) e
Impuestos (6). Está justificado en el [documento 08](08-modulo-contabilidad.md). Compras se ordena en dos
grupos, Abastecer y Pagar, en el orden del proceso.

**Se acepta cuando.** Ningún grupo pasa de siete entradas, y ningún nombre se corta sin mostrarse completo al
pasar el cursor o al enfocarlo.

#### V-09. Una pantalla, tres nombres

**Qué pasa.** En 20 de las 88 pantallas, la pestaña no se llama igual que la entrada del menú que la abre. En
nueve, el nombre es otro:

| Menú | Pestaña o título |
|---|---|
| Tablero | Tesorería · Posición de efectivo |
| Conciliación — manual | Conciliación de cuentas · Conciliación bancaria |
| Todos los documentos | Repositorio de documentos · Repositorio de archivos |
| Plan de cuentas | Catálogo de cuentas |
| Cierre de período | Listas de cierre |
| Formas de pago | Métodos de pago |
| Condiciones de pago | Términos de pago |
| Multilibros | Libros contables |
| DataSheets | Hojas de datos |

![Tesorería: menú «Tablero», pestaña «Tesorería», título «Posición de efectivo»](capturas/v09c-tablero-tres-nombres.png)

*Tesorería: menú «Tablero», pestaña «Tesorería», título «Posición de efectivo».*

![Conciliación: tres nombres para la misma pantalla](capturas/v09d-conciliacion-tres-nombres-y-sin-margen.png)

*Conciliación: tres nombres para la misma pantalla.*

También: [v09a](capturas/v09a-menu-plan-de-cuentas-pestana-catalogo.png),
[v09b](capturas/v09b-menu-formas-de-pago-pestana-metodos.png). Y al revés, un nombre para dos cosas: «Facturas»
en Ventas y «Facturas» en Compras, cuyas pestañas no se distinguen.

**Por qué está mal.** Con varias pestañas abiertas, el nombre es lo único que las distingue. Quien pide ayuda no
sabe cómo se llama la pantalla que está viendo. WCAG 2.4.2: «Page titles help users identify and distinguish
different pages.»

**Cómo debería ser.** Un solo nombre por pantalla, declarado una vez y usado en el menú, la pestaña, el título,
la búsqueda y las indicaciones. En Compras, «Facturas de proveedor».

**Se acepta cuando.** Una prueba abre cada entrada del menú y comprueba que los tres nombres coinciden.

### 5.3 Gravedad media: flujos que se cortan

#### V-18. «Eliminar» una cuenta no funciona para nadie

**Qué pasa.** El plan de cuentas ofrece «Eliminar» en 51 de 60 cuentas. La ruta que llama
(`features/accounting/data/chart-of-accounts.service.ts:143-144`) no existe en el servidor. El dueño de la
empresa recibe «No encontramos lo que buscabas»:

![El botón, para el propietario](capturas/v18a-propietario-eliminar-cuenta.png)

*El botón, para el propietario.*

![El resultado: un 404 que parece culpa de quien lo pulsa](capturas/v18b-propietario-eliminar-cuenta-404.png)

*El resultado: un 404 que parece culpa de quien lo pulsa.*

**Por qué está mal.** Es un botón que nunca ha podido funcionar. El servidor sí sabe desactivar y bloquear una
cuenta, una a una o por lotes, y ninguna pantalla lo ofrece.

**Cómo debería ser.** «Desactivar» y «Bloquear», que es lo correcto en una cuenta con historia, y «Eliminar»
solo si nunca se usó, con el borrado seguro. Detalle en el [documento 08](08-modulo-contabilidad.md), C-04.

**Se acepta cuando.** CI compara cada llamada del cliente con las rutas del servidor y no queda ninguna sin
destino. Hoy es la única de 769.

#### V-27. «Aplicar reglas» aplica reglas que nadie puede crear

**Qué pasa.** La conciliación bancaria tiene un botón «Aplicar reglas»
(`features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:23`). El servidor
permite crear, listar y borrar reglas (`reconciliation/reconciliation.controller.ts:199`), pero ninguna pantalla
lo hace. En vivo, con el propietario: responde bien, no cambia nada y no dice nada.

![«Aplicar reglas», con cero reglas y ninguna forma de crear una](capturas/v27a-aplicar-reglas-que-nadie-puede-crear.png)

*«Aplicar reglas», con cero reglas y ninguna forma de crear una.*

**Por qué está mal.** La persona pulsa, no ve ningún efecto y no sabe si falló. En Odoo las reglas tienen su
sitio: «The reconciliation models are available by going to Accounting --> Configuration --> Banks:
Reconciliation Models.»

**Cómo debería ser.** Tesorería › Reglas de conciliación. El botón enlaza allí cuando no hay ninguna, y cuando
las hay dice cuántas líneas concilió.

**Se acepta cuando.** Se crea una regla, se aplica y la pantalla dice el resultado.

#### V-29. Funciones sin puerta y puertas sin función

**Qué pasa.** El cliente usa 749 de las 939 rutas del servidor. Parte de las otras son para integraciones, pero
hay trabajo terminado que nadie puede alcanzar. El caso más claro son las **transferencias entre cuentas
propias**: el servidor las registra con comisión, cambio de moneda y contraseña
(`treasury/treasury.controller.ts:195-209`), y la pantalla las lista sin ofrecer cómo hacer una:

![«No hay transferencias registradas», y ningún botón para registrar la primera](capturas/v29c-transferencias-que-nadie-puede-registrar.png)

*«No hay transferencias registradas», y ningún botón para registrar la primera.*

| Función terminada en el servidor | Qué falta en la pantalla |
|---|---|
| Transferir entre cuentas propias | El formulario |
| Importar asientos ([v29a](capturas/v29a-importar-asientos-sin-entrada-de-menu.png)) y exportar datos ([v29b](capturas/v29b-exportaciones-sin-entrada-de-menu.png)) | La pantalla existe; ningún menú ni enlace lleva a ella |
| Contingencia fiscal, seis rutas (`einvoicing/fiscal-contingency.controller.ts`) **[PC]** | Todo: activarla, ver su estado y cerrarla |
| Anular rangos de e-NCF y aprobar comercialmente un e-CF recibido **[PC]** | El botón |
| Operaciones entre empresas del grupo | Las cuatro acciones |
| Adjuntar archivos a un asiento | El bloque de adjuntos |
| Oportunidades comerciales, ubicaciones de almacén y grupos de clientes | La pantalla |

Lo contrario también ocurre. En las solicitudes de cotización, el botón dice «Enviar a los proveedores», el
aviso dice «enviada» y no sale nada: solo cambia el estado (`procurement/rfqs.service.ts:148-156`). Las órdenes
y las cotizaciones, que hacen lo mismo, sí dicen la verdad: «Marcar como enviada».

![«Solicitud enviada»: ningún proveedor recibió nada](capturas/v29d-solicitud-enviada-que-no-se-envia.png)

*«Solicitud enviada»: ningún proveedor recibió nada.*

**Por qué está mal.** Lo primero es inversión perdida: está hecho, probado y nadie lo usa. Lo segundo es peor:
quien compra espera respuestas de proveedores que no saben que se les preguntó.

**Cómo debería ser.** Cada función del servidor tiene pantalla, o consta como «solo integración». Y un botón
dice exactamente lo que hace. Mientras no exista el envío: «Marcar como enviada».

**Se acepta cuando.** Un informe automático lista las rutas sin uso y cada una tiene su motivo.

#### V-33. Las indicaciones mandan a sitios que no existen

**Qué pasa.** 57 mensajes dicen «ve a Ajustes › …». **26 nombran una sección que no existe**: «Contabilidad» y
«Facturación» (ocho cada una), «Impuestos» (cuatro), «Finanzas» (dos) y otras cuatro.

![El mensaje: «configura la cuenta… en Ajustes › Finanzas»](capturas/v33a-indicacion-ajustes-finanzas.png)

*El mensaje: «configura la cuenta… en Ajustes › Finanzas».*

![Y al buscarla: «Nada coincide con «Finanzas»»](capturas/v33b-configuracion-no-tiene-finanzas.png)

*Y al buscarla: «Nada coincide con «Finanzas»».*

**Por qué está mal.** Son mensajes que aparecen cuando algo está bloqueado. La persona hace lo que se le pide y
no llega a ninguna parte.

**Cómo debería ser.** La indicación es un **enlace**, no un texto: el mensaje lleva el identificador de la
sección y la pantalla escribe su nombre actual. Los identificadores ya existen en el registro
(`features/settings/shell/settings-registry.ts`).

**Se acepta cuando.** Ningún mensaje nombra una sección escrita a mano, y CI falla si el identificador no
existe.

#### V-34. Avisos con un botón que no lleva a ninguna parte

**Estado: CORREGIDO** en `2341f716` ([registro](10-registro-de-correcciones.md#v-34-avisos-con-un-botón-que-no-lleva-a-ninguna-parte)). El servidor nombra 66 destinos y los 66 abren.

**Qué pasa.** Inicio avisa «1 producto(s) agotados» y ofrece «Revisar». Al pulsarlo no ocurre nada:

![«Revisar» no hace nada: el servidor manda una dirección que el cliente no conoce](capturas/v34a-revisar-agotados-no-hace-nada.png)

*«Revisar» no hace nada: el servidor manda una dirección que el cliente no conoce.*

De las 101 direcciones que el servidor envía al cliente, tres están rotas, en cuatro sitios: esta
(`dashboard/dashboard-charts.service.ts:376` y `:384`), la de un asiento que espera aprobación
(`workflows/workflow-approval.source.ts:18`), que abre «Página no encontrada», y la de los flujos de trabajo
(`workflow-engine/events/workflow-event.catalogue.ts:246`). Detalle en el [documento
08](08-modulo-contabilidad.md).

**Por qué está mal.** El servidor escribe a mano direcciones que son del cliente. Nadie se entera cuando una
cambia.

**Cómo debería ser.** El servidor envía **qué** es (tipo e identificador), y el cliente decide **a dónde** ir,
desde un catálogo compartido. El aviso de agotados abre las existencias, ya filtradas.

**Se acepta cuando.** Una prueba recorre todos los avisos y enlaces que puede generar el servidor y todos abren.

### 5.4 Gravedad media: lo que la pantalla responde

#### V-21. Inicio pide lo que la persona no puede ver

**Estado: CORREGIDO** en `fb53d49b` ([registro](10-registro-de-correcciones.md#v-21-y-v-12-inicio-pide-lo-que-la-persona-no-puede-ver-repite-y-acumula)).

**Qué pasa.** Todo el tablero ejecutivo exige `dashboard:view` (`dashboard/dashboard.controller.ts:54-139`), y
la pantalla lo pide sin comprobarlo. El Contador de fábrica recibe más de doce rechazos al entrar, y la pantalla
los cuenta de tres maneras, una de ellas falsa:

![El mismo rechazo, tres respuestas: tarjetas que cargan para siempre, «no hay presupuesto» y «no se pudo cargar»](capturas/v21a-contador-indicadores-sin-permiso.png)

*El mismo rechazo, tres respuestas: tarjetas que cargan para siempre, «no hay presupuesto» y «no se pudo
cargar».*

**Por qué está mal.** «No hay presupuesto definido para este período» no es cierto: lo que no hay es permiso. Es
la primera pantalla del día y empieza mintiendo.

**Cómo debería ser.** Inicio se compone con lo que la persona puede ver. Lo que no puede ver no se pide ni se
dibuja.

**Se acepta cuando.** Ningún rol recibe un rechazo al abrir Inicio.

#### V-22. Un error se muestra como «no hay datos», o como la palabra «true»

**Estado: CORREGIDO** en `aeeb2607` ([registro](10-registro-de-correcciones.md#v-22-un-error-se-muestra-como-no-hay-datos)).

**Qué pasa.** Cuando falla una carga, cuatro listas de Compras escriben «true» en el lugar del mensaje: pasan un
sí o un no donde el marco espera un texto (`features/purchasing/rfqs/rfqs.page.html:6` y otras tres).

![Costos de importación sin permiso de almacén: el error dice «true»](capturas/v20c-compras-costos-de-importacion-dice-true.png)

*Costos de importación sin permiso de almacén: el error dice «true».*

Es el caso visible de algo más ancho. 231 sitios del cliente convierten un fallo en «vacío»: 112 vacían la lista
y 91 devuelven un valor vacío. Es un máximo: algunos avisan por otra vía. Y tras un «no tienes permiso» se
ofrece «Reintentar», que nunca servirá.

**Por qué está mal.** «No hay facturas» y «no pude leer las facturas» llevan a decisiones opuestas. Carbon
distingue los dos vacíos y para el de permisos pide «Suggest steps or process to request access».

**Cómo debería ser.** El marco de las listas tiene cuatro estados: cargando, vacío, **sin permiso** y **falló**.
La pantalla le pasa el error tal cual y el marco decide qué escribir.

**Se acepta cuando.** Con la red cortada, ninguna pantalla dice que no hay datos.

#### V-23. El compilador no revisa las plantillas

**Estado: CORREGIDO** en `aeeb2607` ([registro](10-registro-de-correcciones.md#v-23-el-compilador-no-revisa-las-plantillas)).

**Qué pasa.** `strictTemplates` está apagado (`apps/core/client-web/tsconfig.json:32`). Por eso «true» llegó a
la pantalla sin que nadie lo viera. Otro caso: la barra de estado nunca muestra la moneda, porque lee un campo
que se llama de otra forma (`layout/status-bar/status-bar.component.html:16`). Su prueba pasa porque el dato de
prueba inventa ese mismo campo (`layout/status-bar/status-bar.component.spec.ts:20`).

**Por qué está mal.** Es la red de seguridad más barata que tiene Angular, y está desactivada. Encenderla da
**solo 37 errores** y tarda 28 segundos, muy poco para un cliente de este tamaño.

**Cómo debería ser.** Corregir los 37 y dejarla encendida en CI. La documentación de Angular: «Strict mode is a
superset of full mode, and is accessed by setting the `strictTemplates` flag to true.»

**Se acepta cuando.** CI compila el cliente con la opción encendida.

#### V-32. El diálogo de emitir queda debajo del menú

**Estado: CORREGIDO** en `aeeb2607` ([registro](10-registro-de-correcciones.md#v-32-y-v-24-el-diálogo-de-emitir-queda-debajo-del-menú-y-el-menú-de-usuarios-se-sale)).

**Qué pasa.** Al emitir desde el detalle, el menú lateral tapa parte del diálogo: 96 de sus 1,036 px con la
ventana a 1500 px, y 174 a 1280. El foco se queda detrás, y los 44 controles que hay bajo el fondo siguen
respondiendo.

![A 1280 px, el menú tapa el diálogo que explica qué va a ocurrir al emitir](capturas/v32a-dialogo-de-emision-tapado-por-el-menu.png)

*A 1280 px, el menú tapa el diálogo que explica qué va a ocurrir al emitir.*

**Por qué está mal.** Es justo el diálogo que avisa de una acción sin vuelta atrás. La W3C pide «When a dialog
opens, focus moves to an element inside the dialog» y «Windows under a modal dialog are inert».

**La causa.** Es un diálogo hecho a mano, con la altura escrita en un número
(`features/invoices/detail/detail.page.scss:213-222`), por debajo del menú (`layout/main/main.layout.scss:234`).
El producto tiene un diálogo común que no sufre esto, y una escala de alturas que no se usó.

**Cómo debería ser.** Usar `vx-dialog` aquí y en Usuarios, donde hay otro hecho a mano. Y prohibir en CI los
números de altura escritos sueltos.

**Se acepta cuando.** No queda ningún diálogo propio, y el foco nunca sale del que está abierto.

#### V-37. La verificación de seguridad no dice qué autorizas

**Estado: CORREGIDO** en `aeeb2607` ([registro](10-registro-de-correcciones.md#v-37-la-verificación-de-seguridad-no-dice-qué-autorizas)).

**Qué pasa.** Antes de lo delicado, el producto vuelve a pedir la contraseña. Es una buena defensa y hay que
conservarla. Pero la ventana dice siempre «Acción protegida», en sus 26 usos: ver salarios, aprobar una nómina,
pagar a un proveedor o cambiar un rol
(`shared/components/password-confirm-modal/password-confirm-modal.component.html:16`).

![La misma ventana y el mismo texto para los 26 usos](capturas/v37a-la-verificacion-no-dice-que-autorizas.png)

*La misma ventana y el mismo texto para los 26 usos.*

**Por qué está mal.** Acostumbra a escribir la contraseña sin leer, que es justo lo que aprovecha un engaño.
OWASP lo pide de forma expresa: «An authorization method must permit a user to identify and acknowledge the data
that is significant to a given transaction.»

**Cómo debería ser.** La ventana nombra la acción y sus datos: «Pagar RD$ 41,192.17 desde Caja general». El
servidor ya distingue los 26 usos (`auth/enums/step-up-scope.enum.ts:8`); falta que cada uno traiga su texto.

**Se acepta cuando.** Cada verificación nombra lo que autoriza, y CI falla si a un uso le falta el texto.

### 5.5 Gravedad media: accesibilidad

#### V-15. Accesibilidad: la base es buena, y cuatro defectos se repiten

**Estado: CORREGIDO** en `d1bb50b0`, `6c5e9293`, `41c209ae` y `5df057d0` ([registro](10-registro-de-correcciones.md#v-15-accesibilidad-cuatro-defectos-que-se-repiten)). Cero fallos de axe en 209 pantallas y en los dos temas.

**Qué pasa.** Se revisaron el acceso y 24 pantallas con axe 4.10.2. El acceso no tiene ningún fallo. En el resto
hay pocos defectos distintos, y se repiten porque están en piezas comunes:

| Defecto | Dónde | Criterio |
|---|---|---|
| El botón de cerrar está dentro de la pestaña, que ya es un botón ([v15c](capturas/v15c-axe-nested-interactive.png)) | Las 24 pantallas, 252 veces. Es **un** defecto, en el marco de pestañas | 4.1.2 |
| Botones sin nombre: un lector de pantalla dice «botón» | Usuarios, 11 veces ([v15a](capturas/v15a-axe-button-name.png)) | 4.1.2 |
| Casillas sin etiqueta | Usuarios, 6 veces ([v15b](capturas/v15b-axe-label.png)) | 4.1.2 |
| Contraste en el tema oscuro: 2.26 a 1 y 2.72 a 1, y se pide 4.5 a 1 | Menú activo, enlaces de las tablas y acciones de las filas | 1.4.3 |

![Tema oscuro: la entrada activa del menú, a 2.26 a 1](capturas/v15d-tema-oscuro-contraste.png)

*Tema oscuro: la entrada activa del menú, a 2.26 a 1.*

En el tema claro, las mismas 8 pantallas no tienen ningún fallo de contraste.

**La causa del contraste.** 71 reglas de texto, en 40 archivos, usan el color de **relleno** en vez del de
texto; por ejemplo `layout/sidebar/sidebar.scss:114`. El propio producto explica por qué no se puede: «un mismo
color no puede cumplir los dos papeles» (`core/services/branding.ts:252-262`). Con el color de marca que elija
cada empresa, el problema puede aparecer también en el tema claro.

**Cómo debería ser.** Corregir las cuatro piezas comunes. En CI, axe sobre las pantallas del menú en los dos
temas, y una regla de estilo que impida usar un color de relleno como texto.

**Se acepta cuando.** axe da cero fallos en los dos temas. No basta para declarar conformidad con WCAG: axe solo
cubre una parte y dejó entre 8 y 63 casos de contraste por decidir en cada pantalla.

#### V-25. En el teléfono no se puede cerrar la sesión

**Estado: CORREGIDO** en `41c209ae` y `5df057d0` ([registro](10-registro-de-correcciones.md#v-25-en-el-teléfono-no-se-puede-cerrar-la-sesión)). Todo el armazón se usa a 320 px, también con el teclado.

**Qué pasa.** A 390 px de ancho, la barra superior mide 582. Los avisos, el tema y el menú de la cuenta quedan
fuera de la pantalla. «Cerrar sesión» y «Ajustes» solo están ahí.

![A 390 px: la barra se corta y el menú de la cuenta queda fuera](capturas/v25a-telefono-sin-menu-de-la-cuenta.png)

*A 390 px: la barra se corta y el menú de la cuenta queda fuera.*

Además, el buscador desaparece por debajo de 560 px (`layout/main/main.layout.scss:1667-1670`), y el menú
plegado conserva el foco: 15 de las 26 primeras paradas del teclado caen fuera de la pantalla. También:
[v25b](capturas/v25b-telefono-conciliacion-sin-margen.png).

**Por qué está mal.** Dejar una sesión abierta en un teléfono prestado es un problema de seguridad, no solo de
diseño. WCAG 1.4.10 admite recolocar el contenido «so long as users are still able to access the content», y
aquí no se puede.

**Lo que está bien.** Ninguna de las 12 pantallas revisadas desborda a 390 ni a 320 px: el contenido se adapta.

**Cómo debería ser.** Por debajo de 768 px, los controles de la barra van a un menú. El menú lateral plegado
sale del recorrido del teclado.

**Se acepta cuando.** A 320 px se puede cerrar sesión, cambiar de empresa y buscar, también con teclado.

### 5.6 Gravedad baja

| ID | Qué pasa | Cómo debería ser | Capturas |
|---|---|---|---|
| <a id="v-10"></a>**V-10. Entradas en el grupo equivocado** | «Reservas de existencias» y «Lotes y series» son registros de trabajo y salen bajo «Análisis». «Calidad de datos», que fusiona duplicados, también sale en Análisis. Y el «Tablero» de Tesorería está en «Bandeja» | Reservas y lotes, en Inventario › Mover. Calidad de datos, en Ajustes › Conexiones y datos. La posición de efectivo, la primera de Tesorería | [v10a](capturas/v10a-inventario-registros-bajo-analisis.png), [v10b](capturas/v10b-analisis-calidad-de-datos-y-datasheets.png) |
| <a id="v-11"></a>**V-11. Un área entera que no sirve a quien la ve** **CORREGIDO** ([registro](10-registro-de-correcciones.md#v-11-un-área-entera-que-no-sirve-a-quien-la-ve)) | «Calidad de datos» se enseña a todo el mundo (`core/modules/manifests/analisis.manifest.ts:35`). Quien solo consulta archivos ve el área «Análisis» con esa única entrada. Al abrirla lee «No tienes acceso a clientes, proveedores ni productos.» y se le ofrece «Buscar duplicados ahora» | La entrada exige lo mismo que la pantalla necesita. Un área sin ninguna entrada útil no se enseña | [v11a](capturas/v11a-lector-ve-calidad-de-datos.png), [v11b](capturas/v11b-lector-abre-calidad-de-datos.png) |
| <a id="v-12"></a>**V-12. Inicio repite y acumula** **CORREGIDO** ([registro](10-registro-de-correcciones.md#v-21-y-v-12-inicio-pide-lo-que-la-persona-no-puede-ver-repite-y-acumula)) | «Nueva factura» aparece dos veces en la misma pantalla. Debajo de los pendientes va el tablero ejecutivo completo. Es la pantalla que más llamadas hace al servidor: 24, cuando la mediana es 10 | Una vez cada acción. Los pendientes primero; las cifras, un resumen que lleva a Análisis | [v12a](capturas/v12a-inicio-la-misma-accion-dos-veces.png) |
| <a id="v-13"></a>**V-13. Un filtro que nunca encuentra a nadie** | Usuarios filtra por «Archivado» (`features/settings/user-management/user-management.page.html:19`), pero nada en el producto archiva a una persona | «Archivar» en lugar de «Eliminar», con su filtro. Va junto a [H-07](03-hallazgos-transversales-backend.md) | [v13a](capturas/v13a-usuarios-filtro-archivado-siempre-vacio.png) |
| <a id="v-14"></a>**V-14. La voz y los textos** **CORREGIDO** ([registro](10-registro-de-correcciones.md#v-14-la-voz-y-los-textos)) | El producto habla de «tú» en 764 textos y de «usted» en 9, justo en momentos delicados: «¿Está seguro que desea eliminar permanentemente al usuario». Siete mensajes del acceso con otra cuenta siguen en inglés, y «DataSheets» también. La ficha rotula «e-NCF» un comprobante tradicional B02 **[PC]**; la lista, la caja y el PDF lo hacen bien. La factura que se contabiliza al momento responde «se envió a aprobación». El estado del motor de IA puede mostrarse como un código entre corchetes (`features/settings/system/ai/ai-settings.page.ts:13`) | Una guía de voz de una página: de «tú», y con el verbo de lo que ocurrió. El rótulo del comprobante depende de su serie. Y `verify:i18n` revisa también las claves que se componen al vuelo, que hoy no ve | [v14a](capturas/v14a-eliminar-usuario-habla-de-usted.png), [v14b](capturas/v14b-ncf-rotulado-como-e-ncf.png), [v05c](capturas/v05c-es-estado-de-operacion-no-un-ajuste.png) |
| <a id="v-16"></a>**V-16. Márgenes, títulos y botones que cambian de una pantalla a otra** **CORREGIDO** ([registro](10-registro-de-correcciones.md#v-16-márgenes-títulos-y-botones-que-cambian-de-una-pantalla-a-otra)) | El margen es de 24 px en 70 de las 88 pantallas y de 0 en siete. El título mide 24, 20 o 30 px. La acción principal está arriba a la derecha en 47, y en otros tres sitios en 17. Tres pantallas de Compras tienen el formulario de alta siempre abierto encima de la lista. Y la ficha de la factura de proveedor sale sin márgenes, porque seis de sus clases no existen en ninguna hoja de estilos | Todas las pantallas usan uno de los armazones comunes (lista, documento, bandeja o informe). CI falla si una plantilla usa una clase que nadie define | [v16a](capturas/v16a-seis-pantallas-tres-margenes.png), [v16b](capturas/v16b-alta-lista-y-documento-en-una-pantalla.png), [v16c](capturas/v16c-ficha-sin-margenes.png) |
| <a id="v-17"></a>**V-17. El tablero de cada persona vive en el navegador** **CORREGIDO** ([registro](10-registro-de-correcciones.md#v-17-el-tablero-de-cada-persona-vive-en-el-navegador)) | La disposición se guarda en el equipo, sin distinguir persona ni empresa (`core/services/dashboard.ts:220`). Quien entra después en el mismo equipo la hereda, y al cambiar de equipo se pierde | En la cuenta de la persona, por empresa. Así lo hace Business Central: «The adjustments outlined in this article are applied universally across all your devices and browsers.» | Medido en vivo |
| <a id="v-24"></a>**V-24. El menú de Usuarios se sale de la ventana** **CORREGIDO** ([registro](10-registro-de-correcciones.md)) | Pierde 25 px por la derecha a 1500 px de ancho. Es un menú propio (`features/settings/user-management/user-management.page.ts:612`), no el común, que sí se recoloca | El menú común. Es el mismo caso que los diálogos hechos a mano ([V-32](#v-32-el-diálogo-de-emitir-queda-debajo-del-menú)) | [v06q](capturas/v06q-usuarios-solo-lectura-y-menu.png) |
| <a id="v-36"></a>**V-36. Al llegar a 12 pestañas, la pantalla y la dirección se contradicen** **CORREGIDO** ([registro](10-registro-de-correcciones.md)) | El producto avisa del límite, pero la dirección y el menú nombran ya la pantalla que no se abrió. Y «Cerrar todas» deja abiertas las que tienen cambios, sin decirlo (`core/tabs/tab-state.service.ts:397-428`) | La dirección vuelve a la pestaña activa. El aviso ofrece cerrar la más antigua sin cambios. Y «Cerrar todas» dice cuántas quedan abiertas y por qué | [v36a](capturas/v36a-limite-de-pestanas.png) |

## 6. Los flujos de punta a punta

Doce tareas que hace una empresa cualquiera. **Completo** quiere decir que se llega al final con lo que hay en
pantalla. **Con cortes**, que se llega dando un rodeo o con ayuda. **Se rompe**, que la persona a la que le toca
no puede terminarlo, o que el resultado no es el que promete.

| Flujo | Resultado | Qué lo corta o qué hay que mejorar | Cómo se comprobó |
|---|---|---|---|
| **1. Vender a crédito**: cotización, factura, emisión y cobro | **Completo** | Emitir desde el formulario no preguntaba (V-31, corregido), el diálogo de emitir quedaba tapado (V-32, corregido) y el cobro enseñaba otra cifra (V-35, corregido) | En vivo, entero |
| **2. Vender en la caja**: abrir turno, vender, cobrar y cuadrar | **Completo** | De los roles de fábrica, solo Administrador puede abrirla (V-19). El cierre enseña el efectivo esperado antes de contar | En vivo, entero, con el propietario |
| **3. Comprar**: requisición, aprobación, orden, recepción, factura y pago | **Completo** | «Aprobar» se ofrece a quien pidió la compra (V-06). La fila de la factura ignoraba lo escrito (V-35, corregido). «Solicitud enviada» no envía nada (V-29) | En vivo, entero, con dos personas |
| **4. Mover mercancía** entre almacenes | **Se rompe** para almacén | Las dos listas de almacenes le llegan vacías (V-20) | En vivo, con el rol de almacén |
| **5. Conciliar el banco** | Con cortes | «Aplicar reglas» sin reglas posibles (V-27). Cerrar, reabrir y deshacer se ejecutaban al pulsar (V-31, corregido) | En vivo y en el código |
| **6. Cerrar el mes** | **Se rompe** | Una de las dos puertas cierra con facturas sin aprobar (V-28) | En vivo: se cerró enero con una pendiente |
| **7. Pagar la nómina**: empleado, cálculo, aprobación y pago | **Se rompe** para quien la paga | No puede elegir la cuenta (V-20). Con dos administradores sí se completa, y con contraseña en cada paso | En vivo, entero, con dos personas |
| **8. Aprobar un documento** | Con cortes | Hay dos bandejas (V-03), y el enlace de un asiento abría «Página no encontrada» (V-34, corregido) | En vivo y en el código |
| **9. Cambiar el diseño de la factura** | **Se rompe** | No existe, y la pantalla que se llama «Plantillas» hace creer que sí (V-01) | En vivo |
| **10. Dar acceso a una persona** | Con cortes | Hay que componer el rol entre 169 permisos (V-19). Y quitar a alguien falla en cuanto tiene una sola notificación ([H-07](03-hallazgos-transversales-backend.md#3-h-07-eliminar-usuario-mezcla-dos-responsabilidades-de-dueños-distintos-alta-pc)) | En vivo, sin enviar la invitación por correo |
| **11. Resolver un aviso de Inicio** | Con cortes; **corregido** | «Revisar» los agotados no hacía nada (V-34) | En vivo |
| **12. Seguir una indicación** del tipo «ve a Ajustes › …» | **Se rompe** | 26 de 57 nombran una sección que no existe (V-33) | En el código, y una de ellas en vivo |

![La caja, con su propio cierre: ventas, forma de pago, fondo, efectivo contado y diferencia cero](capturas/v19d-la-caja-cuadra-el-turno.png)

*La caja, con su propio cierre: ventas, forma de pago, fondo, efectivo contado y diferencia cero.*

Tres lecturas:

- **El camino principal está bien construido.** Vender, cobrar, comprar y pagar encadenan sus pasos solos: cada documento
  ofrece el siguiente y llega con los datos puestos. Es lo más difícil de hacer, y está hecho.
- **Lo que se rompe es casi siempre el acceso, no el cálculo.** Los flujos 4 y 7 funcionan para el propietario y fallan
  para la persona a la que le toca el trabajo. Por eso no se ve en una demostración hecha con el administrador.
- **Lo demás promete algo que no hace:** las plantillas, las reglas de conciliación, el aviso de agotados y las
  indicaciones.

**Cómo debería comprobarse.** Estos doce flujos, automatizados, cada uno con la persona que lo hace y no con el
administrador. Sobre el cierre de la caja: Odoo también enseña lo esperado al cerrar. Contar a ciegas, y ver
después la diferencia, es un control más fuerte; conviene ofrecerlo como opción de la empresa.

## 7. Arquitectura de la información propuesta

**Veredicto sobre la de hoy: a medias.** La base es buena: ocho áreas reconocibles y un registro único de
Ajustes. Lo que falla es el criterio. Las áreas se agrupan por clase de pantalla y no por tarea, y lo que no
tenía sitio claro acabó en «Mi trabajo», en «Usuarios y acceso» o en Contabilidad.

### 7.1 Las reglas

1. **Un sitio por tarea.** Si algo se puede hacer en dos lugares, uno es un enlace al otro.
2. **En el área, lo de cada día. En Ajustes, lo que se decide una vez o comparten varias áreas.**
3. **Lo personal, aparte de lo de la empresa.** Todo lo que hay en «Mi trabajo» habla de quien ha entrado.
4. **Un nombre por pantalla**, el mismo en el menú, la pestaña, el título y las indicaciones.
5. **El menú sigue el orden del trabajo**, no el orden en que se construyó.
6. **Dos oficios, dos grupos.** Abastecer y pagar no los hace la misma persona, y no deben dar el mismo permiso.
7. **Lo que no te sirve no se enseña.** Ni un área sin entradas útiles, ni una función que tu país o tu plan no tienen.
8. **Las direcciones de hoy siguen funcionando.**

### 7.2 Las áreas

![Las áreas propuestas. En verde, lo que cambia; Contabilidad, con 18 entradas, se detalla en el documento 08](capturas/v00b-las-areas-propuestas.png)

*Las áreas propuestas. En verde, lo que cambia; Contabilidad, con 18 entradas, se detalla en el documento 08.*

| Área | Entradas | Cambia |
|---|---:|---|
| Mi trabajo | 3 | Solo lo personal: Inicio, Bandeja y Mis volantes |
| Ventas | 9 | Grupos Vender, Cobrar y Catálogos |
| Compras | 12 | Abastecer y Pagar, en el orden del proceso |
| Inventario | 11 | Reservas y lotes salen de «Análisis» |
| Tesorería | 8 | Entran transferencias, reglas de conciliación y cuentas bancarias |
| Contabilidad | 18 | De 32 a 18, por tarea ([c32b](capturas/c32b-el-menu-propuesto.png)) |
| Activos fijos | 5 | Nueva: sale de Contabilidad |
| Impuestos | 6 | Nueva: reúne lo que hoy está en Contabilidad y en Ajustes |
| RR.HH. y nómina | 5 | Sin lo personal |
| Análisis | 6 | Solo consulta |
| Archivos | 1 | Nueva: el repositorio, sin plantillas |

Son once áreas en lugar de ocho, pero cada persona ve solo las de su oficio. Un contador, por ejemplo, vería Mi
trabajo, Contabilidad, Activos fijos e Impuestos.

### 7.3 Los ajustes

![Ajustes: cinco grupos hoy, nueve propuestos, cada uno con el nombre de lo que gobierna](capturas/v00c-ajustes-de-hoy-y-propuestos.png)

*Ajustes: cinco grupos hoy, nueve propuestos, cada uno con el nombre de lo que gobierna.*

### 7.4 Qué cambia, en números

| De las 117 entradas de hoy | Cuántas |
|---|---:|
| Se quedan como están | 71 |
| Solo cambian de nombre | 14 |
| Cambian de sitio | 27 |
| Se integran en otra | 5 |
| **Funciones que se pierden** | **0** |
| Entradas nuevas, para trabajo que ya existe o se propone aquí | 6 |

El destino de cada una, con su motivo, está en el [mapa del producto](evidencias/mapa-del-producto.md).

### 7.5 Cómo se cambia sin romper nada

1. **Primero los nombres, luego los sitios.** Son dos entregas: así se sabe qué confunde y qué ayuda.
2. **Las direcciones viejas quedan como alias.** Las usan los favoritos, las pestañas guardadas, los avisos y los correos
   ya enviados.
3. **Los permisos se migran por equivalencia.** Nadie pierde ni gana acceso el día del cambio.
4. **El buscador entiende los nombres antiguos** y responde con el nuevo: «Multilibros» lleva a «Libros paralelos».
5. **La primera vez, la pantalla dice de dónde viene.** Una línea que se cierra, no un recorrido guiado.

### 7.6 Cómo se comprueba, antes de construir

Ocho tareas, hechas por personas que no conocen el menú, sobre el esquema en papel (una prueba de árbol) y otra
vez con el producto:

| Tarea | Hoy | Con la propuesta |
|---|---|---|
| Cambiar lo que dice el pie de la factura | No se puede | Ajustes › Documentos y envío › Diseño de documentos |
| Ver todo lo que espera mi decisión | Dos listas | Mi trabajo › Bandeja |
| Saber quién aprueba una factura de RD$ 200,000 | Tres sitios, y ninguno lo dice entero | Ajustes › Aprobaciones y automatización |
| Dar acceso a una persona para la caja | Componer un rol entre 169 permisos | Usuarios › elegir «Cajero» |
| Pasar dinero de una cuenta propia a otra | No se puede desde la pantalla | Tesorería › Transferencias entre cuentas |
| Descargar mi volante de pago | Entrar en la administración de la nómina | Mi trabajo › Mis volantes |
| Cambiar el plazo de pago que se da a los clientes | Políticas contables | Ajustes › Moneda y condiciones |
| Cerrar enero sabiendo qué falta | Dos puertas con respuestas distintas | Contabilidad › Cierre |

## 8. La competencia y los estándares

### 8.1 Los principios que hoy se rompen

Sirven también como lista de revisión para cualquier pantalla nueva:

| Principio | La pregunta que hay que hacerse | Dónde se rompe hoy |
|---|---|---|
| Un trabajo por pantalla | ¿Se puede decir qué hace en una frase, sin «y además»? | V-01, V-04, V-05, V-12, V-16 |
| Un sitio por tarea | ¿Hay otra pantalla que haga lo mismo? | V-03, V-04, V-28 |
| Un nombre por cosa | ¿El menú, la pestaña y el título dicen lo mismo? | V-09, V-14 |
| Lo que se ofrece se puede hacer | ¿Funciona para cada persona que ve el botón? | V-06, V-11, V-13, V-18, V-27, V-33, V-34 |
| Lo que se lee es lo que ocurre | ¿Lo que dice es exactamente lo que hace o lo que guarda? | V-01, V-29, V-35, V-36 |
| Lo que no tiene vuelta atrás se avisa | ¿Se dice qué va a pasar, antes? | V-31, V-32, V-37 |
| Un fallo se cuenta como un fallo | ¿Se distingue «no hay» de «no pude» y de «no puedes»? | V-21, V-22, V-26, V-30 |
| Permiso justo: ni de más ni de menos | ¿Basta este permiso para terminar? ¿Abre algo que no toca? | V-07, V-19, V-20 |

### 8.2 Cómo lo resuelve la competencia

La comparación de plantillas y archivos está en la [sección 4.3](#43-cómo-lo-resuelve-la-competencia), y la de
contabilidad, en el [documento 08](08-modulo-contabilidad.md#10-cómo-lo-hace-la-competencia). Para lo demás:

| Tema | Lo que hace la competencia | VIRTEX hoy |
|---|---|---|
| Punto de partida | Business Central parte del oficio de cada persona: «The role determines the home page» [b1] | El mismo Inicio para todos, con rechazos (V-21) |
| Roles | Odoo trae grupos por aplicación: «*Groups* are app-specific sets of permissions» [o1] | Cuatro roles para ocho áreas (V-19) |
| Leer para elegir | Business Central lo llama permiso indirecto [b2] | Hay que dar el permiso completo del otro módulo (V-20) |
| Decidir y definir | Business Central tiene dos páginas: «Requests to Approve» y «Workflow» [b3] | Dos bandejas y tres sitios para las reglas (V-03) |
| Reglas de conciliación | Odoo las tiene en la configuración de los bancos [o2] | El botón, sin la pantalla (V-27) |
| Antes de cerrar | Odoo pide que todo esté listo: «ensure that everything is accurate and up-to-date» [o3]. NetSuite tiene una [lista de tareas de cierre](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N1445226.html) (según su resumen en el buscador) | La lista existe y hay una puerta que no la mira (V-28) |
| Adjuntos | Business Central los ofrece en la mayoría de listas, fichas y documentos [b4] | Solo en dos documentos (V-29) |
| Preferencias | Business Central las aplica «universally across all your devices and browsers» [b5] | El tablero vive en un navegador (V-17) |
| Extensiones | Business Central les da su propia página, *Extension Management* [b6] | Dentro de «Usuarios y acceso» (V-05) |

**Lo que no conviene copiar.** La profundidad. En NetSuite, el diseño de los documentos está tres niveles abajo:
*Customization › Forms › Advanced PDF/HTML Templates*. Conviene copiar la separación de tareas, no el recorrido.

### 8.3 Lo que piden los estándares

| Estándar | Qué pide | Dónde no se cumple |
|---|---|---|
| WCAG 1.4.3 | Contraste de 4.5 a 1 en el texto normal | Tema oscuro (V-15) |
| WCAG 1.4.10 | Que al recolocar el contenido siga todo accesible | Barra superior en el teléfono (V-25) |
| WCAG 2.4.2 y 2.4.6 | Títulos y etiquetas que digan dónde se está | 20 de 88 pantallas (V-09) |
| WCAG 2.4.7 | Que se vea dónde está el foco | El menú plegado lo esconde (V-25) |
| WCAG 3.3.4 | «Provide ways for users to confirm, correct, or reverse important submissions.» | 31 acciones al pulsar (V-31) |
| WCAG 4.1.2 | «Give components appropriate names, roles, states, and values.» | Pestañas, y botones de Usuarios (V-15) |
| W3C, patrón de diálogo modal | El foco entra y no sale; lo de atrás queda inerte | Diálogo de emitir (V-32) |
| OWASP API4:2023 | Un tope de registros por respuesta | Clientes, proveedores, productos y otras (V-30) |
| OWASP, autorización de transacciones | Que la persona vea qué está autorizando | La ventana de la contraseña (V-37) |
| Carbon | Ocultar lo que no se puede por permiso; distinguir los vacíos; mostrar entero lo cortado | V-06, V-22, V-08 |
| Fluent 2, la guía del propio producto | Menús cortos, explicar lo desactivado y avisar de lo que se pierde: «Use them only in cases of potential loss, like unsaved changes or confirming destructive actions.» | V-08, V-06, V-31 |
| Las diez heurísticas de [Nielsen Norman Group](https://www.nngroup.com/articles/ten-usability-heuristics/) | Coherencia, prevención de errores y mensajes que ayuden a salir de ellos | V-09, V-31, V-22, V-33 |
| Angular, comprobación estricta de plantillas | Que el compilador revise lo que se dibuja | Apagada (V-23) |

## 9. Lo que está bien y hay que conservar

Una auditoría enumera fallos, y es fácil sacar de ella una idea equivocada. La base de este producto es buena, y
varias piezas están por encima de lo habitual:

**Seguridad**

- **El servidor nunca cedió.** Rechazó todas las acciones que no correspondían, con cada persona y cada pantalla.
- Vuelve a pedir la contraseña antes de lo delicado ([v06o](capturas/v06o-nomina-pide-la-contrasena.png)). En 21 de sus 26 usos, esa comprobación sirve para una sola
  acción.
- Quien calcula la nómina no la aprueba, y quien pide no se aprueba a sí mismo. La pantalla lo explica **antes** de que
  lo intentes.
- Los archivos se analizan con antivirus antes de guardarse, y los intentos de entrada están limitados.

**Antes de actuar**

- Emitir desde el detalle explica «Qué ocurrirá al emitir», qué falta y qué número se usará ([v31c](capturas/v31c-emitir-desde-el-detalle-explica.png)).
- Pagar más de lo que hay avisa del sobregiro, y aprobar una nómina dice qué contabiliza.
- El borrado seguro de clientes dice el motivo y ofrece desactivar ([v31e](capturas/v31e-borrado-seguro-de-un-cliente.png)).
- Cerrar una pestaña con cambios sin guardar pregunta.

**Para trabajar**

- Cada documento ofrece el siguiente y llega con los datos puestos: cotización, factura y cobro; requisición, orden,
  recepción, factura y pago.
- La caja es una aplicación aparte, hecha para la caja, y entra con la misma sesión.
- La barra de áreas, las pestañas, los favoritos, el buscador general y el mapa de relaciones, que avisa cuando está
  recortado.
- El menú de clic derecho declara su permiso en 67 de 68 acciones.
- El contenido se adapta a 320 px en las 12 pantallas revisadas.

**Para mantenerlo**

- Un marco común para listas, documentos y diálogos. Es lo que hace barato este plan: **la mayoría de los hallazgos se
  corrige en la pieza, no pantalla por pantalla**.
- Un registro único de Ajustes y otro de fuentes de aprobación.
- 768 de las 769 llamadas del cliente existen en el servidor.
- El tema claro no tiene fallos de contraste en las pantallas medidas, y el acceso no tiene ningún fallo de axe.

## 10. Plan por fases y controles

El orden responde a una pregunta: **¿qué engaña hoy a quien usa el producto?** Eso va primero, aunque lo que más
se vea sea el menú. El tamaño es relativo entre los propios hallazgos (P, pequeño; M, mediano; G, grande), no
una estimación de tiempo.

**Ya corregido:** V-26 (`fb026cb4`) y V-35 (`25a32100`), y desde el 22 de diciembre los que recoge [10](10-registro-de-correcciones.md).

### Fase A. Que nada engañe ni deje pasar un error

| ID | Cambio | Tamaño |
|---|---|---|
| V-28 | Una sola puerta para cerrar, con la regla en el servidor (es C-11) | M |
| V-31 | Tres niveles de aviso, declarados por ruta | M |
| V-06 | Permiso por pantalla en el marco común, y solo lectura | G |
| V-32, V-37 | El diálogo común al emitir. La verificación dice qué autoriza | P |
| V-21, V-22 | Cuatro estados en las listas. Inicio, según lo que cada persona puede ver | M |
| V-23 | Encender la comprobación estricta: 37 errores | P |
| V-33, V-34 | Indicaciones y avisos por identificador, no por texto | M |
| V-18 | Quitar «Eliminar» de las cuentas y ofrecer «Desactivar» | P |
| V-25 | Un menú de cuenta que se alcance en el teléfono | M |
| V-01, paso 0 | Quitar la vista «Plantillas» y su etiqueta, que no hacen nada | P |
| V-29, primer paso | «Marcar como enviada» en las solicitudes de cotización | P |

### Fase B. Que cada persona pueda hacer su trabajo

| ID | Cambio | Tamaño |
|---|---|---|
| V-20 | Listas reducidas para elegir, con el permiso de quien elige | G |
| V-19 | Un rol de fábrica por oficio, con su prueba | M |
| V-07 | Un permiso de lectura por documento | M |
| V-27, V-29 | Pantallas para lo que el servidor ya hace: reglas, transferencias, importar, exportar y contingencia **[PC]** | G |

### Fase C. Que aguante el volumen

| ID | Cambio | Tamaño |
|---|---|---|
| V-30 | Páginas, buscador y total en todas las listas, y un tope en todas las rutas | G |

### Fase D. Que cada cosa esté en su sitio

| ID | Cambio | Tamaño |
|---|---|---|
| V-09 | Un nombre por pantalla: es el primer paso y no mueve nada | P |
| V-02, V-05, V-10, V-11, V-12 | Mover lo que está en el área de otro | M |
| V-04, V-08 | Impuestos y Activos fijos como áreas. Ajustes en nueve grupos | M |
| V-03 | Una bandeja y un solo sitio para las reglas | G |
| V-17 | El tablero, en la cuenta de la persona | P |

### Fase E. Diseño de documentos

| ID | Cambio | Tamaño |
|---|---|---|
| V-01 | La pantalla de la [sección 4.4](#44-cómo-debería-ser). Antes: congelar los datos del emisor (H-03) y endurecer el renderizador (H-04) | G |

**En paralelo, desde el principio:** V-13, V-14, V-15, V-16, V-24 y V-36. Son arreglos pequeños, y casi todos se
hacen en una pieza común.

### Controles de CI

Sin un control, cada defecto de esta lista vuelve. Cada uno empieza con la cifra de hoy, que solo puede bajar:

| Control | Qué impide | Partida |
|---|---|---|
| Cada acción visible comprueba el mismo permiso que su ruta | V-06 | **0 fuera de Contabilidad: en marcha** (166 en 57 pantallas). `npm run verify:screen-permissions` |
| El permiso con el que se abre una pantalla basta para leerla | V-20 | 54 pantallas |
| Cada rol de fábrica abre todo su menú sin un rechazo | V-19, V-21 | 8 casos |
| Las acciones con consecuencias declaran su nivel de aviso | V-31 | **0 fuera de Contabilidad: en marcha** (31). `npm run verify:consequences` |
| Toda ruta de lista tiene tope y devuelve el total | V-30 | 14 rutas, como mínimo |
| Las indicaciones usan el identificador de la sección | V-33 | 26 de 57 |
| Toda dirección que envía el servidor existe en el cliente | V-34 | **0: en marcha** (3 de 101). `npm run verify:destinations` |
| Toda llamada del cliente existe en el servidor | V-18 | 1 de 769 |
| Toda ruta del servidor tiene pantalla, o un motivo para no tenerla | V-29 | 190 de 939 |
| `strictTemplates` | V-22, V-23 | **0: en marcha** (37) |
| Menú, pestaña y título usan la misma clave | V-09 | 20 de 88 |
| axe en los dos temas, y ningún color de relleno usado como texto | V-15 | **0: en marcha** (71 reglas). `npm run verify:screens` y `npm run lint:contrast` |
| Ninguna altura de capa escrita a mano | V-32, V-24 | **0: en marcha** (32, en 19 archivos) |
| Cada uso de la verificación tiene su texto | V-37 | **0: en marcha** (26 sin texto) |
| Las claves de traducción que se componen se comprueban contra su tipo | V-14 | **0: en marcha** (94 prefijos sin comprobar) |
| Toda clase de una plantilla existe en una hoja de estilos | V-16 | **0: en marcha** (161 clases, 557 usos). `npm run verify:style-classes` |
| El armazón se usa entero a 320 px, con el dedo y con el teclado, y ninguna pantalla se corta | V-25 | **0: en marcha**. `npm run verify:phone` y `npm run verify:screens` |
| Las filas de un formulario siguen a su línea | V-35 | **0: ya está en marcha** |

## 11. Límites

**De la prueba**

- Datos sintéticos, un servidor de desarrollo y una persona a la vez.
- República Dominicana y en español. Los demás mercados no se recorrieron.
- Ninguna empresa de prueba tiene certificado de firma: no se emitieron comprobantes electrónicos, solo tradicionales.
- No se enviaron correos. Dar acceso a una persona se revisó hasta el momento de invitarla.
- Las indicaciones de Ajustes (V-33) se contaron en el código. En vivo se comprobó una: casi todas salen solo cuando algo
  falla.
- Las 31 acciones de V-31 se leyeron en el código. En vivo se confirmaron dos: borrar un régimen creado para la prueba y
  emitir desde el formulario. En la segunda se le indicó a la pantalla que la empresa ya podía emitir, y la petición se
  cortó en el navegador: no se emitió nada.
- En los flujos se completaron el pago a proveedor y la recepción, pero la corrección V-35 se probó en ellos con la prueba
  automática, no en vivo.
- El rol de nómina lo ajustó el propietario durante la prueba, para comprobar qué permiso faltaba.
- La caja se abrió bajo la misma dirección que el producto, como en producción.
- Los selectores de mes salen en inglés porque el navegador de prueba está en inglés. No es un defecto.
- **Nadie ajeno al proyecto ha hecho las tareas de la [sección 7.6](#76-cómo-se-comprueba-antes-de-construir).** La
  arquitectura propuesta es una hipótesis razonada hasta que se prueben.

**De la accesibilidad.** axe cubre solo una parte de las WCAG. No se probó con un lector de pantalla ni con
personas que lo usen a diario.

**De la competencia.** Se leyó su documentación; no se usaron sus productos. Odoo, Business Central y ERPNext se
citan desde copias guardadas aquí. NetSuite, Zoho Books, QuickBooks, SAP y Nielsen Norman Group, desde el
resumen del buscador, porque sus páginas no se pueden abrir desde este entorno. Lo de Xero es de segunda mano.
Están en la [lista de fuentes por descargar](../../plataforma/fuentes-por-descargar.md).

**Hipótesis que resultaron falsas**, y por eso no están en la lista de hallazgos:

| Se sospechó que… | Se comprobó que… |
|---|---|
| Muchas acciones existen solo en el clic derecho | Son tres: revertir un asiento, eliminar una categoría de activo y anular un cobro. Las tres preguntan |
| La nómina se quedaba cargando para la segunda persona | Esperaba la contraseña: leer salarios la pide |
| La caja debía ocultar el efectivo esperado | Odoo también lo enseña. Es una mejora posible, no un defecto |
| Tres pantallas estaban huérfanas (avisos, buscador y mapa) | Se abren desde la barra superior o desde cada documento |

**[PC]: qué debe confirmar un contador público autorizado o un abogado local**

1. El rótulo de los comprobantes tradicionales en la ficha (V-14).
2. Qué funciones de contingencia y de anulación de rangos debe ofrecer la pantalla (V-29).
3. Quién puede desactivar un certificado de firma, y con qué constancia (V-31).

## 12. Fuentes

Las de licencia abierta están guardadas en [`evidencias/fuentes/`](evidencias/fuentes/), con su licencia.

**Business Central** ([documentación oficial](https://github.com/MicrosoftDocs/dynamics365smb-docs), CC BY 4.0)

- [b1] [`ui-change-basic-settings`](evidencias/fuentes/business-central/ui-change-basic-settings.md), línea 22, y
  [`admin-users-profiles-roles`](evidencias/fuentes/business-central/admin-users-profiles-roles.md)
- [b2] [`ui-define-granular-permissions`](evidencias/fuentes/business-central/ui-define-granular-permissions.md)
- [b3] [`across-how-use-approval-workflows`](evidencias/fuentes/business-central/across-how-use-approval-workflows.md) y
  [`across-set-up-workflows`](evidencias/fuentes/business-central/across-set-up-workflows.md)
- [b4] [`ui-how-add-link-to-record`](evidencias/fuentes/business-central/ui-how-add-link-to-record.md)
- [b5] [`ui-personalization-user`](evidencias/fuentes/business-central/ui-personalization-user.md)
- [b6] [`ui-extensions`](evidencias/fuentes/business-central/ui-extensions.md)
- Plantillas: [`ui-manage-report-layouts`](evidencias/fuentes/business-central/ui-manage-report-layouts.md) y
  [`ui-get-started-layouts`](evidencias/fuentes/business-central/ui-get-started-layouts.md)

**Odoo 18** ([documentación oficial](https://github.com/odoo/documentation/tree/18.0), CC BY-SA 4.0)

- [o1] [`general/users/access_rights`](evidencias/fuentes/odoo-18/content_applications_general_users_access_rights.rst)
- [o2] [`accounting/bank/reconciliation_models`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_bank_reconciliation_models.rst)
- [o3] [`accounting/reporting/year_end`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_reporting_year_end.rst)
- Plantillas y archivos: [`studio/pdf_reports`](evidencias/fuentes/odoo-18/content_applications_studio_pdf_reports.rst),
  [`general/companies`](evidencias/fuentes/odoo-18/content_applications_general_companies.rst) y
  [`productivity/documents`](evidencias/fuentes/odoo-18/content_applications_productivity_documents.rst)
- Cierre de la caja: [`sales/point_of_sale`](evidencias/fuentes/odoo-18/content_applications_sales_point_of_sale.rst)

**ERPNext y Frappe** ([código](https://github.com/frappe/frappe/tree/develop), MIT)

- [Los tipos de documento de impresión y archivos](evidencias/fuentes/frappe/)

**Guías de diseño y accesibilidad**

- Carbon (Apache 2.0): [estados desactivados](evidencias/fuentes/carbon/patterns_disabled-states_index.mdx),
  [estados vacíos](evidencias/fuentes/carbon/patterns_empty-states-pattern_index.mdx),
  [contenido cortado](evidencias/fuentes/carbon/patterns_overflow-content_index.mdx) y
  [diálogos](evidencias/fuentes/carbon/components_modal_usage.mdx)
- Fluent 2, en el repositorio: [navegación](../../fluent2/components/web/react/core/nav/usage.md),
  [botones](../../fluent2/components/web/react/core/button/usage.md) y
  [diálogos](../../fluent2/components/web/react/core/dialog/usage.md)
- W3C: [criterios de las WCAG](evidencias/fuentes/w3c-wcag/) y
  [patrón de diálogo modal](evidencias/fuentes/w3c-aria-practices/dialog-modal-pattern.html)

**Seguridad e ingeniería**

- OWASP: [consumo de recursos sin límite](evidencias/fuentes/owasp-api-security/0xa4-unrestricted-resource-consumption.md),
  y [autorización de transacciones](evidencias/fuentes/owasp/Transaction_Authorization_Cheat_Sheet.md), línea 31
- Angular 20: [comprobación de plantillas](evidencias/fuentes/angular/template-typecheck.20.3.x.md)

**Búsquedas.** Cada consulta, con lo que devolvió, está en el [registro de
búsquedas](evidencias/busquedas-web.md).