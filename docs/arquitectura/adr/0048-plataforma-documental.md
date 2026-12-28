# ADR-0048 · Plataforma documental: el archivo, el diseño y el documento emitido son tres cosas, y un solo módulo genera

**Estado:** Aceptada · 2026-12-28, por el [encargo](../../plataforma/plataforma-documental/04-encargo-de-construccion.txt) del responsable del producto. Se construye entera, sin dejar etapas para después
**Decide:** responsable del producto (cuánto puede personalizar una empresa: los dos editores; y lo comercial, [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md)); dirección técnica (el diseño)
**Relacionados:** [ADR-0003](0003-monolito-modular.md), [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0007](0007-autorizacion.md), [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md), [ADR-0009](0009-integracion-interna-y-outbox.md), [ADR-0010](0010-inmutabilidad-financiera.md), [ADR-0012](0012-seguridad-zero-trust.md), [ADR-0016](0016-confiabilidad-y-observabilidad.md), [ADR-0020](0020-aws-proveedor-cloud.md), [ADR-0022](0022-rabbitmq-broker-inicial.md), [ADR-0028](0028-idioma-por-pais.md), [ADR-0030](0030-documento-emitido-inmutable-y-redondeo-unico.md), [ADR-0031](0031-un-solo-motor-de-procesos.md), [ADR-0032](0032-virtex-business-network.md), [ADR-0033](0033-virtex-api-platform.md)

## Contexto

El responsable del producto presentó una [propuesta de plataforma documental](../../plataforma/plataforma-documental/00-propuesta-original.txt) en 17 secciones. Se comparó con el código, con la competencia y con los estándares
([análisis](../../plataforma/plataforma-documental/03-analisis-inicial.md)). El problema del que parte es real:

- una «plantilla de factura» es una etiqueta de un archivo que ningún documento lee;
- una factura emitida cambia si la empresa cambia de dirección, contra [ADR-0030](0030-documento-emitido-inmutable-y-redondeo-unico.md);
- un documento se genera de seis maneras, y casi ninguno se puede imprimir ni enviar;
- los archivos se describen en ocho tablas, y en ninguna consta con qué se analizaron.

La propuesta coincide con las decisiones aprobadas en lo esencial. No coincide en cinco puntos: deja abiertas tecnologías ya decididas («RabbitMQ o Kafka», «Nunjucks o Handlebars»), vuelve opcional la seguridad por fila, crea una segunda auditoría,
abre una ruta genérica sin permiso declarable y deja que una regla de la empresa decida algo fiscal.

## Decisión

1. **Tres conceptos, tres dueños.**
   - **Archivo:** un registro único de la plataforma con llave, tamaño, tipo real, huella SHA-256, veredicto del antivirus, versión de las firmas y fecha. Los demás módulos guardan una referencia, nunca una ruta de almacenamiento.
   - **Diseño:** configuración con versiones. Borrador, publicado, archivado. Lo publicado no se edita, y lo impide la base.
   - **Documento emitido:** las dos partes como eran, congeladas en la transacción que emite, y el archivo final con su huella, su versión de diseño y su manifiesto. Reimprimir entrega ese archivo.
2. **Un solo módulo genera.** Es el único que puede importar Handlebars, Puppeteer y ExcelJS. Los demás piden su documento por un puerto de `contracts/`, y declaran en un registro su tipo: variables, permiso, partes obligatorias y casos de prueba.
3. **Se genera en otro proceso de la misma imagen, sin nada que robar.** Sin credenciales, sin acceso a la base, sin salida a la red y con disco de solo lectura. JavaScript apagado y solo recursos incrustados. La seguridad no se apoya en el
   aislamiento propio de Chromium, que en AWS Fargate no está garantizado. **Hasta que esto exista, no se acepta HTML de una empresa.**
