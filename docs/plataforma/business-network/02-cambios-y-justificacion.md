# VIRTEX Business Network — qué cambia de la propuesta y por qué

**Fecha:** 2026-12-20 · **Estado:** propuesta (`planned`) · **Decisión:** [ADR-0032](../../arquitectura/adr/0032-virtex-business-network.md)

Responde a la pregunta «¿la propuesta original de VIRTEX Business Network cambia o se mantiene igual? Y si
cambia, ¿qué cambia?», con la justificación de cada punto. El tiempo y el dinero no fueron criterio.

- La propuesta original, palabra por palabra: [00-propuesta-original.txt](00-propuesta-original.txt).
- La propuesta con estos cambios aplicados en su sitio: [01-propuesta-corregida.md](01-propuesta-corregida.md).
- El análisis inicial (competencia, qué hacer y qué no, pros y contras): [03-analisis-inicial.md](03-analisis-inicial.md).
  Donde ese análisis y este documento difieren, prevalece este.
- El padrón RNC de la DGII, que la propuesta corregida usa como fuente oficial: [../padron-rnc/README.md](../padron-rnc/README.md).
- Cómo se implanta junto con la API pública de VIRTEX:
  [../implantacion-conjunta-api-y-business-network.md](../implantacion-conjunta-api-y-business-network.md).

## Respuesta corta

La propuesta se mantiene en casi todo. Cambian 10 puntos concretos, se agregan 8 piezas que no tenía y
las fases conservan su orden. Además, se retiran 7 afirmaciones del análisis inicial.

