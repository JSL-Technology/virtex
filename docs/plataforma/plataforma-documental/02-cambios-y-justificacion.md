# Plataforma documental — qué cambia de la propuesta y por qué

**Fecha:** 2026-12-28 · **Estado:** propuesta (`planned`) · **Decisión:** [ADR-0048](../../arquitectura/adr/0048-plataforma-documental.md) (propuesta)

- La propuesta original, palabra por palabra: [00-propuesta-original.txt](00-propuesta-original.txt).
- La propuesta con estos cambios en su sitio: [01-propuesta-corregida.md](01-propuesta-corregida.md).
- El análisis (qué hay hoy, competencia, pros y contras, cómo funcionaría): [03-analisis-inicial.md](03-analisis-inicial.md).

## Respuesta corta

**El problema es real y la propuesta va bien encaminada: se mantiene su idea central y casi todo su contenido.** Cambian 18 puntos y se agregan 10 piezas. El tiempo y el dinero no fueron criterio. Cada cambio tiene al menos
una de estas razones:

- contradice una decisión ya aceptada en VIRTEX;
- crea un riesgo de seguridad, fiscal o legal;
- no coincide con lo que ya hay en el código;
- la propia propuesta lo exige;
- una dependencia obliga a otro orden.

Lo más importante que la propuesta no vio: **el defecto de hoy no está en las plantillas, está en los datos.** VIRTEX tiene una sola plantilla de factura y aun así una factura emitida cambia, porque lee la dirección de la empresa de hoy.
Con versiones de plantillas y sin esa corrección, seguiría cambiando ([A1](#a1)).

## La nota

**8 sobre 10.** Como visión de una plataforma documental merece un 9; como especificación para VIRTEX, un 6 o un 7, porque está escrita sin conocer el sistema.

| Criterio | Nota | Por qué |
|---|---:|---|
| Entiende el problema | 10 | «Una plantilla publicada y una factura generada son dos recursos diferentes, aunque ambos tengan un archivo físico almacenado.» Es exactamente eso |
| Separa responsabilidades | 10 | Archivo, diseño, salida, generación, conservación y gobierno. Sin microservicios por moda |
| Integridad de lo emitido | 9 | Archivo final, huella, versión y manifiesto. Le falta decir que los datos de las dos partes se congelan **al emitir** ([A1](#a1)) |
| Operación | 8 | Cola, reintentos, límites, trabajos atascados, métricas |
| Seguridad | 7 | Contexto explícito y modelo de amenazas propio: lo mejor del documento. Pero propone Nunjucks, que advierte que no sirve para plantillas de usuarios ([C3](#c3)), y una ruta genérica sin permiso declarable ([C12](#c12)) |
| Está completa | 7 | Faltan los bloques fiscales obligatorios, el idioma, los correos, la caja, las entregas, el borrado de datos personales y la accesibilidad |
| Plan | 6 | Empieza por las plantillas y deja para el final lo que ya está mal ([C16](#c16)) |
| Encaja en VIRTEX | 5 | Deja abiertas tecnologías ya decididas y propone tablas y auditoría paralelas a las que hay. No es culpa suya: lo pregunta al final |

## Lo que se mantiene

Las 17 secciones, y en particular:

- los seis dominios, dentro del monolito modular;
- el catálogo, con filtros y acciones, y que una versión publicada no se edite;
- las tres maneras de crear un diseño y el asistente por pasos;
- el editor visual que nunca pisa el código que no entiende, si se decide tenerlo;
- el contexto de datos explícito y las nueve protecciones del motor;
- las pruebas automáticas de cada diseño, con comparación visual, y el manifiesto de cada versión;
- que la asignación sea automática y no admita ambigüedad;
- la cola, con sus ocho garantías, y que un fallo al generar no impida facturar;
- que el documento emitido no se regenere jamás;
- los diez principios del final.

## Los cambios

<a id="c1"></a>
### C1 · Una sección de Ajustes, no ocho entradas de menú

**Dónde:** §2. **Razón:** la propia propuesta lo pide dos párrafos después («sin convertir cada característica interna en un elemento innecesario del menú lateral»). Queda **Ajustes › Documentos y envío**, con el diseño, qué diseño usa cada
documento, las piezas comunes y la conservación. Se entra por el tipo de documento, porque la persona busca «cambiar mi factura», no «gestionar plantillas». Es lo que hacen los ocho productos comparados en la
[auditoría visual](../../auditorias/2026-12-21-auditoria-responsabilidades-modulos/09-auditoria-visual.md#4-la-pregunta-de-las-plantillas). «Flujos de trabajo» y «Ejecuciones» ya existen y son de todos los procesos.

<a id="c2"></a>
### C2 · Los nombres y las llaves de VIRTEX

**Dónde:** §5.1 y §5.2. **Razón:** [ADR-0005](../../arquitectura/adr/0005-modelo-de-tenencia.md). `organizations` y `organization_id`, no `TENANTS`, `tenant_id` y `company_id`. Dos nombres para la empresa son dos sitios donde equivocarse de empresa.

<a id="c3"></a>
### C3 · Handlebars, que ya está; Nunjucks, no

**Dónde:** §4.2. **Razón:** seguridad. La documentación de Nunjucks dice que no aísla la ejecución y que no es seguro para plantillas de usuarios ([fuente](https://mozilla.github.io/nunjucks/api.html)). Una plantilla hecha por un cliente
podría ejecutar código en el servidor, que es justo lo que §4.3 llama «innegociable». Handlebars no tiene expresiones: solo lo que se le registra. VIRTEX ya lo usa y ya le da a la factura su propio entorno. Se compila en modo
estricto (`knownHelpersOnly`), con la lista de ayudas cerrada. La salida sin escapar (`{{{ }}}`) se rechaza al validar.

<a id="c4"></a>
### C4 · Puppeteer, en su propio proceso y con el aislamiento en el contenedor

**Dónde:** §4.2, §4.3 y §14. **Razón:** el código ya usa Puppeteer, que maneja el mismo Chromium. Se mantiene la idea de separar el servicio de generación, y aquí se concreta: otro proceso de la misma imagen
([ADR-0003](../../arquitectura/adr/0003-monolito-modular.md)), como los trabajadores de hoy.

**Esto corrige también nuestro propio plan.** La auditoría del 21-12-2026 pedía quitar `--no-sandbox`. En AWS Fargate, donde se despliega VIRTEX, una tarea solo puede añadir `SYS_PTRACE`
([AWS](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.html)), y el aislamiento de Chromium en un contenedor suele necesitar más. No encontré una declaración oficial de que funcione ahí. Así que se prueba, y la
seguridad no depende de esa prueba: la tarea que genera no tiene secretos, ni acceso a la base, ni salida a la red, y su disco es de solo lectura. Si alguien rompiera el navegador, dentro no habría nada. Además, JavaScript apagado y solo
recursos incrustados.

<a id="c5"></a>
### C5 · BullMQ para los trabajos; RabbitMQ para los eventos; Kafka no

**Dónde:** §4.2, §9 y §14. **Razón:** [ADR-0022](../../arquitectura/adr/0022-rabbitmq-broker-inicial.md) y [ADR-0009](../../arquitectura/adr/0009-integracion-interna-y-outbox.md). Un trabajo no es un evento de integración. BullMQ ya da los reintentos, las prioridades, la
cancelación y el progreso que pide §9, y VIRTEX ya lleva así el correo y los informes. El trabajo se encola después de confirmar la transacción: un PDF de una factura que no llegó a existir es peor que un PDF tarde.

<a id="c6"></a>
### C6 · La seguridad por fila se exige

**Dónde:** §5.2. **Razón:** decisión aceptada y comprobada en el CI: toda tabla de una empresa la lleva.

<a id="c7"></a>
### C7 · Tres estados y tres comprobaciones

**Dónde:** §6. **Razón:** la propuesta exige que validar y probar sean obligatorios. Como estados, alguien puede dejar un diseño «En pruebas» para siempre; como condiciones para publicar, no hay manera de saltárselas. La aprobación usa el
motor de procesos que ya existe ([ADR-0031](../../arquitectura/adr/0031-un-solo-motor-de-procesos.md)).

<a id="c8"></a>
### C8 · Una lista ordenada de casos

**Dónde:** §5.1 y §7. **Razón:** la propuesta prohíbe la ambigüedad; con condiciones libres y un número de prioridad hay que detectarla, y con una lista cerrada no se puede escribir. Cuatro casos, del más concreto al más general: cliente, sucursal, empresa
y estándar. Se añade el cliente, que es el que piden las empresas que venden a cadenas.

<a id="c9"></a>
### C9 · Lo fiscal no lo decide una regla de la empresa

**Dónde:** §7. **Razón:** riesgo fiscal. En RD, una exportación tiene su propio tipo de comprobante. Si una regla suelta decide el papel mirando dónde vive el cliente, la factura puede declarar un tipo y parecer otro. Manda el tipo de
comprobante, y sus reglas son del mercado ([capítulo 07](../../arquitectura/07-localizacion.md)).

<a id="c10"></a>
### C10 · Se analiza antes de guardar

**Dónde:** §5.1 y §8.2. **Razón:** lo de VIRTEX es más estricto. La cuarentena hace falta cuando el archivo se guarda primero y se analiza después; aquí, sin veredicto limpio, no se guarda. No se usan los estados «pendiente» y «en cuarentena», que son
los que alguien olvida mirar. Se guarda lo que falta: el veredicto, la versión de las firmas y la fecha.

<a id="c11"></a>
### C11 · La auditoría que ya hay

**Dónde:** §5.2 y §8.4. **Razón:** dos pistas de auditoría que cruzar son peores que una. Las tablas nuevas se dan de alta en la que hay, sellada y con sus lecturas sensibles. En su lugar entra lo que falta de verdad: las entregas ([A6](#a6)).

<a id="c12"></a>
### C12 · Un puerto interno y la ruta de cada documento

**Dónde:** §10. **Razón:** [ADR-0007](../../arquitectura/adr/0007-autorizacion.md). Toda ruta de VIRTEX declara su permiso, y un verificador lo comprueba. Una ruta que recibe el tipo de documento en el cuerpo no puede declararlo: el recibo de nómina y la factura
pedirían lo mismo. Las rutas siguen siendo de cada documento, y lo que se comparte es el motor.

<a id="c13"></a>
### C13 · Los importes viajan con su moneda y ya redondeados

**Dónde:** §4.3. **Razón:** [ADR-0030](../../arquitectura/adr/0030-documento-emitido-inmutable-y-redondeo-unico.md). Un número sin moneda no se puede escribir bien: el peso chileno no tiene decimales y el dinar kuwaití tiene tres. El diseño no calcula.

<a id="c14"></a>
### C14 · Los objetivos de la plataforma

**Dónde:** §12. **Razón:** [ADR-0016](../../arquitectura/adr/0016-confiabilidad-y-observabilidad.md). RPO de cinco minutos y RTO de sesenta. Pedir menos solo para los archivos no protege nada, porque sin la base nadie sabe de quién son. Los cinco segundos del
PDF sencillo se quedan.

<a id="c15"></a>
### C15 · DOCX al final, y XLSX no es una plantilla

**Dónde:** §3.2 y §4.2. **Razón:** el núcleo de Docxtemplater es libre, pero los módulos de HTML, imágenes y XLSX se pagan cada año ([precios](https://docxtemplater.com/pricing)). Hoy ningún documento de VIRTEX necesita DOCX; lo necesitarán los contratos y las cartas.
Un Excel de VIRTEX es una exportación de datos: sale del servidor, no de un diseño, y deja de armarse en la pantalla.

<a id="c16"></a>
### C16 · Primero lo que ya está mal

**Dónde:** §13. **Razón:** dependencia. No se puede aceptar el HTML de un cliente antes de aislar el generador, ni prometer que lo emitido no cambia antes de congelar los datos. Ver [Cómo quedan las etapas](#cómo-quedan-las-etapas).

<a id="c17"></a>
### C17 · Lo que ya está marcado no se tira

**Dónde:** §15. **Razón:** alguien marcó esos archivos creyendo que servían. Se ofrecen como borradores.

<a id="c18"></a>
### C18 · Restos de la conversación

**Dónde:** inicio, §3, §14 y §17. Se quitan 24 pies de imágenes de otros productos, cinco contadores de citas y un botón. Tres de las cuatro preguntas finales las contesta el repositorio.

## Las adiciones

<a id="a1"></a>
### A1 · Las dos partes se guardan al emitir

**Dónde:** §11. La propuesta guarda un «snapshot autorizado» al generar el PDF. Tiene que ser antes: al emitir, en la misma transacción y en el propio documento. Si no, entre emitir e imprimir la empresa puede cambiar. Probado en vivo:
[SD-05](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-05).

<a id="a2"></a>
### A2 · Los bloques que exige la autoridad no se pueden quitar

**Dónde:** §3.3. Con un editor libre, una empresa puede borrar el QR de su factura electrónica sin saber que incumple. Los declara el mercado, el editor los enseña con candado y publicar sin ellos falla.

<a id="a3"></a>
### A3 · El idioma es del documento

**Dónde:** §3.3. La propuesta solo lo nombra como caso de prueba. Un diseño por idioma triplica el trabajo y las diferencias ([ADR-0028](../../arquitectura/adr/0028-idioma-por-pais.md)).

<a id="a4"></a>
### A4 · Los correos son una familia más

**Dónde:** §7. Hoy son 17 plantillas con otro motor. Los de seguridad no se editan: un correo de «cambia tu contraseña» que cada empresa escribe a su gusto enseña a la gente a caer en los falsos.

<a id="a5"></a>
### A5 · El tiquete de caja

**Dónde:** §10. La caja vende sin conexión. Comparte variables y bloques obligatorios, y se dibuja en la terminal.

<a id="a6"></a>
### A6 · Cada entrega queda escrita

**Dónde:** §7. Ver [SD-11](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-11).

<a id="a7"></a>
### A7 · Conservar tiene un final

**Dónde:** §8.3. El bloqueo «compliance» de S3 no lo quita nadie, y activarlo en un depósito no tiene vuelta atrás ([AWS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)). Se usa solo para comprobantes emitidos. Los datos personales tienen además
un plazo máximo **[PC]**.

<a id="a8"></a>
### A8 · Un PDF accesible y conservable

**Dónde:** §4.2. Puppeteer genera PDF etiquetado por omisión (`tagged`), pero no PDF/A. Si la ley exige formato de archivo **[PC]**, hay que convertir y validar.

<a id="a9"></a>
### A9 · Cada módulo declara su documento en un solo sitio

**Dónde:** §10. Es lo que evita repetir [SD-13](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-13): hoy añadir un documento es escribir otro generador; así, es declarar un tipo.

<a id="a10"></a>
### A10 · Los principios se comprueban

**Dónde:** §16. Una regla sin puerta dura lo que dura la memoria. Es la causa que encontraron las tres auditorías de este mes.

## Cómo quedan las etapas

| | Qué | Cierra | Depende de |
|---|---|---|---|
| 1 | Instantánea de emisor y receptor en todos los documentos que se emiten | SD-05, H-03 | — |
| 2 | Registro único de archivos, con migración de los ocho sitios | SD-12, H-05 | — |
| 3 | Módulo de generación y proceso aislado; la factura pasa por él sin cambiar de aspecto | SD-13, H-04 | — |
| 4 | Archivo final de lo emitido, entregas y conservación | SD-11 (la mitad) | 1, 2, 3 |
| 5 | Los documentos que faltan: cotización, orden, solicitud, recibo, estado de cuenta, nómina, retención | SD-11, H-06 | 4 |
| 6 | Catálogo de variables, diseños con versiones, vista previa, pruebas y publicación; migración de lo etiquetado | SD-01, V-01 | 3, 5 |
| 7 | Asignación y correos | | 6 |
| 8 | Envío masivo | | 4 |
| 9 | Editor visual | | 6 y la [decisión 1](03-analisis-inicial.md#7-la-decisión-que-necesito-de-ti) |
| 10 | DOCX, para cartas y contratos | | 6 |

> El [encargo del 28-12-2026](04-encargo-de-construccion.txt) pide las diez, con los dos editores, y añade la firma, el sellado de tiempo y la conservación completa. La tabla dice en qué orden.

Las etapas 1 a 5 son el **Bloque 6**, que ya estaba en la cola. Corrigen defectos de hoy y no dependen de ninguna decisión tuya. La 1, la 2 y la 3 se pueden hacer a la vez.

## Líneas de la versión original que cambiaron

Las comprueba el generador: si una línea de esta tabla falta o sobra, la generación falla. Donde pone « · » había una tabulación.

| Línea en 00 | Sección | Texto original |
|---:|---|---|
| 1 | Inicio | `Califica esta propuesta del 1 al 10 y justifica por que:` |
| 105 | 2. Ubicación de los módulos en la interfaz | `- Archivo histórico` |
| 107 | 2. Ubicación de los módulos en la interfaz | `CONFIGURACIÓN` |
| 109 | 2. Ubicación de los módulos en la interfaz | `Gestión de plantillas` |
| 113 | 2. Ubicación de los módulos en la interfaz | `- Reglas de salida documental` |
| 115 | 2. Ubicación de los módulos en la interfaz | `- Configuración de impresión` |
| 117 | 2. Ubicación de los módulos en la interfaz | `- Componentes corporativos` |
| 119 | 2. Ubicación de los módulos en la interfaz | `- Políticas de conservación` |
| 121 | 2. Ubicación de los módulos en la interfaz | `- Configuración de documentos` |
| 123 | 2. Ubicación de los módulos en la interfaz | `- Flujos de trabajo` |
| 125 | 2. Ubicación de los módulos en la interfaz | `- Ejecuciones` |
| 137 | 3.1 Catálogo de plantillas | `Templi — The AI-native connector for the advice workflow · Templi` |
| 190 | 3.2 Creación de plantillas | `Invoice V1 - Free Bootstrap 5 HTML Invoice Template` |
| 198 | 3.2 Creación de plantillas | `Для чого вивчати HTML — та як починати цей шлях \| DOU` |
| 202 | 3.2 Creación de plantillas | `How to Make an Invoice in Word: From a Professional Template \| Envato Tuts+` |
| 226 | 3.3 Editor visual | `Generate invoices with Baserow and Documint automatically` |
| 228 | 3.3 Editor visual | `TemplateTo PDF Generation API - A Powerful Document Generation API` |
| 230 | 3.3 Editor visual | `Getting Started with Rynko in 5 Minutes` |
| 232 | 3.3 Editor visual | `14.20. Style and Shape MSP Invoice Layouts: Branding, Line-Item Tables, Totals, and Transforms - Nine Minds Documentation` |
| 234 | 3.3 Editor visual | `pdf noodle - Automate PDF Generation with Ease` |
| 238 | 3.3 Editor visual | `F1309 - Crear mi propio diseño o modelo de factura` |
| 240 | 3.3 Editor visual | `单据设计管理 - ZQ Platform` |
| 242 | 3.3 Editor visual | `ProTip: How to Add Fields to Your Form Templates - GoFormz` |
| 244 | 3.3 Editor visual | `Warenwirtschaft Amicron Faktura - Das ERP für Ihr Business` |
| 246 | 3.3 Editor visual | `Print-ready Invoice Template App - Akaunting - Worksheets Library` |
| 248 | 3.3 Editor visual | `Documint Software Reviews, Demo & Pricing - 2026` |
| 250 | 3.3 Editor visual | `Customize Toolbar Button Visibility in Bold Reports` |
| 252 | 3.3 Editor visual | `Logiciel de facturation - Flexina : le logiciel de facturation électronique Peppol pour le Luxembourg` |
| 340 | 4.2 Tecnologías recomendadas | `Motor de variables · Nunjucks o Handlebars con configuración restrictiva` |
| 342 | 4.2 Tecnologías recomendadas | `PDF · Chromium aislado mediante Playwright` |
| 343 | 4.2 Tecnologías recomendadas | `DOCX · Docxtemplater o motor equivalente` |
| 344 | 4.2 Tecnologías recomendadas | `XLSX · ExcelJS o motor equivalente` |
| 348 | 4.2 Tecnologías recomendadas | `Colas · RabbitMQ o Kafka, según volumen y necesidades` |
| 375 | 4.3 Una decisión de seguridad innegociable | `"subtotal": 10000,` |
| 376 | 4.3 Una decisión de seguridad innegociable | `"tax": 1800,` |
| 377 | 4.3 Una decisión de seguridad innegociable | `"total": 11800` |
| 408 | 4.3 Una decisión de seguridad innegociable | `Para la generación de PDF utilizaría procesos aislados, con contextos de ejecución independientes y sin credenciales de producción. La documentación de Playwright explica los contextos aislados y sus límites de aislamiento, pero eso por sí solo no constituye un sandbox de seguridad completo. Playwright +1` |
| 419 | 5.1 Entidades principales | `TENANTS \|\|--o{ FILES : owns` |
| 420 | 5.1 Entidades principales | `TENANTS \|\|--o{ TEMPLATES : owns` |
| 430 | 5.1 Entidades principales | `TENANTS {` |
| 432 | 5.1 Entidades principales | `string name` |
| 437 | 5.1 Entidades principales | `uuid tenant_id FK` |
| 441 | 5.1 Entidades principales | `string scan_status` |
| 447 | 5.1 Entidades principales | `uuid tenant_id FK` |
| 475 | 5.1 Entidades principales | `uuid company_id` |
| 477 | 5.1 Entidades principales | `int priority` |
| 513 | 5.2 Entidades complementarias | `document_access_logs · Acceso a documentos` |
| 514 | 5.2 Entidades complementarias | `document_audit_events · Historial de cambios y operaciones` |
| 519 | 5.2 Entidades complementarias | `- Un código de plantilla único por tenant y ámbito correspondiente.` |
| 531 | 5.2 Entidades complementarias | `- Índices por tenant, empresa, módulo, tipo de documento y estado.` |
| 535 | 5.2 Entidades complementarias | `Si utilizas PostgreSQL, estudiaría Row-Level Security como defensa adicional para el aislamiento entre tenants. No la utilizaría como sustituto de la autorización de aplicación: ambas capas deben coincidir.` |
| 547 | 6. Versionado, publicación y control de calidad | `- Draft` |
| 551 | 6. Versionado, publicación y control de calidad | `- Validation` |
| 553 | 6. Versionado, publicación y control de calidad | `Se verifican estructura, variables, dependencias, formatos y permisos.` |
| 555 | 6. Versionado, publicación y control de calidad | `- Testing` |
| 557 | 6. Versionado, publicación y control de calidad | `Se ejecutan pruebas con datos de referencia, distintos escenarios y formatos de página.` |
| 559 | 6. Versionado, publicación y control de calidad | `- Approval` |
| 561 | 6. Versionado, publicación y control de calidad | `Si la organización exige aprobación, una persona autorizada revisa el resultado.` |
| 563 | 6. Versionado, publicación y control de calidad | `- Published` |
| 565 | 6. Versionado, publicación y control de calidad | `Se crea una publicación inmutable y se permite utilizar la versión.` |
| 567 | 6. Versionado, publicación y control de calidad | `- Superseded / Archived` |
| 637 | 7. Output Management: el sistema inteligente de asignación | `- País: República Dominicana` |
| 649 | 7. Output Management: el sistema inteligente de asignación | `- Tipo: Factura de venta` |
| 651 | 7. Output Management: el sistema inteligente de asignación | `- Cliente internacional` |
| 669 | 7. Output Management: el sistema inteligente de asignación | `El motor debe resolver conflictos mediante una política explícita de prioridad y especificidad.` |
| 677 | 7. Output Management: el sistema inteligente de asignación | `- Asignación general del tenant + tipo de documento.` |
| 690 | 7. Output Management: el sistema inteligente de asignación | `Correo electrónico · PDF + email` |
| 738 | 8.2 Seguridad de archivos | `Cuarentena` |
| 740 | 8.2 Seguridad de archivos | `Antivirus + análisis de contenido` |
| 744 | 8.2 Seguridad de archivos | `Puede continuar` |
| 746 | 8.2 Seguridad de archivos | `Rechazado` |
| 748 | 8.2 Seguridad de archivos | `Permanece aislado` |
| 750 | 8.2 Seguridad de archivos | `Además, un error del antivirus debe producir scan_failed, nunca clean.` |
| 752 | 8.2 Seguridad de archivos | `Aplicaría la guía de OWASP para validar contenido real, utilizar listas permitidas, cambiar los nombres internos, almacenar fuera del directorio público y analizar archivos antes de utilizarlos. OWASP Cheat Sheet Series +2` |
| 776 | 8.3 Almacenamiento inmutable | `Amazon S3 Object Lock proporciona protección WORM (Write Once, Read Many), con retención y legal holds. Es una opción especialmente interesante para documentos que deben conservarse sin alteraciones. Amazon Simple Storage Service +3` |
| 802 | 8.4 Auditoría | `OWASP recomienda registros de seguridad consistentes, protección de su integridad y supervisión centralizada. OWASP Cheat Sheet Series +1` |
| 908 | 9. Arquitectura de infraestructura y escalabilidad | `- Se publica un evento.` |
| 948 | 9. Arquitectura de infraestructura y escalabilidad | `Implementaría OpenTelemetry para correlacionar logs, métricas y trazas entre los módulos, colas y workers. OpenTelemetry +2` |
| 984 | 10. Integración con todos los módulos del ERP | `Un módulo debería poder solicitar algo conceptualmente parecido a:` |
| 986 | 10. Integración con todos los módulos del ERP | `POST /api/v1/document-generations` |
| 1061 | 12. Requisitos de calidad y objetivos operativos | `Pérdida de documentos confirmados · RPO cercano a cero` |
| 1062 | 12. Requisitos de calidad y objetivos operativos | `Recuperación ante desastre · RTO inferior a 1 hora` |
| 1077 | 13. Plan de implementación | `1 · Arquitectura documental y almacenamiento · Crítica` |
| 1078 | 13. Plan de implementación | `2 · Gestión de plantillas y versiones · Crítica` |
| 1079 | 13. Plan de implementación | `3 · Motor HTML/CSS y PDF · Crítica` |
| 1080 | 13. Plan de implementación | `4 · Catálogo de variables · Crítica` |
| 1081 | 13. Plan de implementación | `5 · Asignación y reglas de salida · Alta` |
| 1082 | 13. Plan de implementación | `6 · Seguridad, auditoría y retención · Crítica` |
| 1083 | 13. Plan de implementación | `7 · Editor visual · Alta` |
| 1085 | 13. Plan de implementación | `9 · DOCX y XLSX · Media` |
| 1086 | 13. Plan de implementación | `10 · Automatizaciones e integraciones avanzadas · Media` |
| 1097 | 14. Decisiones tecnológicas que tomaría | `Homepage \| DAO Systems Latino América` |
| 1105 | 14. Decisiones tecnológicas que tomaría | `S3 \| mbedded.ninja` |
| 1111 | 14. Decisiones tecnológicas que tomaría | `Playwright Logo PNG Vector (SVG) Free Download` |
| 1113 | 14. Decisiones tecnológicas que tomaría | `Chromium + Playwright` |
| 1117 | 14. Decisiones tecnológicas que tomaría | `Best practices for running RabbitMQ in OpenStack` |
| 1119 | 14. Decisiones tecnológicas que tomaría | `RabbitMQ` |
| 1123 | 14. Decisiones tecnológicas que tomaría | `AI-Discovered Flaw: Redis Flaw (CVE-2025-62507) Allows Remote Code Execution via Stack Buffer Overflow` |
| 1129 | 14. Decisiones tecnológicas que tomaría | `Opentelemetry Logo PNG Vectors Free Download` |
| 1135 | 14. Decisiones tecnológicas que tomaría | `PaperMC/Velocity - k8s 中文文档` |
| 1137 | 14. Decisiones tecnológicas que tomaría | `Kubernetes` |
| 1139 | 14. Decisiones tecnológicas que tomaría | `Orquestación y escalado de workers cuando la escala lo justifique` |
| 1236 | 17. Antes de convertir esta propuesta en una especificación de implementación | `Enviar respuestas` |
