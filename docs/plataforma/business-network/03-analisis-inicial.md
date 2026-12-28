# VIRTEX Business Network — análisis inicial de la propuesta

**Fecha:** 2026-12-20 · **Estado:** registro del análisis, sin cambios en el código.

Es el análisis que se entregó antes de pulir la propuesta: qué es el archivo de la DGII, qué tiene ya
VIRTEX, qué hace la competencia, qué se debe hacer y qué no, pros y contras, qué problemas resuelve y
cuáles puede crear, y cómo funcionaría. Se conserva completo como registro. Solo se normalizó el nombre
del producto (VIRTEX), se ajustaron los enlaces al código para que funcionen desde esta carpeta, se agregó
la fuente de UPS que faltaba en «Fuentes» y se quitaron las líneas finales de la conversación, que hablaban
de otros trabajos pendientes.

> **Prevalecen [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md) y
> [01-propuesta-corregida.md](01-propuesta-corregida.md).** Al revisar la propuesta línea por línea se
> retiraron siete afirmaciones de este análisis:
>
> 1. Que los nombres de la propuesta chocaban con el doc 02 de arquitectura. Lo que choca son tres reglas
>    de aislamiento (cambio 1).
> 2. Que la «VIRTEX Identity Authority» debía reemplazarse por niveles de evidencia. La propuesta tiene las
>    dos cosas (5.2 y 19.2), y ambas se mantienen.
> 3. Que cada empresa se identificaba por país y número. Hace falta un identificador interno estable (3.1);
>    el RNC es un dato más.
> 4. Empezar con menos estados de conexión. Se mantienen los 8 de 9.2.
> 5. Mandar el directorio al final. Se queda junto con las conexiones; cambia la visibilidad por defecto.
> 6. Recortar el modelo a «unas 10 tablas». Solo se dejan fuera las tablas que duplican lo existente.
> 7. Poner V19 y V24 como requisitos previos. No bloquean nada.
>
> El detalle de cada una está en [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md).
>
> **Actualización del 20-12-2026.** El responsable del producto sube el archivo ya corregido (nombres y
> errores) y pide tomarlo como correcto e íntegro. La limpieza de caracteres y fechas que propone este
> análisis ya no la hace VIRTEX: la carga guarda los valores tal como vienen y solo valida la estructura.
> Ver [el padrón RNC de la DGII](../padron-rnc/README.md), sección 6.4.

---

Ya terminé la investigación. Abajo va el análisis y, al final, lo que me pediste: pros y contras, qué problemas resuelve, cuáles podría crear y cómo va a funcionar.

No cambié nada: ni código, ni documentos, ni commits. El ZIP no está en el repo ni en ninguna base de datos; lo cargué en una base de prueba temporal que ya borré. Las «instrucciones de ejecución» de la propuesta las analicé, pero no las ejecuté.

## La idea en una frase

La propuesta mezcla dos productos que hay que construir por separado:

1. **Registro oficial de contribuyentes:** el padrón de la DGII guardado como dato de referencia de solo lectura, con todas sus versiones. Sirve desde el primer día, aunque nadie más use la red.
2. **Red empresarial:** identidad, conexiones e intercambio de documentos entre empresas. Usa los datos que cada empresa declara y demuestra, y siempre con su consentimiento.

El padrón alimenta la red, porque cada empresa se identifica por su RNC. Pero el padrón no es la red: no hay que crear 800 mil «empresas en VIRTEX» a partir del archivo.

## 1. Qué es realmente el archivo

| Dato | Lo que medí |
|---|---|
| Archivo | `RNC_Contribuyentes_Actualizado_19_Dic_2026.csv`, 117 MB, codificación ISO-8859-1 |
| Filas | 803,417, sin duplicados |
| Columnas | RNC, razón social, actividad, fecha de inicio, estado y régimen. No trae nombre comercial, dirección, teléfono ni código de actividad |
| RNC de 9 dígitos | 508,875. Empiezan por 1 las empresas (456,889), por 4 el gobierno y las entidades sin fines de lucro (50,187) y por 5 personas físicas, al parecer extranjeras (1,799) |
| Cédulas de 11 dígitos | 294,541 personas físicas, con nombre completo |
| Estado | ACTIVO 394,090 · SUSPENDIDO 321,503 · DADO DE BAJA 75,020 · CESE TEMPORAL 11,268 · ANULADO 1,260 · RECHAZADO 276 |
| Régimen | NORMAL 766,529 · RST 36,888 |

Qué significa eso:

- **El 37 % son personas físicas.** Sus datos son personales y caen bajo la Ley 172-13, así que no se pueden buscar ni mostrar como los de una empresa.
- **Un RNC de 9 dígitos no siempre es una empresa:** los que empiezan por 5 son personas físicas.
- **El dígito verificador no siempre acierta.** 5 RNC y 40 cédulas que están en el padrón fallan el cálculo. Si se valida primero con el cálculo, se rechazan contribuyentes reales.
- **La calidad es irregular:**
  - hay letras dañadas por la codificación: 455 nombres traen «¥» donde va «Ñ», 114 traen «¤» donde va «ñ», y aparece «\x90» donde va «É»;
  - 17,034 nombres tienen espacios de más al principio o al final;
  - 68,164 fechas están vacías y hay años como 1005 o 2048;
  - las actividades son 2,179 textos cortados y sin código, y 24,757 filas no tienen actividad;
  - hay un RNC de 8 dígitos.