El 21-12-2026 se actualizó para implantarla junto con la API pública: el pedido de venta, que hoy no existe,
pasa a ser requisito de la fase 4, y la API y los webhooks de la red son los de la API pública
([actualización del 21-12-2026](#actualización-del-21-12-2026--la-implantación-conjunta-con-la-api-pública)).

Para llegar a esto se releyeron las 34 secciones de la propuesta y se compararon con el documento de
arquitectura de tenencia ([doc 02](../../arquitectura/02-tenencia-y-datos.md)). Ningún cambio se justifica
por ahorrar tiempo o dinero. Cada uno tiene al menos una de estas razones:

- contradice una decisión ya aprobada en VIRTEX;
- crea un riesgo legal, de seguridad o de fraude;
- haría que VIRTEX mostrara datos falsos o sin fuente;
- la propia propuesta lo exige, por ejemplo no duplicar módulos o probar con pruebas reales;
- una dependencia técnica obliga a hacerlo en ese orden.

## Lo que se retira del análisis inicial

Al comparar la propuesta línea por línea, y sin pensar en ahorrar tiempo, estas siete cosas del
[análisis inicial](03-analisis-inicial.md) no se sostienen:

1. **Que los nombres de la propuesta chocaban con el doc 02.** No es así: el doc 02 usa los mismos
   conceptos (Organization, Tenant, Legal Entity, grupo, sucursal). Lo que choca son tres reglas de
   aislamiento (cambio 1).
2. **Que la «VIRTEX Identity Authority» debía reemplazarse por niveles de evidencia.** La propuesta ya
   tiene las dos cosas: la autoridad es un rol interno de gobierno (5.2) y los niveles están en 19.2. Ambas
   se mantienen.
3. **Que cada empresa se identificaba por país y número.** La propuesta tiene razón (3.1): necesita un
   identificador interno que nunca cambie, y el RNC es un dato más de esa empresa. Hay dos razones:
   - si un RNC se registró mal y se corrige, la empresa, sus conexiones y su historial no deben cambiar
     de identificador;
   - una misma empresa puede tener identificadores fiscales en más de un país.
4. **Empezar con menos estados de conexión.** Se mantienen los 8 de 9.2. La sección 9.1 ya define
   acciones que los usan (pedir más información, aceptar solo una parte) y no hay razón técnica para
   quitarlos.
5. **Mandar el directorio al final.** Se queda donde lo pone la propuesta, junto con las conexiones. Lo
   que cambia es la visibilidad por defecto (cambio 4).
6. **Recortar el modelo a «unas 10 tablas».** Lo correcto no es recortar. Hay que dejar fuera solo las
   tablas que duplican lo que VIRTEX ya tiene (cambio 8) y crear todas las demás, cada una en su fase y
   con sus pruebas.
7. **Poner V19 (terceros con rol) y V24 (acceso delegado) como requisitos previos.** No bloquean nada. La
   propuesta pide que el vínculo con el cliente o proveedor local tenga una forma estable (16.5): hoy
   apunta al cliente o al proveedor, y cuando exista V19 apuntará al tercero único sin cambiar esa forma.

## Lo que se mantiene igual

Se mantiene la mayor parte: las secciones 1 a 34, salvo los puntos que cambian abajo. Es decir:

- la visión y los cinco pilares (identidad, descubrimiento, relaciones, intercambio e interoperabilidad);
- los principios, las entidades, los identificadores, los duplicados y el gobierno de identidades;
- la privacidad, la vinculación con clientes y proveedores locales, las conexiones, los consentimientos
  y la revocación;
- el intercambio de documentos (sobre, estados, versiones, integridad y trazabilidad), el componente que
  coordina el intercambio y los eventos;
- el portal, la seguridad, la retención, la verificación, las disputas y la observabilidad;
- las APIs, la separación de las decisiones comerciales, las pruebas, los riesgos, la documentación y los
  criterios de terminado.

**Por qué se mantiene:**

- Coincide con decisiones aprobadas de VIRTEX: aplicación única dividida en módulos (ADR-0003), eventos
  guardados junto con cada operación antes de enviarse (outbox, ADR-0009), permisos evaluados en el
  servidor (ADR-0007), auditoría y aislamiento probado como en producción (doc 02, regla T7).
- Coincide con lo que hacen las redes empresariales que funcionan (BILL, QuickBooks, Xero): conexión
  antes de intercambiar, consentimiento, perfiles privados y nada de fusiones automáticas.
- Varias cosas que el análisis inicial presentó como cambios ya estaban en la propuesta:
  - no fusionar empresas automáticamente (4.4 y 8.3);
  - no revelar que una empresa usa VIRTEX (7.2);
  - nada de reputación sin reglas (19.6);
  - priorizar los formatos externos según casos reales (14.6);
  - el coordinador del intercambio no es un segundo ERP (12.1);
  - nada de transacciones que abarquen a varias empresas a la vez (12.7).

## Lo que cambia

### Cambio 1 · Las reglas de aislamiento (3.4, 17.2 y regla 31)

- **Dice:** «el tenant representa la frontera técnica de aislamiento» y «no sustituir RLS por
  organization_id».
- **Cambia a:**
  - en VIRTEX, el filtro de la base de datos que separa a cada empresa (RLS) compara la empresa legal
    (`organization_id`) en 190 tablas, y así se queda;
  - el tenant define dónde viven los datos (servidor, región, nivel de aislamiento) y limita las
    operaciones de grupo;
  - regla nueva: «La RLS sigue por `organization_id`, no se cambia a `tenant_id`, y la identidad global
    nunca da acceso».
- **Por qué:**
  - El doc 02 lo fija en la regla T2: el filtro es por empresa legal, que es más fino que el tenant.
  - Las empresas de un mismo grupo comparten tenant. Si se aislaran por tenant, verían los datos unas de
    otras.
  - Eso viola la propia propuesta (3.6: «pertenecer a un mismo grupo no concede acceso») y las reglas T5
    y T6 del doc 02.
- **En la versión corregida:** 3.4, 17.2, regla 31, regla nueva 54 y dos pruebas nuevas en 25.2 (empresas
  del mismo grupo, y todas las pruebas con el rol `virtex_app`).

### Cambio 2 · Quién es dueño de los datos privados (8.1, 10.7, 11.3 y 16.11)

- **Dice:** el vínculo con el cliente o proveedor, el sobre del documento y la evaluación de permisos
  usan la «organización», es decir, el cliente que contrata VIRTEX.
- **Cambia a:** el dueño es la empresa legal (`organization_id`); la organización y el tenant se deducen
  de ella.
- **Por qué:**
  - Reglas T1 y T4 del doc 02: todo dato de negocio pertenece a una empresa legal, y cada petición
    trabaja en una sola.
  - Si el vínculo fuera de la organización, la empresa B de un grupo vería los proveedores y las
    conexiones de la empresa A.
- **En la versión corregida:** 8.1, 10.7, 11.3 y 16.11. Al escribirla, la misma idea apareció en tres
  lugares más, y se corrigió igual: el contexto de los eventos (13.3), el «modelo existente» de la
  vinculación local (16.5) y lo que validan las APIs (17.3). No es un cambio nuevo: es el cambio 2
  aplicado de forma coherente.

### Cambio 3 · El directorio global y el padrón (3.10 y 4.1)

- **Dice:** un directorio global de empresas, donde una empresa puede aparecer sin usar VIRTEX. No
  menciona el padrón.
- **Cambia a:** dos piezas separadas:
  - el **registro oficial de contribuyentes** (el padrón de la DGII): datos de referencia con historial,
    que sirven para verificar y sugerir, y que nunca se muestran como «empresas de la red»;
  - las **empresas de la red**: se crean solo cuando una empresa se une, la reclaman, la invitan o un
    cliente de VIRTEX la vincula con su cliente o proveedor.
- **Por qué:**
  - El 37 % del padrón son personas físicas (296,340 de 803,417), protegidas por la Ley 172-13.
  - La propuesta (3.10) distingue entre «registrada», «conectada» y «usa VIRTEX». Crear 803,417 empresas
    en la red desde el archivo haría aparecer una participación que no existe.
  - La sección 4.1 pide la fuente de cada dato: el padrón es una fuente, no un perfil de empresa.
  - Publicar el padrón como directorio sería justo el recorrido masivo que prohíbe 7.3.
- **En la versión corregida:** 3.10, 4.1, la sección nueva 4.6 y la regla nueva 55.

### Cambio 4 · La visibilidad por defecto (7.2)

- **Dice:** define seis estados de visibilidad, pero no cuál se aplica por defecto.
- **Cambia a:**
  - una persona física solo aparece si se busca su número exacto, nunca en el directorio;
  - en una empresa, solo ve que está en la red quien ya la tiene como cliente o proveedor;
  - aparecer en el directorio lo decide cada empresa.
- **Por qué:**
  - Así se cumple la regla de 7.2 («no revelar sin autorización que una empresa usa VIRTEX») desde el
    diseño, no con un ajuste que alguien puede olvidar.
  - La Ley 172-13 protege a las personas.
- **En la versión corregida:** 7.2, que asocia cada caso a uno de los seis estados que la propuesta ya
  definía («Visible bajo coincidencia exacta», «Visible para organizaciones autorizadas» y «Visible en el
  directorio de la red»).

### Cambio 5 · La factura en RD (11.2, 14.2 y fase de intercambio)

- **Dice:** la factura es uno de los primeros documentos del intercambio, los documentos fiscales se usan
  «cuando corresponda» y la tabla de canales no incluye a la DGII.
- **Cambia a:**
  - en RD, la factura viaja siempre por el flujo de facturación electrónica (e-CF) de la DGII, que VIRTEX
    ya tiene;
  - la red solo la relaciona con la orden y el despacho;
  - se agrega «e-CF de la DGII» como canal obligatorio para RD; en otros países se usa el sistema de cada
    país.
- **Por qué:**
  - La validez fiscal la da el flujo de la DGII. Un segundo camino crea dos versiones de la misma factura
    que pueden no coincidir.
  - La recepción de e-CF ya existe, y la sección 2.10 prohíbe duplicarla.
  - La sección 26.5 pide que lo propio de RD viva en la parte específica de RD, no en el núcleo común.
- **En la versión corregida:** 11.2, 14.2, «Facturas» de la fase 4 (antes 3) y la regla nueva 56.

### Cambio 6 · Lo que recibe una empresa (11.4)

- **Dice:** distingue la entrega técnica de la aceptación comercial, pero no dice qué crea el sistema de
  quien recibe.
- **Cambia a:** una orden llega como pedido de venta en borrador y una factura como factura de compra en
  borrador. Nada se contabiliza solo.
- **Por qué:**
  - Es la forma concreta de cumplir 11.4: «una entrega técnica no implica aceptación comercial».
  - Protege el control interno de quien recibe: un error o un fraude del que envía no entra solo a su
    contabilidad.
- **En la versión corregida:** 11.4, una actividad de la fase 4 y la regla nueva 57.

### Cambio 7 · El motor de autorización (10.1 y fase de directorio y conexiones)

- **Dice:** combina permisos por rol, por condiciones y por relación, y entrega un «motor de
  autorización».
- **Cambia a:** esa combinación se mantiene, pero se construye dentro del módulo de permisos que ya existe
  (ADR-0007), con la conexión y el consentimiento como condiciones. No hay un motor aparte.
- **Por qué (no es por costo):**
  - **Revocación inmediata (10.9):** si la regla vive en la misma base de datos que la conexión, al
    revocarla la siguiente petición ya se rechaza. Un motor aparte guarda sus propios datos y tarda en
    enterarse; mientras tanto, una conexión revocada todavía permite operar.
  - **Una sola fuente de verdad:** la propia propuesta (16.7) pide reutilizar el sistema central de
    permisos.
  - **ADR-0003:** VIRTEX es una aplicación única dividida en módulos. Un servicio externo consultado en
    cada petición es un punto más que puede fallar.
- **En la versión corregida:** 10.1 y el entregable de la fase 3 (antes 2).

### Cambio 8 · Las tablas que duplican lo que ya existe (16.3, 16.7 y 16.10)

- **Dice:** crea, entre otras, `business_event_outbox`, `business_network_audit`,
  `business_authorization_*`, `business_establishment` y `business_group`.
- **Cambia a:**
  - los eventos usan la bandeja común de eventos de la plataforma (ADR-0009), que falta terminar;
  - la auditoría usa el módulo de auditoría que ya existe;
  - los permisos usan el módulo de permisos;
  - las sucursales y el grupo de una empresa de VIRTEX se publican desde lo que ya tiene registrado, si el
    dueño quiere, y se mantienen sincronizados;
  - para empresas de fuera de VIRTEX, las sucursales y el grupo los declara su dueño con pruebas;
  - todas las demás tablas se crean, cada una en su fase y con sus pruebas.
- **Por qué:**
  - Lo exige la propia propuesta (2.10, 16.7 y 16.10).
  - Dos copias de lo mismo terminan siendo distintas.
- **En la versión corregida:** 16.3, 16.7 y 16.10. Las tablas `business_establishment`, `business_group` y
  sus relacionadas se mantienen, pero guardan lo publicado desde `branches` y `organization_subsidiaries`
  y lo declarado por empresas de fuera, nunca una segunda copia editable.

### Cambio 9 · Dónde vive el contenido de los documentos (11.7, 16.8 y 17.1)

- **Dice:** la red no debe quedarse con los documentos, pero no dice dónde vive cada parte.
- **Cambia a:** la parte central de VIRTEX guarda solo el sobre, los estados, las huellas digitales
  (hashes) y la ruta. El contenido vive en la empresa que envía y en la que recibe, protegido por el
  filtro de cada una.
- **Por qué:**
  - Cada región guarda sus propios datos (ADR-0011).
  - Si alguien entra a la parte central, no encuentra documentos.
  - Se guarda solo lo mínimo necesario (18.2).
- **En la versión corregida:** 11.7, 16.8, 17.1 y la regla nueva 59.

### Cambio 10 · Los formatos externos (14.6 y fase de integraciones)

Este cambio es una precisión.

- **Dice:** priorizar según los casos reales y no desarrollar todos a la vez.
- **Cambia a:**
  - el formato interno común y los adaptadores se construyen en su fase;
  - cada estándar (cXML, X12, EDIFACT, AS2, Peppol) se implementa junto con un socio real, su guía y su
    certificación (por ejemplo, la de Drummond para AS2), o mediante un proveedor ya certificado.
- **Por qué (no es por costo):**
  - No existe un X12 o un EDIFACT «genérico»: cada socio publica su propia guía. Sin un socio no hay forma
    de probar que funciona, y la sección 30.6 exige pruebas reales.
  - Un punto de conexión AS2 abierto y sin uso solo agrega riesgo de ataque.
  - Peppol exige ser un punto de acceso certificado y solo sirve en los países que lo usan. RD no lo usa.
- **En la versión corregida:** 14.6 y la fase 6 (antes 5).

## Lo que se agrega

### Adición 1 · El registro oficial de contribuyentes

Con carga del archivo oficial, que se sube ya corregido, historial de versiones, cuarentena para archivos
cortados o equivocados, búsqueda protegida y bloqueo de copias masivas desde la base de datos.

**Por qué:** la propuesta exige contrastar los identificadores con fuentes oficiales (4.5 y 19.2), pero la
DGII no tiene API. Hoy VIRTEX llama a `api.digital.gob.do`, que según la DGII no está en funcionamiento,
y esa llamada enviaría a un tercero los RNC de los clientes.

**En la versión corregida:** sección nueva 4.6, fase 1 nueva, amenaza nueva en 17.6, regla nueva 55, ADR
en 29.5 y criterio nuevo 31. El diseño completo, como capacidad general del mercado RD y no solo de la
red, está en [el padrón RNC de la DGII](../padron-rnc/README.md) y en
[ADR-0047](../../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md).

### Adición 2 · La evidencia concreta de RD para cada nivel de verificación de 19.2

- nivel 2 (formato): el dígito verificador, sin rechazar las excepciones reales que tiene el padrón;
- nivel 3 (identificador contrastado con una fuente): el RNC aparece en el padrón de la DGII, con la fecha
  del archivo;
- nivel 4 (existencia legal): requiere el Registro Mercantil; el padrón no la demuestra;
- nivel 5 (representación): la empresa emite desde VIRTEX facturas e-CF que la DGII aceptó, o se revisan
  sus documentos de representación (verificar con abogado local).

**Por qué:** sin evidencia definida, cada nivel queda a criterio de quien revisa. La prueba con e-CF es
fuerte porque la DGII solo acepta e-CF firmadas por alguien autorizado para ese RNC. Todo esto vive en la
parte específica de RD, como pide 26.5.

**En la versión corregida:** la tabla de 19.2 (los niveles 1 y 6 quedan sin evidencia propia de RD) y la
nota de 26.5.

### Adición 3 · Quién puede ser dueño de una empresa en la red

- solo con nivel 5 y doble factor de acceso;
- las firmas contables actúan por delegación (5.4 y ADR-0029; V24 cuando exista), nunca como dueñas.

**Por qué:** la sección 17.6 nombra el robo de cuentas y el abuso de representantes como amenazas, y el
dueño es la cuenta más valiosa de la red.

**En la versión corregida:** 5.2 (Business Identity Owner) y la fase 2.

### Adición 4 · Protección contra el fraude por cambio de cuenta bancaria

Un cambio de cuenta en el perfil de una empresa:

- exige volver a iniciar sesión;
- avisa a todas las empresas conectadas;
- tiene un plazo de espera;
- nunca cambia solo la cuenta del proveedor en el sistema de quien le paga.

**Por qué:** con avisos de pago y perfiles compartidos, cambiar la cuenta bancaria es el blanco típico del
fraude entre empresas, y la sección 17.6 no lo menciona.

**En la versión corregida:** amenaza nueva en 17.6, sección nueva 17.8 (que además deja el cambio
auditado, como piden 2.7 y 17.7) y una fila nueva en 27.

### Adición 5 · La red no mueve ni guarda dinero

Intercambia avisos y confirmaciones de pago e información para conciliar (11.2), pero no pagos.

**Por qué:** manejar dinero de terceros es una actividad regulada (verificar con abogado local). Dejarlo
escrito evita que una fase futura lo agregue sin esa revisión.

**En la versión corregida:** 11.2 y la regla nueva 58.

### Adición 6 · Una opinión legal antes de salir a producción

Sobre la Ley 172-13 (artículos 27, 44 y 45), el artículo 47 del Código Tributario y los términos de uso de
la DGII. El desarrollo con datos `QA-` no se detiene.

**Por qué:** la propia propuesta (30.10) pide consultar a una persona cuando hay requisitos legales sin
definir, y estos lo están solo a medias. Lo que se sabe hoy está en el
[análisis inicial](03-analisis-inicial.md): el artículo 27 exime de consentimiento los datos de fuentes de
acceso público, el 45 define esas fuentes de forma estrecha y no está claro que la lista de la DGII entre,
y el 44 exige consentimiento para añadir datos.

**En la versión corregida:** sección nueva 18.7 y la fase 0.

### Adición 7 · Las operaciones entre empresas del mismo grupo siguen en el módulo `intercompany`

**Por qué:** esas empresas comparten tenant y ya tienen su propio módulo. Pasarlas por la red duplicaría
ese módulo (2.10).

**En la versión corregida:** 3.6.

### Adición 8 · Pruebas y alertas propias del padrón

- archivo cortado o vacío, columnas cambiadas, otra codificación o una fila que no se puede leer;
- los valores se guardan tal como vienen en el archivo, sin reescribir nada;
- alerta si el padrón lleva más de 48 horas sin actualizarse.

**Por qué:** las secciones 20 y 25 exigen pruebas y monitoreo de cada pieza, y el padrón es una pieza
nueva.

**En la versión corregida:** 20.3, sección nueva 25.11 y criterio nuevo 31.

### Actualización del 20-12-2026 · El archivo se sube ya corregido

El responsable del producto indicó que corrige los nombres y los errores del archivo antes de subirlo,
conservando la integridad de los datos, y que se tome como correcto e íntegro.

- **Lo que cambia:** VIRTEX ya no limpia caracteres ni fechas. Guarda cada valor tal como viene en el
  archivo. La vía de carga es la subida del archivo corregido, no la descarga diaria desde la DGII, porque
  esa descarga traería el archivo sin corregir. De la DGII solo se consulta, si se puede, si publicó una
  versión más nueva, para avisar.
- **Lo que se mantiene:** la validación de estructura (encabezado, columnas, codificación, conteos y
  umbrales), la cuarentena, las versiones, el cambio de una sola vez y la alerta de antigüedad. Esa
  validación no corrige nada: solo impide cargar un archivo cortado, vacío o equivocado.
- **En la versión corregida:** 4.6, la fase 1 y 25.11. El detalle, con los criterios recomendados para que
  la corrección conserve la integridad, está en [el padrón RNC de la DGII](../padron-rnc/README.md)
  (secciones 1 y 6.4).

### Actualización del 21-12-2026 · La implantación conjunta con la API pública

La propuesta de la API pública de VIRTEX ([VIRTEX API Platform](../api-platform/README.md), con su decisión en
[ADR-0033](../../arquitectura/adr/0033-virtex-api-platform.md)) necesita las mismas bases que la red. El
[plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md) fija qué se construye
una sola vez y en qué orden. Al cruzar las dos propuestas aparecieron tres cosas que cambian esta:

- **El pedido de venta todavía no existe.**
  - **Dice:** «una orden de compra recibida crea un pedido de venta en borrador» (11.4, cambio 6).
  - **Lo que se encontró:** VIRTEX tiene órdenes de compra (`procurement/entities/purchase-order.entity.ts`)
    y facturas de compra (`accounts-payable/entities/vendor-bill.entity.ts`), pero ninguna entidad de pedido
    de venta. Buscar `SalesOrder`, `sales_orders`, `sales-order`, `SaleOrder` o `sale_orders` en `apps/` y
    `libs/` no da ningún resultado. El cambio 6 lo daba por existente.
  - **Cambia a:** el pedido de venta se construye en el dominio de ventas antes de que la fase 4 reciba
    órdenes, y la fase 4 lo añade a lo que necesita. Las facturas recibidas no cambian: ya tienen su
    destino.
  - **Por qué:** sin él, una orden recibida no tendría dónde entrar, o habría que crear el pedido dentro de
    la red, con reglas de ventas fuera de su dominio, contra 2.10. La API pública también lo necesita para
    exponer pedidos (su cambio 13).
- **La API y los webhooks de la red son los de la API pública.**
  - **Dice:** 14.4 y 14.5 piden APIs y webhooks con versionado, autenticación, firma, reintentos y el
    resto de su lista, y 21.2 define una Integration API que gestiona webhooks.
  - **Cambia a:** son parte de la API pública (ADR-0033): la misma dirección, el mismo contrato, las
    aplicaciones e instalaciones, los alcances del catálogo de permisos y un solo servicio de webhooks. La
    Integration API administra los canales propios de la red.
  - **Por qué:** 2.10 y 16.10 prohíben duplicar un mecanismo que ya satisface los requisitos, y las «bases
    en paralelo» ya decían que las fases 4 a 6 usan la API pública sin crear la suya. Dos servicios de
    webhooks serían dos formas de firmar, de reintentar y de revocar.
- **`business_webhook_subscription` no se crea.**
  - **Dice:** la tabla de 16.9 incluía `business_webhook_subscription` (Suscripciones).
  - **Cambia a:** las suscripciones a los webhooks de la red son suscripciones del servicio común, filtradas
    a los eventos de la red. Las demás entidades de 16.9 sirven a los canales propios de la red y se
    mantienen.
  - **Por qué:** es la misma regla que el cambio 8 aplicó a `business_event_outbox` y
    `business_network_audit`.

**Lo que se mantiene:** los 10 cambios y las 8 adiciones, las fases y su orden, y el resto de 16.9.

**En la versión corregida:** notas 🔗 en 11.4, 14.4, 14.5, 16.9 (con la fila quitada) y 21.2; ADR-0033
junto a ADR-0017 en las bases en paralelo, con una nota; y el pedido de venta en el «Depende de» de la
fase 4.

## Cómo quedan las fases

Las fases de la propuesta se mantienen y en el mismo orden. Solo se agrega el padrón antes de la identidad
y, en paralelo, se construyen las bases que la propia propuesta pide reutilizar.

| Fase | Contenido | Por qué va en ese lugar |
|---|---|---|
| 0 | La fase 0 de la propuesta, más: los ADR del registro oficial (ADR-0047) y de la red (ADR-0032), las reglas de aislamiento corregidas, el análisis de amenazas, la evaluación de privacidad y la opinión legal | La sección 24 exige validar antes de crear tablas |
| 1 (nueva) | Registro oficial de contribuyentes | Para reconocer empresas, la sección 4.3 pide primero comparar el identificador con una fuente oficial, y hoy no existe |
| En paralelo | Bandeja común de eventos (ADR-0009), inicio de sesión para usuarios de fuera (ADR-0006 y ADR-0021), API pública y notificaciones firmadas (ADR-0017 y ADR-0033) | La propuesta exige la bandeja de eventos (13.4) y reutilizar el inicio de sesión (15.4), sin duplicar (2.10) |
| 2 | Identidad de las empresas (fase 1 de la propuesta), con la evidencia de RD | Necesita el padrón para verificar |
| 3 | Directorio y conexiones (fase 2), privados por defecto y sin motor de permisos aparte | Necesita las identidades |
| 4 | Intercambio entre empresas de VIRTEX (fase 3), con la e-CF por la DGII y documentos en borrador | Necesita la bandeja común de eventos y, para recibir órdenes, el pedido de venta |
| 5 | Portal para empresas de fuera (fase 4) | Necesita el inicio de sesión para usuarios de fuera |
| 6 | Integraciones externas (fase 5), cada estándar con un socio real y certificación | Necesita la API pública |
| 7 | Ecosistema (fase 6) | Necesita el intercambio ya probado |

Cada fase se cierra con pruebas reales, según las secciones 25 y 31 de la propuesta, y con evidencia en
vivo (capturas de las pruebas).

Cómo encajan estas fases con las de la API pública, y qué bases comparten, está en el
[plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

## Lo que se escribió de más al aplicar los cambios

Al llevar los cambios al texto de la propuesta hubo que escribir frases que los cambios implican pero no
decían palabra por palabra. Se listan aquí para que nada entre sin decirlo:

| Dónde | Qué se escribió | De qué cambio sale |
|---|---|---|
| 13.3, 16.5 y 17.3 | El contexto de propiedad es la entidad legal | Cambio 2, aplicado donde la misma idea se repetía |
| 4.6 | Para qué lo usa la red: contrastar (nivel 3), sugerir datos al vincular y avisar cambios de estado | Adición 1 |
| 7.2 | Cada caso se asocia a uno de los seis estados que la propuesta ya tenía | Cambio 4 |
| 16.7 | Si el módulo central aún no versiona políticas o no registra decisiones (10.8 y 10.10), se agrega allí | Cambio 8 |
| 16.9 | Las demás entidades sirven a los canales propios de la red, y un destino de webhook se registra en el servicio común | Actualización del 21-12-2026 |
| 17.1 | Qué vive en el plano de control y qué en las celdas | Cambios 2 y 9 |
| 17.6 | La extracción masiva del padrón como amenaza | Adición 1 |
| 17.8 | El cambio de cuenta queda auditado | Adición 4, con 2.7 y 17.7 |
| 19.2 | Niveles 1 y 6 sin evidencia propia de RD | Adición 2 |
| 24 | «Depende de» en cada fase y los entregables de la fase 1 nueva | Cómo quedan las fases |
| 24 | ADR-0033 junto a ADR-0017 en las bases en paralelo, y el pedido de venta en el «Depende de» de la fase 4 | Actualización del 21-12-2026 |
| 25.11 | Variación de filas, lista de excepciones, cambio de versión de una sola vez y límites de consulta | Adiciones 1 y 8 |
| 26.5 | Lo de RD vive en `apps/backend/api/src/app/markets/do` | Cambio 5 y adiciones 1 y 2 |
| 27 | Seis riesgos nuevos | Cambios 1 y 5 y adiciones 1, 2 y 4 |
| 28 | Reglas nuevas 55 a 59 | Cambios 3, 5, 6 y 9 y adición 5 |
| 29.5 | ADR-0032 para la red como capacidad | Fase 0 |

## Líneas de la versión original que cambiaron

Estas son las únicas líneas de [00-propuesta-original.txt](00-propuesta-original.txt) que no aparecen tal
cual en la versión corregida. Dos de ellas (3.10 y 16.5) se conservan y solo se amplían; las fases se
renumeran. El resto de las 3,215 líneas está igual. Se obtuvo comparando las dos versiones línea por línea.

| Línea en 00 | Sección | Texto original |
|---:|---|---|
| 266 | 3.4 | Representa la frontera técnica de aislamiento. |
| 268 | 3.4 | Su responsabilidad es determinar el contexto de segregación de datos y ejecución. |
| 364 | 3.10 | Una empresa puede existir en el directorio sin ser cliente de VIRTEX ni tener una cuenta activa. |
| 739 | 8.1 | - Organización propietaria del registro local. |
| 740 | 8.1 | - Tenant. |
| 1011 | 10.7 | 2. Organización representada. |
| 1012 | 10.7 | 3. Tenant de origen. |
| 1125 | 11.3 | - Organización emisora. |
| 1126 | 11.3 | - Organización destinataria cuando corresponda. |
| 1127 | 11.3 | - Tenant de origen. |
| 1416 | 13.3 | - Contexto de organización. |
| 1722 | 16.5 | Debe conservar el contexto de tenant y organización conforme al modelo existente. |
| 1740 | 16.7 | `business_authorization_policy`\| Políticas específicas |
| 1741 | 16.7 | `business_authorization_decision`\| Evidencias de decisiones |
| 1742 | 16.7 | `business_authorization_history`\| Historial de autorizaciones |
| 1763 | 16.9 | `business_webhook_subscription`\| Suscripciones |
| 1774 | 16.10 | `business_event_outbox`\| Publicación transaccional |
| 1776 | 16.10 | `business_network_audit`\| Auditoría de operaciones |
| 1787 | 16.11 | - Propietario. |
| 1788 | 16.11 | - Contexto de organización. |
| 1789 | 16.11 | - Contexto de tenant cuando corresponda. |
| 1816 | 17.2 | - No sustituir RLS por `organization_id`. |
| 1817 | 17.2 | - No utilizar la identidad global para evitar controles de tenant. |
| 1831 | 17.3 | - Organización representada. |
| 1832 | 17.3 | - Tenant. |
| 2411 | 24 | Fase 1 — Identidad empresarial global |
| 2443 | 24 | Fase 2 — Directorio y conexiones |
| 2468 | 24 · Fase 2 | - Motor de autorización. |
| 2474 | 24 | Fase 3 — Intercambio documental nativo |
| 2501 | 24 · Fase 3 | - Facturas. |
| 2514 | 24 | Fase 4 — Portal externo |
| 2542 | 24 | Fase 5 — Integraciones externas |
| 2572 | 24 | Fase 6 — Ecosistema empresarial |
| 2836 | 28 | 31. Tenant conserva la frontera técnica de aislamiento. |

## Evidencia

Las cifras del padrón que se citan aquí se midieron sobre el archivo de la DGII del 19/12/2026. Las
mediciones, los scripts y los archivos de terceros están en
[../padron-rnc/evidencias/](../padron-rnc/evidencias/README.md). Las fuentes web que no se pudieron
descargar desde la sesión están en [../fuentes-por-descargar.md](../fuentes-por-descargar.md).