4. **Se genera después de emitir, no para emitir.** Un trabajo de BullMQ, encolado tras confirmar la transacción. Que falle no impide facturar; que se agoten los reintentos avisa a una persona.
5. **El motor es Handlebars en modo estricto, con la lista de ayudas cerrada.** El contexto lleva solo lo declarado, con los importes ya redondeados y con su moneda. El diseño no calcula.
6. **El mercado manda sobre lo fiscal.** Las partes obligatorias de un comprobante las declara `markets/<cc>/`; el diseño las coloca, no las quita. Ninguna regla de la empresa decide el tipo de comprobante.
7. **Qué diseño se usa sale de una lista cerrada, de lo concreto a lo general:** cliente, sucursal, empresa, estándar de VIRTEX. La base impide dos asignaciones para el mismo caso y la misma fecha. No hay prioridades numéricas.
8. **Cada documento conserva su ruta y su permiso.** No hay una ruta genérica para generar.
9. **Cada entrega queda escrita:** a quién, por dónde, cuándo, qué archivo y con qué resultado.
10. **La conservación tiene principio y fin.** El bloqueo irreversible se usa solo para comprobantes emitidos, en un depósito aparte y con el plazo del mercado **[PC]**. Lo que tiene datos personales se borra cuando vence.
11. **Los correos entran en el mismo sistema,** salvo los de seguridad, que no se editan. **La caja** comparte las variables y las partes obligatorias, y dibuja su tiquete sin conexión.

12. **Una empresa personaliza sus documentos con dos editores sobre un solo modelo.** El visual, de arrastrar y soltar, y el avanzado, de HTML y CSS, guardan el mismo árbol de componentes con versiones. Lo que hace uno lo abre el otro, y los
    dos pasan la misma validación y las mismas partes obligatorias. Lo decidió el responsable del producto el 28-12-2026.
13. **Firma, sellado de tiempo y conservación entran en el alcance:** firma electrónica y digital, validación de certificados, retención, retención legal (*legal hold*) y disposición. Lo que necesite un proveedor o un certificado se construye
    contra su protocolo público y se prueba con certificados de prueba propios; no se simula. Lo que falte de fuera se dice por su nombre.

## Consecuencias

- **A favor:** lo emitido se puede probar; un documento nuevo es una declaración; un arreglo de seguridad del generador se hace una vez; la API y Business Network reciben el mismo archivo.
- **En contra:** un proceso más que operar, y un archivo más por cada documento durante todo el plazo de conservación.
- Lo emitido antes de la etapa 1 no tiene instantánea del emisor. Se copia la de hoy y se marca como reconstruida: no se presenta como original.
- El selector «No es plantilla», la pestaña y la carpeta «Plantillas» desaparecen del repositorio. Los archivos ya marcados se ofrecen como borradores.
- Se corrige el plan del 21-12-2026, que pedía solo quitar `--no-sandbox`: se prueba, pero la garantía es el punto 3.

## Estado en el código

Sin construir. Lo que ya existe (almacenamiento, enlaces firmados, antivirus, colas, Handlebars, Puppeteer, motor de procesos, auditoría) y lo que falta está en la
[tabla del análisis](../../plataforma/plataforma-documental/03-analisis-inicial.md#2-lo-que-virtex-ya-tiene). Las etapas, en [02](../../plataforma/plataforma-documental/02-cambios-y-justificacion.md#cómo-quedan-las-etapas).

## Cómo se verifica

- **Lo emitido no cambia:** por cada tipo de documento, una prueba emite, cambia la empresa y el tercero, lo vuelve a pedir y compara byte por byte.
- **Una sola puerta:** un verificador falla si otro módulo importa Handlebars, Puppeteer o ExcelJS, o si una pantalla arma un documento.
- **Aislamiento:** diseños de ataque que intentan leer un archivo, salir a la red, ejecutar JavaScript, alcanzar un prototipo o agotar la memoria. Ninguno lo consigue, y el proceso no tiene ningún secreto en su entorno.
- **Partes obligatorias:** por cada comprobante de cada mercado, publicar un diseño sin una de ellas falla.
- **Asignación:** la base rechaza dos asignaciones para el mismo caso y la misma fecha.
- **Entregas:** enviar un documento deja una fila con la huella del archivo que salió, también cuando el correo rebota.