- **Es la foto de un solo día.** Que un número no aparezca no significa que no exista: puede ser un registro nuevo o una persona inscrita que no es contribuyente.
- **El tamaño es pequeño para PostgreSQL.** En la base de prueba:
  - la carga tardó 2.85 s;
  - ocupa 247 MB con índices;
  - la búsqueda por número tarda 0.06 ms;
  - la búsqueda por nombre, con 10 resultados, tarda unos 96 ms; «distribuidora pena» encontró «DISTRIBUIDORA PEÑA D&S SRL».

En su foro de ayuda, la DGII dice que no ofrece una API para esta consulta y que `api.digital.gob.do` no está en operación. Aun así, VIRTEX lo llama hoy en [tax-id-registry.ts:28](../../../apps/backend/api/src/app/localization/drivers/do/tax-id-registry.ts#L28). Además, esa llamada le enviaría a un tercero los RNC de los clientes de cada empresa que usa VIRTEX.

## 2. Lo que VIRTEX ya tiene y hay que reutilizar

- **Separación por empresa (doc 02):**
  - `organizations` es la entidad legal y la llave con la que la base separa los datos de cada empresa (RLS);
  - `control_plane.subscriber_organizations` es quien contrata;
  - `organization_subsidiaries` es el grupo de empresas.
- **Facturación electrónica (e-CF) entre empresas:** ya existen
  - la consulta al directorio de la DGII ([dgii-directory.service.ts](../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-directory.service.ts));
  - la recepción con acuse y aprobación comercial ([dgii-receptor.service.ts](../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-receptor.service.ts));
  - el envío de la e-CF al receptor del comprador ([dgii-counterparty-delivery.reconciler.ts](../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-counterparty-delivery.reconciler.ts)).
- **Identidad y calidad de datos:**
  - el catálogo de documentos de identidad, con el dígito verificador de cada país ([identity.ts](../../../apps/backend/api/src/app/markets/contracts/identity.ts));
  - la detección de duplicados ([duplicate-matching.ts](../../../apps/backend/api/src/app/ai/data-quality/duplicate-matching.ts)).
- **Tablas compartidas por todas las empresas:** la lista de tablas globales de [tenant-table-classification.ts](../../../apps/backend/api/src/app/shared/tenancy/tenant-table-classification.ts).
- **Pendientes del doc 15:**
  - V19, terceros con rol: un solo registro por tercero, sin duplicar clientes y proveedores;
  - V24, acceso delegado.
- **Bases que la red necesita y todavía no existen:**
  - ADR-0009: una bandeja de salida de eventos común para todo el sistema (hoy solo la tiene lo fiscal);
  - ADR-0017: API pública y notificaciones firmadas (webhooks);
  - ADR-0006 y ADR-0021: un servicio central de inicio de sesión para usuarios de fuera.

## 3. Qué hace la competencia

| Quién | Cómo funciona | Qué tomar | Qué evitar |
|---|---|---|---|
| SAP Business Network | Perfil con número fiscal obligatorio (sin él, la cuenta se suspende); se puede ocultar de las búsquedas; conecta compradores con proveedores | Número fiscal obligatorio; opción de ocultarse | Cobrar a los proveedores; mucha complejidad |
| Coupa | Portal gratis para proveedores; registro fiscal obligatorio; cobra aparte por la verificación («Coupa Verified») | Portal gratis para la otra empresa | Cobrar la verificación: UPS, por ejemplo, les dice a sus proveedores que no hace falta pagarla |
| BILL | Directorio por nombre; los perfiles privados solo se conectan con su código de red; compara tu lista de proveedores con su red | Crecer a partir de la lista que ya tienes; código privado | — |
| QuickBooks Business Network | Buscar e invitar; hay que conectarse antes de mandar facturas; reglas contra el spam; los datos no se verifican | Conexión previa; reglas contra el spam | Datos sin verificar |
| Xero a Xero | Cada empresa tiene una clave privada de red; la factura llega como borrador de compra | Todo llega como borrador | — |
| Peppol | Separa dos consultas: qué documentos puede recibir una empresa y quién es (directorio voluntario); que no aparezca no significa que no se le pueda enviar | Separar «quién eres» de «qué puedes recibir»; participación voluntaria | — |
| Brasil y Perú | Publican el padrón completo y los sistemas lo guardan localmente | Es el mismo modelo que te propongo | — |
| Sistemas en RD | Módulos de Odoo que copian datos de la web de la DGII; APIs no oficiales que revenden el padrón | — | Depender de copiar la web o de terceros |

Hay dos tipos de red:

- **Las grandes redes de compras (SAP, Coupa):** son potentes, pero pesadas, y les cobran a los proveedores.
- **Las redes de pequeñas y medianas empresas (BILL, QuickBooks, Xero):** crecen con los clientes y proveedores que cada empresa ya tiene, exigen conectarse primero y entregan todo como borrador.

En RD no encontré ningún sistema que junte las tres cosas: el padrón guardado localmente con su historial, una red de conexiones y la e-CF integrada. Ese es el espacio de VIRTEX.

## 4. Cómo construir el registro oficial

**Dónde se guarda**
- En la capa central de VIRTEX que comparten todas las empresas (el control plane), como tabla global registrada en `GLOBAL_TABLES`. No lleva `organization_id`, porque no pertenece a ninguna empresa cliente.
- Separada por país desde el principio. Brasil y Perú publican padrones parecidos; añadirlos sería escribir un lector nuevo para cada formato.
- Si VIRTEX llega a funcionar en varias regiones, la capa central sería la fuente y cada región tendría una copia de solo lectura. Hoy hay una sola región.
- El archivo original se guarda cifrado en el almacenamiento de archivos, durante el tiempo que diga el abogado. Nunca va al repositorio, a los datos iniciales ni a las pruebas automáticas. Las pruebas usan datos inventados `QA-`.

**Modelo mínimo: 4 tablas**
- *Versiones del archivo:* cada archivo recibido, con:
  - su huella digital (hash), que permite saber si es igual al anterior;
  - la fecha y el número de filas;
  - la lista exacta de columnas;
  - el origen: descarga automática o carga manual, y quién lo subió;
  - el estado: recibido, en revisión, en cuarentena, aplicado o rechazado.
- *Registro vigente:* una fila por país y número, con:
  - el valor original y el corregido;
  - el tipo de documento, la clase de contribuyente y la forma jurídica (SRL, SA, etc.);
  - el nombre preparado para búsquedas;
  - el estado y el régimen;
  - si pasa el dígito verificador y si desapareció del padrón.
- *Historial:* cada cambio, con sus fechas. Así se puede responder: «¿estaba activo este proveedor el día que le compré?».
- *Cuarentena:* las filas rechazadas, con el motivo.

**Carga diaria**
1. **Obtener el archivo.** Una tarea automática descarga el ZIP oficial de dgii.gov.do. Si la DGII bloquea las descargas automáticas (puede hacerlo), se envía una alerta y un administrador de VIRTEX lo sube a mano desde la consola interna. En desarrollo no se descarga nada; solo se usan archivos `QA-`.
2. **Revisarlo como archivo no confiable:**
   - límite de tamaño al descomprimir, para que un ZIP manipulado no llene el disco;
   - un solo archivo dentro, con el nombre esperado;
   - comprobar la codificación y la huella digital.

   Si la huella es igual a la del último archivo aplicado, no hace nada más.
3. **Corregir los datos** con una sola función, la misma que usa la detección de duplicados:
   - reparar las letras dañadas con una tabla de equivalencias comprobada;
   - unificar espacios y apóstrofes;
   - separar la forma jurídica y quitar acentos y sufijos del nombre que se usa para buscar;
   - dejar vacías las fechas imposibles, pero guardar el valor original;
   - marcar los números que fallan el dígito verificador, sin rechazarlos.
4. **Revisar el archivo completo:**
   - las columnas deben ser exactamente las esperadas;
   - el número de filas no puede bajar más de un porcentaje fijo (por ejemplo, 2 %) respecto al archivo anterior;
   - hay un tope de cambios de estado por día.

   Si algo falla, el archivo queda en cuarentena, se envía una alerta y el padrón vigente no se toca. Así, un archivo cortado no da de baja a medio país.
5. **Aplicar los cambios.** Solo se aplican las diferencias, todas juntas o ninguna, y nunca corren dos cargas a la vez. Nada se borra: lo que desaparece del padrón se marca. Para deshacer, se vuelve a aplicar el archivo anterior.
6. **Avisar.** El sistema revisa, empresa por empresa y solo dentro de los datos de cada una, si algún cliente o proveedor suyo cambió de estado o de régimen, y genera alertas.
7. **Vigilar.** Hay métricas de cada paso y una alerta si el padrón tiene más de 48 horas sin actualizarse.

**Acceso y búsqueda, pensados para que nadie pueda copiar el padrón**
- El usuario de base de datos de la aplicación (`virtex_app`) no puede leer las tablas directamente. Solo puede hacer tres consultas limitadas:
  - buscar un número exacto;
  - buscar empresas por nombre, con un máximo de 10 resultados;
  - consultar el estado de una lista corta de números, para las alertas.

  Así, aunque una pantalla tenga un error, la base no deja sacar el padrón completo.
- Por nombre solo se buscan empresas, gobierno y entidades sin fines de lucro. Una persona física solo aparece si se escribe su número exacto.
- La búsqueda empieza a partir de 3 letras, no tiene más páginas ni exportación, limita cuántas consultas hace cada usuario y cada empresa, y registra los patrones sospechosos.
- El nombre de búsqueda se prepara al cargar el archivo, así que el índice de búsqueda por parecido se construye sobre un texto ya limpio. Para eso hacen falta dos extensiones de PostgreSQL (`pg_trgm` y `unaccent`).
- Cada resultado dice la fuente y la fecha: «según el padrón de la DGII del 19/12/2026».
- Al exportar a Excel, las celdas que empiezan con `=`, `+`, `-` o `@` se protegen para que Excel no las ejecute como fórmulas.
- **Pruebas:**
  - casos inventados con cada defecto real que encontré: letras dañadas, fechas, dígito verificador, el número de 8 dígitos, columnas cambiadas y archivo cortado;
  - la carga completa en PostgreSQL;
  - una prueba con un millón de filas inventadas.

**Dónde se usa en VIRTEX**
- Un componente de consulta de RNC para RD (en `markets/do`) lee el padrón local. Reemplaza la llamada a `api.digital.gob.do`, y los RNC de tus clientes dejan de salir de VIRTEX.
- La validación cambia de orden:
  1. primero se busca el número en el padrón; si está, es válido aunque falle el dígito verificador, y se marca como excepción;
  2. si no está, el dígito verificador dice si el formato es inválido o si el número simplemente no aparece en el padrón de esa fecha.
- **Alta de clientes y proveedores:** completa la razón social, el estado y el régimen, y avisa si ese RNC ya está registrado.
- **Facturas e-CF:** antes de emitir una factura de crédito fiscal, comprueba que el comprador exista y en qué estado está. Con el directorio de la DGII, que ya está integrado, sabe además si puede recibir e-CF.
- **Reportes 606 y 607:** revisa los RNC antes de generarlos.
- **Alta de una empresa en VIRTEX:** completa los datos de la propia empresa.
- **Alertas** cuando un cliente o proveedor cambia de estado. Si se advierte o se bloquea, lo decide cada empresa (verificar con contador local).
- **Base de la red:** el padrón permite decir «existe ante la DGII», nunca «empresa verificada».
- **Más adelante, el mismo mecanismo sirve para otras listas públicas:**
  - la lista de emisores electrónicos de la DGII;
  - el Registro de Proveedores del Estado de la DGCP. Son datos abiertos con una licencia (ODbL) que obliga a citar la fuente; verificar con abogado local.

**Lo legal: verificar con abogado local antes de salir a producción (el desarrollo con datos `QA-` puede avanzar)**
- **Ley 172-13:** el artículo 27 dice que no hace falta consentimiento para datos de fuentes de acceso público. Pero el artículo 45 define esas fuentes de forma estrecha y no está claro que la lista de la DGII entre. El artículo 44 exige consentimiento para añadir datos.
- **Además:** el artículo 47 del Código Tributario (reserva de la información) y los términos de uso del sitio de la DGII.
- **Mientras tanto, diseñarlo como si aplicara la lectura más estricta:**
  - usarlo solo con fines fiscales y guardar lo mínimo;
  - no añadir datos a las personas;
  - definir cuánto tiempo se guarda;
  - tener un proceso para pedidos de acceso, corrección y eliminación, que remita a la DGII como fuente.

## 5. La propuesta: qué se mantiene, qué se corrige y qué no se hace

**Lo que está bien pensado y se mantiene**
- Los cinco pilares: identidad, descubrimiento, relaciones, intercambio e interoperabilidad.
- Separar la identidad global de una empresa del registro de cliente o proveedor que cada empresa tiene en su VIRTEX.
- Conexiones con consentimiento, que se pueden revocar y quedan registradas.
- Reclamos y disputas sobre quién es dueño de una empresa, sin fusiones automáticas.
- Privacidad del directorio y protección contra quien intente recorrerlo entero.
- Bandeja de salida de eventos, y que repetir un envío no duplique nada.
- El estado «planeado», el ADR-0025, no duplicar módulos y no tomar decisiones comerciales sin ti.

**Lo que hay que corregir**

1. **Los nombres no coinciden con el doc 02.** Es lo más importante. Así se corresponden:

   | Propuesta | VIRTEX |
   |---|---|
   | Legal Entity | `organizations` (la llave que separa los datos de cada empresa) |
   | Organization | `control_plane.subscriber_organizations` |
   | Tenant | `control_plane.tenants` |
   | Group | `organization_subsidiaries` (un grupo vive dentro de un mismo VIRTEX contratado) |
   | Establishment | las sucursales propias; las direcciones de entrega van en el perfil del socio |
   | Local Business Partner | el tercero con rol (V19) |
   | Global Business Identity | nuevo: país + número, en la capa central |

   La regla de la propuesta «no sustituir RLS por organization_id» contradice el doc 02. En VIRTEX, la separación de datos ya se hace por `organization_id` y debe seguir así. La red añade una capa global encima, sin tocar esa separación.
2. **La identidad global se crea solo cuando hace falta:** cuando una empresa se une, la reclama o alguien la invita. No se crea una por cada fila del padrón, así nadie ve perfiles vacíos que hagan creer que una empresa está en la red.
3. **Niveles de evidencia en lugar de una «autoridad de identidad».** VIRTEX no certifica empresas; dice qué comprobó:

   | Nivel | Qué significa |
   |---|---|
   | N0 | La empresa lo declaró |
   | N1 | Existe en el padrón de la DGII, en tal fecha |
   | N2 | Demostró que controla esa empresa |
   | N3 | Una persona revisó sus documentos societarios (verificar con abogado local) |

   - **Cómo se llega a N2:** la empresa emite desde VIRTEX facturas e-CF que la DGII aceptó (la DGII solo acepta e-CF firmadas por alguien autorizado para ese RNC), o verifica que es dueña de un dominio de correo. La prueba con e-CF solo existe en RD; la competencia internacional no la tiene.
   - Nunca se muestra «verificada» sin decir qué se verificó, y la verificación no se cobra.
4. **Un solo dueño por empresa,** que necesita nivel N2 e inicio de sesión con doble factor. Las firmas contables actúan con acceso delegado (V24), nunca como dueñas. Si dos reclaman la misma empresa, se abre una disputa que revisa una persona.
5. **Menos estados de conexión al principio:**
   - pendiente, que pasa a aceptada, rechazada o vencida;
   - aceptada, que se puede suspender y reactivar;
   - revocada, que es definitiva.

   «Borrador» y «en revisión» solo hacen falta si una empresa exige aprobación interna, y para eso ya existe el motor de flujos de aprobación. Cada conexión define qué tipos de documento se pueden mandar y en qué dirección.
6. **Permisos: ampliar lo que ya define el ADR-0007, sin un motor nuevo.** Un usuario puede enviarle un tipo de documento a la empresa B si se cumplen dos cosas:
   - tiene el permiso de red para ese documento;
   - hay una conexión aceptada con B que permite ese documento.

   Eso ya cubre los permisos por relación. Un motor especializado solo se justificaría si aparecen reglas en cadena (A autoriza a B, que autoriza a C).
7. **La capa central solo reparte; no guarda el contenido:**
   - el documento sale de la bandeja de salida del que lo envía y se escribe en la bandeja de entrada del que lo recibe, dentro de los datos de esa empresa;
   - en la capa central solo quedan identificadores, estados y huellas digitales;
   - así, los datos siguen en su sitio, y un fallo en la capa central no expone documentos.
8. **La factura e-CF va siempre por la DGII.** Usa el flujo oficial que ya existe, aunque las dos empresas usen VIRTEX. La red solo la relaciona con la orden y el despacho; no hay un segundo camino.
9. **Todo lo que se recibe llega como borrador,** igual que en Xero:
   - una orden de compra llega como pedido de venta en borrador;
   - una factura llega como factura de compra en borrador.

   Nada se contabiliza solo.
10. **Las operaciones entre empresas del mismo grupo no son la red.** Siguen en el módulo `intercompany`. La red es para empresas que tienen VIRTEX contratados por separado.
11. **Es una función de toda la plataforma, no de un vertical.** La usan todos los verticales:
    - retail y restaurantes compran a distribuidores;
    - farmacia recibe despachos con lote y vencimiento;
    - las firmas trabajan con acceso delegado.

    Se registra en el catálogo de funciones compartidas (`SHARED_CAPABILITIES`) como planeada.
12. **Unas 10 tablas en lugar de más de 40:**
    - **En la capa central:** identidades, reclamos con su evidencia, perfiles, invitaciones, conexiones con su historial y los datos de reparto.
    - **Dentro de cada empresa:** el vínculo entre su cliente o proveedor y la identidad global, y las bandejas de entrada y salida.

    Los borradores usan las tablas que ya existen para pedidos y facturas. Lo demás se añade cuando haya un caso real que lo necesite.

**Lo que no hay que hacer**
- Cargar el padrón como si fueran empresas de la red, ni crear perfiles vacíos.
- Buscar personas físicas por nombre.
- Exportar o listar el padrón completo desde VIRTEX.
- Usar APIs no oficiales o copiar datos de la web de la DGII en cada consulta.
- Dar más peso al dígito verificador que al padrón.
- Construir los formatos de intercambio internacionales (cXML, X12, EDIFACT, AS2, Peppol) sin un cliente que lo exija:
  - si llega ese cliente, conviene contratar un proveedor certificado de AS2 antes que hacerlo en casa;
  - en Latinoamérica, lo que de verdad conecta a las empresas es el sistema de facturación electrónica de cada país, y eso ya está modelado en `einvoicing/regimes`.
- Un servicio separado para el intercambio o microservicios: va como un módulo más dentro de la aplicación (ADR-0003).
- Un motor de permisos aparte.
- Calificaciones o reputación pública de empresas.
- Fusiones automáticas de empresas.
- Cambiar solos los datos bancarios de un proveedor a partir de la red.
- Mover o guardar dinero entre empresas: eso exigiría una autorización regulatoria (verificar con abogado local).
- Duplicar clientes y proveedores en lugar de usar V19.
- Marcar algo como disponible sin pruebas.
- Mezclar en el mismo registro el dato oficial (padrón) con lo que declara la empresa (perfil).
- Revelar qué empresas usan VIRTEX.

## 6. Plan por fases

Cambié el orden de la propuesta:

- el padrón va primero, porque sirve solo;
- las bases técnicas se hacen al mismo tiempo;
- el directorio y los formatos internacionales quedan para el final.

| Fase | Qué entrega | Necesita antes |
|---|---|---|
| 0. Decisiones | Un documento de decisión (ADR) para la red, con la tabla de nombres, y otro para el registro oficial. Además: análisis de amenazas, evaluación de impacto en la privacidad, opinión del abogado y las funciones registradas como planeadas | — |
| 1. Padrón | Carga diaria con historial y cuarentena, consola de administración, búsqueda, reemplazo de la consulta a `api.digital.gob.do`, uso en clientes y proveedores, e-CF y 606/607, y alertas | Fase 0. La opinión del abogado bloquea la salida a producción, no el desarrollo |
| 2. Bases técnicas | Bandejas de entrada y salida comunes, V19, V24 e inicio de sesión para usuarios de fuera | Nada. Sirven a todo el sistema y avanzan al mismo tiempo que la fase 1 |
| 3. Identidad y conexiones | Identidad creada cuando hace falta, niveles N1 y N2, perfil privado, invitaciones (por RNC, correo o clave de red), conexiones, y vínculo con clientes y proveedores que VIRTEX sugiere y una persona confirma | Fases 1 y 2 |
| 4. Intercambio | Orden de compra que llega como pedido en borrador, confirmación, aviso de despacho, relación con la e-CF, cruce de orden, recepción y factura, y avisos de pago | Fase 3 |
| 5. Empresas que no usan VIRTEX | Correo con enlace seguro y portal con usuario externo; la empresa puede reclamar su identidad y pasar a cuenta | Fases 2 y 4 |
| 6. API pública | Acceso para aplicaciones de terceros, claves y notificaciones firmadas (ADR-0017) | Fase 2 |
| 7. Directorio | Solo las empresas que decidan aparecer, buscables por actividad y zona, sin calificaciones | Fase 3 y que los clientes lo pidan |
| 8. Formatos internacionales | cXML, Peppol y EDI/AS2 | Un cliente que lo exija |

Cada fase se cierra como el resto del proyecto: con pruebas, incluidas las que comprueban que una empresa no ve los datos de otra, y con fotos en vivo.

## 7. Decisiones que necesito de ti

1. **Quién ve a quién en la red.** Te recomiendo:
   - personas físicas: siempre privadas;
   - empresas: solo las ve en la red quien ya las tiene como cliente o proveedor;
   - directorio público: solo si la empresa lo activa.
2. **Portal gratis para las empresas que no usan VIRTEX.** Es una decisión comercial. Te recomiendo que sí, como hacen Coupa y SAP: es lo que trae empresas nuevas.
3. **Alcance.** Te recomiendo empezar por RD (padrón y e-CF), pero con el país incluido en el diseño desde el primer día.
4. **Advertir o bloquear** cuando un cliente o proveedor está suspendido o dado de baja. Te recomiendo advertir por defecto y que cada empresa pueda cambiarlo (verificar con contador local).
5. **Opinión del abogado y tiempo de guarda** de los archivos originales. Hasta tener esa opinión, guardaría solo los últimos 90 días.
6. **Formatos internacionales (EDI y Peppol).** Te recomiendo construirlos solo cuando un cliente los exija.

## Pros y contras

**Pros**
- **El padrón sirve desde el primer día, sin esperar a la red:** clientes y proveedores con datos correctos, alertas y menos escritura a mano.
- **Independencia y privacidad:** no se depende de APIs no oficiales, y los RNC de tus clientes no salen de VIRTEX.
- **Velocidad:** las búsquedas tardan milisegundos y no dependen de que el sitio de la DGII esté disponible.
- **Historial con fecha y fuente,** útil para auditorías.
- **Diferenciación en RD:** padrón, e-CF y red en un mismo sistema.
- **Crecimiento propio:** cada empresa trae a sus clientes y proveedores.
- **Trazabilidad entre empresas:** órdenes, despachos y facturas quedan relacionados.
- **Prueba de identidad con e-CF,** algo que solo existe en RD.
- **Una base reutilizable** para el portal de proveedores, la API pública y las integraciones.

**Contras**
- **Más riesgo de seguridad:** por primera vez pasan datos de una empresa a otra, aunque de forma controlada.
- **Dependencia de la DGII:** puede cambiar el formato sin avisar o bloquear la descarga, y la calidad de los datos es irregular.
- **Obligaciones legales** por los datos de personas físicas.
- **Trabajo de operación nuevo:** disputas, abusos, soporte a empresas de fuera y revisión manual para el nivel N3.
- **La red tarda en dar valor:** primero hay que terminar las bases (bandejas, V19, V24 e inicio de sesión central).
- **Difícil al principio:** si tus socios no usan VIRTEX, la red aporta poco. El correo y el portal ayudan.
- **Los formatos internacionales son caros de mantener;** por eso van al final.

## Problemas que resuelve

1. La validación de RNC llama a un servicio que, según la DGII, no funciona.
2. Esa llamada enviaría los RNC de tus clientes a un tercero.
3. Razones sociales mal escritas, RNC inválidos y clientes o proveedores duplicados.
4. Seguir trabajando, sin saberlo, con clientes o proveedores suspendidos o dados de baja.
5. Escribir dos veces lo mismo cuando las dos empresas usan VIRTEX.
6. No poder seguir una orden hasta su despacho y su factura entre dos empresas.
7. Empresas atendidas por correo y PDF, sin confirmación de que recibieron el documento.
8. Firmas contables que usan la contraseña del cliente en lugar de un acceso delegado.
9. Empresas que se dan de alta en VIRTEX con sus propios datos mal escritos.

## Problemas que podría crear y cómo se evitan

| Problema | Cómo se evita |
|---|---|
| Un archivo cortado da de baja a miles de empresas | Topes de cambios, cuarentena, aplicar todo o nada, no borrar y poder volver al archivo anterior |
| La DGII cambia el formato | Comprobar las columnas exactas, un lector por versión del formato y alerta |
| Un dato viejo lleva a una mala decisión | Mostrar siempre fuente y fecha, alerta a las 48 horas, y advertir en lugar de bloquear |
| «No aparece» se entiende como «no existe» | Un mensaje claro, y se puede continuar |
| Alguien usa VIRTEX para copiar el padrón | Solo consultas limitadas en la base, 10 resultados, límites de uso, sin exportación y sin buscar personas |
| Se descubre quién usa VIRTEX | Privado por defecto; solo te ve quien ya te tiene como cliente o proveedor, con límites de uso |
| Alguien reclama una empresa que no es suya | Niveles de evidencia, dueño solo con N2 y disputas revisadas por una persona |
| Fraude con cambio de cuenta bancaria | Volver a iniciar sesión, aviso a todas las empresas conectadas, un plazo de espera y nunca cambiarla solo |
| Spam o engaños con invitaciones | Límites por empresa, opción de bloquear y denunciar, y nivel de evidencia visible |
| Un error deja ver datos de una empresa a otra | La capa central no guarda contenido, la entrega se hace dentro de los datos del que recibe y se amplían las pruebas de separación entre empresas (T1–T7) a la red |
| Archivos con virus | El escaneo de archivos que ya existe, revisión del formato y límites de tamaño |
| Dos versiones distintas de la misma factura | La e-CF solo viaja por la DGII |
| Algo se contabiliza por error | Todo llega como borrador |
| Incumplir la Ley 172-13 | Opinión legal antes, datos mínimos, sin búsqueda de personas y un proceso para atender pedidos |
| La red retrasa los verticales | El padrón es independiente, y la red empieza cuando sus bases estén listas |
| Fórmulas peligrosas al exportar a Excel | Proteger las celdas que empiezan con `=`, `+`, `-` o `@` |

## Cómo va a funcionar

En el diagrama, A es la empresa que compra y B la que vende. La orden sale de la bandeja de salida de A, la capa central la reparte y llega a la bandeja de entrada de B. La factura vuelve de B a A por la DGII.

```
DGII ── ZIP diario ──▶ ┌─── control plane (global) ───┐
                       │ Registro oficial (padrón)    │
                       │ Red: identidades, conexiones │
                       │ enrutador sin contenido      │
                       └────▲─────────────────┬───────┘
                     outbox │                 │ inbox
               ┌────────────┴─┐          ┌────▼─────────┐
               │ A compradora │          │ B proveedora │
               │ orden compra │          │ pedido       │
               │              │          │ (borrador)   │
               │ factura      │◀─ e-CF ──│ factura e-CF │
               │ (borrador)   │ vía DGII │              │
               └──────────────┘          └──────────────┘
```

**Cada madrugada**
1. Se descarga el ZIP oficial, o lo sube un administrador si la DGII bloquea la descarga.
2. Se revisan el tamaño, el contenido y la huella digital. Si el archivo no cambió, termina ahí.
3. Se corrigen y validan los datos. Si algo no cuadra, el archivo va a cuarentena, se envía una alerta y el padrón vigente sigue igual.
4. Se aplican los cambios y se guarda el historial.
5. Cada empresa recibe alertas solo sobre sus propios clientes y proveedores, por ejemplo: «Tu proveedor X pasó a SUSPENDIDO según la DGII del 19/12/2026».

**Al crear un cliente o proveedor**
1. Escribes «distribuidora pe» y ves hasta 10 empresas, con su RNC, estado y régimen.
2. Eliges una y los datos se completan solos. Si ya tienes ese RNC registrado, VIRTEX te avisa.
3. Si escribes una cédula, solo hay resultado cuando el número coincide exacto.
4. Si el número no aparece, VIRTEX te avisa y puedes seguir.

**Al facturar**
Antes de emitir una factura e-CF de crédito fiscal, VIRTEX revisa:
- en el padrón, que el comprador exista, y su estado y régimen;
- en el directorio de la DGII, si puede recibir e-CF.

Si algo no está bien, te avisa antes de enviarla.

**Al entrar en la red**
1. La empresa A activa su identidad en la red, asociada a su RNC. Obtiene el nivel N1 porque aparece en el padrón.
2. Obtiene el nivel N2 cuando la DGII le acepta una e-CF emitida desde VIRTEX, o cuando verifica su dominio de correo.
3. El dueño entra con doble factor y elige quién puede verla.

**Al conectar**
1. VIRTEX compara los clientes y proveedores de A con la red y le dice, por ejemplo: «3 de tus proveedores están en VIRTEX». Solo muestra los que aceptan conexiones.
2. A pide la conexión y dice qué se va a intercambiar: por ejemplo, enviar órdenes y recibir confirmaciones, despachos y avisos de pago.
3. B acepta. Cada empresa confirma a qué cliente o proveedor suyo corresponde la otra: VIRTEX lo sugiere y una persona lo confirma.
4. Si B no usa VIRTEX, recibe una invitación por correo y trabaja desde el portal.

**De la orden a la factura**
1. A aprueba una orden para B. En ese mismo momento queda registrada en su bandeja de salida.
2. La capa central comprueba que la conexión existe y permite ese documento, y lo deja en la bandeja de entrada de B. B lo ve como pedido en borrador.
3. B confirma, despacha (en farmacia, con lote y vencimiento) y factura con e-CF por la DGII, como hoy.
4. A recibe la e-CF por la vía oficial. VIRTEX la relaciona con la orden y la recepción, y la deja como factura de compra en borrador hasta que A la aprueba.
5. Si algo falla, VIRTEX lo reintenta sin duplicar nada, deja el envío en una lista de errores y envía una alerta. Las dos empresas ven en qué punto está.

**Firma contable**
El cliente le da acceso delegado (V24), limitado por módulo, acción y fechas. La firma trabaja en su nombre sin ser dueña. Si el cliente lo revoca, el acceso deja de funcionar en la siguiente acción.

**Desconexión**
Cualquiera de las dos empresas puede revocar la conexión. Lo ya entregado se queda en las dos, porque son registros contables, pero no llega nada nuevo.

## Fuentes

- **DGII (foro de ayuda):** [listado de RNC](https://ayuda.dgii.gov.do/conversations/discusiones/listado-rnc-contribuyentes/676564256bc4e346ab00b470), [web service para RNC y cédula](https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221), [API de consulta](https://ayuda.dgii.gov.do/conversations/discusiones/api-consulta-rnccedula/68a4e3057461a7771d2f7399), [API de MegaPlus](https://ayuda.dgii.gov.do/conversations/discusiones/megaplus-lanza-la-api-de-consulta-de-datos-dgii-megaplus-api/690d3f8063b13c77ec4cf3e1).
- **SAP Business Network:** [3172768](https://userapps.support.sap.com/sap/support/knowledge/en/3172768), [3514630](https://userapps.support.sap.com/sap/support/knowledge/en/3514630), [3756207](https://userapps.support.sap.com/sap/support/knowledge/en/3756207).
- **Coupa:** [Coupa Verified](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/get-started-with-the-csp/programs-for-you/coupa-verified), [registro fiscal](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/set-up-the-csp/financial-setup/tax-registration); lo de UPS viene de su [guía para proveedores del portal de Coupa](https://about.ups.com/content/dam/upsstories/assets/supplier-documents/training/united-states/UPS-CSP%20Getting%20Started%20Supplier%20Training%20Guide-R37s.11.2023a.pdf).
- **BILL:** [la red](https://developer.bill.com/docs/bill-network), [conectar con un proveedor](https://developer.bill.com/docs/connecting-with-a-bill-network-vendor), [reglas de la red](https://bill.com/legal/network-rules).
- **QuickBooks:** [Business Network](https://quickbooks.intuit.com/learn-support/en-us/help-article/vendor-management/learn-quickbooks-business-network/L8RZ42iRj_US_en_US), [visibilidad](https://quickbooks.intuit.com/learn-support/en-us/help-article/business-profile/manage-connections-visibility-quickbooks-business/L220rRy7D_US_en_US).
- **Xero:** [Xero a Xero](https://productideas.xero.com/forums/939198/suggestions/47768777).
- **Peppol:** [Lookup Service](https://peppol.org/tools-support/peppol-lookup-service/), [Directory](https://directory.peppol.eu/public/locale-en_US/menuitem-docs-introduction).
- **Brasil y Perú:** [CNPJ en datos abiertos](https://dadosabertos.rfb.gov.br/CNPJ/dados_abertos_cnpj/), [padrón reducido de RUC](http://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html).
- **Odoo en RD:** [rnc_validation](https://apps.odoo.com/apps/modules/9.0/rnc_validation), [pragmatic_ncf_validate](https://apps.odoo.com/apps/modules/14.0/pragmatic_ncf_validate).
- **Ley 172-13:** [texto publicado por la OGTIC](https://old.ogtic.gob.do/wp-content/uploads/2025/02/Ley172-13-sobre-proteccion-de-Datos-Personales.pdf).
