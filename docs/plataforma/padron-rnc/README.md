# Padrón RNC de la DGII — capacidad general del mercado RD

**Fecha:** 2026-12-20 · **Estado:** propuesta (`planned`), sin cambios en el código ·
**Decisión:** [ADR-0047](../../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md) (propuesta) ·
Todo lo regulatorio queda **a verificar con contador o abogado local**.

El archivo de contribuyentes que publica la DGII sirve y hace falta. Es la única fuente oficial que dice de
quién es un RNC o una cédula y en qué estado está, porque la DGII no tiene API para eso. Trae a todos los
contribuyentes, en todos sus estados y al día. No trae a los «RNC Registrados» ni, en el formato que se
midió, el nombre comercial.

No hace falta una API de terceros, y no se recomienda: todas sacan el dato de la misma DGII, y habría que
enviarles los RNC de los clientes y proveedores de cada tenant.

El padrón es una **capacidad general del mercado RD**: lo usan el alta de la empresa, la ficha de clientes y
proveedores, la elección del comprobante, la caja, las compras, los formatos de envío a la DGII y, más
adelante, [VIRTEX Business Network](../business-network/README.md), que es un consumidor más y nunca lo
usa como directorio.

Las cifras de este documento se midieron sobre el archivo completo. Las mediciones, los scripts que las
producen y los archivos de terceros consultados están en [evidencias/](evidencias/README.md).

---

## 1. Qué trae el archivo

Archivo medido: `RNC_Contribuyentes_Actualizado_19_Dic_2026.csv` (dentro de `RNC_CONTRIBUYENTES_1.zip`),
ISO-8859-1, separado por comas, 803,417 filas sin identificadores repetidos y sin filas mal formadas.
Sus seis columnas: RNC, RAZÓN SOCIAL, ACTIVIDAD ECONÓMICA, FECHA DE INICIO OPERACIONES, ESTADO y RÉGIMEN DE
PAGO. Su nombre, tamaño y huella están en [evidencias/archivo-dgii.md](evidencias/archivo-dgii.md).

| Quién | Filas | Activas |
|---|---:|---:|
| Empresas (RNC de 9 dígitos que empieza por 1) | 456,889 | 210,089 |
| Estado y entidades sin fines de lucro (empieza por 4) | 50,187 | 31,660 |
| Personas con RNC (empieza por 5) | 1,799 | 205 |
| Personas con cédula (11 dígitos) | 294,541 | 152,136 |
| RNC de 8 dígitos | 1 | 0 |
| **Total** | **803,417** | **394,090** |

- **Están todos los estados, no solo los activos:** ACTIVO 394,090; SUSPENDIDO 321,503; DADO DE BAJA
  75,020; CESE TEMPORAL 11,268; ANULADO 1,260; RECHAZADO 276.
- **Régimen de pago:** NORMAL 766,529; RST 36,888.
- **Está al día.**
  - La fecha de inicio más reciente que no está en el futuro es el 18/12/2026, un día antes de la fecha del
    archivo.
  - Hay 2,126 inicios en noviembre de 2026 y 773 en diciembre.
  - Por fecha de inicio entran unas 30,000 al año (de 23,516 en 2020 a 37,570 en 2021).
  - La DGII habla en su foro de ayuda de un FTP que se actualiza a diario.
- **Prueba con empresas conocidas.** Aparecen las 14 que se buscaron por su razón social: Banco Popular
  (101010632), Banreservas (401010062; al buscarlo por nombre salen primero dos registros viejos anulados,
  402001589 y 101629088), Cervecería Nacional Dominicana (101003723), Compañía Dominicana de Teléfonos
  (101001577), Altice (101618787), EDESUR (101821248), EDENORTE (101821256), EDEESTE (101820217), la DGII
  (401506254), Centro Cuesta Nacional (101019921), Grupo Ramos (101796822), el Banco Central (401007551), la
  TSS (401517078) y Aerodom (101815418).
- **El nombre comercial no sirve para buscar en este archivo.** «Farmacia Carol» y «Supermercados Bravo» no
  aparecen por ese nombre, porque el archivo solo trae la razón social.

### Lo que no trae

1. **Los «RNC Registrados».** La DGII tiene dos tipos de RNC:
   - El de **contribuyente** es para quien tiene actividad económica. Es obligatorio para pedir
     comprobantes fiscales.
   - El de **registrado** es para trámites ocasionales: registrar un vehículo o un inmueble, tener
     participación en empresas, ser asalariado o hacer una sucesión. Tiene su propia consulta en la web de
     la DGII y no viene en el listado.

   En la práctica, todo tenant que emite comprobantes y todo proveedor que da un NCF o un e-CF está en el
   archivo. Empleados, socios, consumidores y personas a las que se compra con B11/E41 normalmente no
   están, y que falten no es un error.
2. **El nombre comercial, la categoría y la administración local**, que sí muestra la consulta web de la
   DGII. Tampoco trae dirección ni teléfono.

   **Matiz por verificar.** La DGII también ha publicado `DGII_RNC.zip`, un TXT separado por `|`. Según la
   documentación de la librería `dgii-rnc` (versión 0.6, diciembre de 2024, 735,018 filas y 7 columnas), ese
   archivo **sí trae `NOMBRE_COMERCIAL`**: por ejemplo, «ARS BANCO CENTRAL» para el RNC 430027715, cuya razón
   social es «ARS PLAN SALUD BANCO CENTRAL». En ese mismo ejemplo, la columna `CATEGORIA` trae la actividad,
   y las de régimen y estado aparecen con los nombres cruzados. Es una razón más para aceptar solo formatos
   conocidos y probados (sección 6.4). Si la DGII lo sigue publicando, la carga debe aceptar también ese
   archivo y unir los dos por RNC: el CSV por estar más completo y al día, el TXT por el nombre comercial.
   Se confirma cuando se descargue a mano (está en la
   [lista de fuentes por descargar](../fuentes-por-descargar.md)).
3. **Si la empresa es emisora o receptora de e-CF.** Eso lo dice el servicio oficial de directorio, que
   VIRTEX ya usa.
4. **Datos del Registro Mercantil:** socios y representantes.

### Defectos del archivo original

Medidos sobre el archivo tal como lo publica la DGII:

- Caracteres dañados por la codificación: «¥» en vez de «Ñ» en 455 nombres, «¤» en vez de «ñ» en 114,
  `\x90` en vez de «É» en 2; además, acentos sueltos («`» en 191, «´» en 85, «¨» en 3) y espacios duros en
  33.
- Espacios al inicio o al final en 17,034 nombres.
- Una fecha ilegible y fechas imposibles (la menor es del año 1005 y la mayor de 2048).

Además hay datos vacíos, que no son errores: 68,164 filas sin fecha de inicio y 24,757 sin actividad
económica. Hay 2,179 textos de actividad distintos.

**El archivo se sube ya corregido.** El responsable del producto corrige los nombres y los errores antes de
subirlo, conservando la integridad de los datos (decisión del 20-12-2026). VIRTEX toma el archivo que se
sube como correcto e íntegro: no corrige ni reescribe ningún valor. Estas cifras quedan como registro del
archivo original y como guía para esa corrección. Los criterios recomendados para que la corrección conserve
la integridad están en la sección 6.4.

---

## 2. Hallazgo: hoy VIRTEX rechaza a 45 contribuyentes reales

Se pasó el validador de VIRTEX
([`isValidDominicanTaxId`](../../../apps/backend/api/src/app/markets/do/identity.ts#L10)) por los 803,417
números. Rechaza 45 que la DGII tiene registrados:

- **5 RNC de empresas:** SF MFG S A (101582245), MARTHOL C POR A (101595785) y MOLI-CAFE S A (101595422)
  están dados de baja; LA MAGNIFICA S A (101581601) está anulada; la Procuraduría General de la República
  (401007374) está suspendida.
- **40 cédulas, todas de la serie 402.** 36 están activas, 3 suspendidas y 1 en cese temporal; 35 en
  régimen normal y 5 en RST.
- Además, el RNC de 8 dígitos (10233317, suspendido) no cabe en ningún formato.

Hay una prueba externa de que no es un error del archivo. La librería python-stdnum mantiene a mano una
lista de «RNC que no cumplen el dígito verificador pero son válidos»: ahí están exactamente esos 5 RNC y el
de 8 dígitos. En cambio, su lista de 578 cédulas no tiene ninguna de las 40. Una lista mantenida a mano se
queda atrás; solo el padrón está completo
([evidencias/mediciones/excepciones-python-stdnum.txt](evidencias/mediciones/excepciones-python-stdnum.txt)).

A esas 36 personas activas, VIRTEX hoy no las deja:

- **ser cliente o proveedor:**
  [`fiscal-profile.validator.ts:94`](../../../apps/backend/api/src/app/common/validators/fiscal-profile.validator.ts#L94)
  las rechaza;
- **recibir crédito fiscal:** [`documents.ts:83`](../../../apps/backend/api/src/app/markets/do/documents.ts#L83)
  les asignaría B02/E32 en vez de B01/E31, y la caja da error
  ([`market-fiscal.adapter.ts:89`](../../../apps/backend/api/src/app/invoices/adapters/market-fiscal.adapter.ts#L89));
- **aparecer en el 606:** si una fuera proveedora, VIRTEX no genera el reporte completo
  ([`purchases-606.ts:54`](../../../apps/backend/api/src/app/markets/do/returns/purchases-606.ts#L54)).

El comentario de
[`localization.service.ts:373`](../../../apps/backend/api/src/app/localization/services/localization.service.ts#L373)
dice que un dígito verificador incorrecto no puede ser un contribuyente registrado. El archivo tiene 45
casos que lo contradicen.

También pasa lo contrario: cerca de 1 de cada 10 números inventados cumple el dígito verificador. Ese dígito
no dice si el número existe ni de quién es.

---

## 3. Casos de uso en VIRTEX

Las rutas son relativas a `apps/backend/api/src/app/`.

| Caso | Dónde | Hoy | ¿Sirve el padrón? |
|---|---|---|---|
| Registro de la empresa y sus filiales | `auth/strategies/registration/profile-registration.strategy.ts:46`, `organizations/organizations.service.ts:126` y `:340` | Dígito verificador. El prellenado llama a `api.digital.gob.do` (sección 6.1) | **Sí:** confirma que existe y prellena razón social, estado, régimen y actividad |
| Ficha de clientes y proveedores, importación en lote | `common/validators/fiscal-profile.validator.ts:94` | Dígito verificador | **Sí:** nombre, estado y duplicados |
| Elegir B01/E31 o B02/E32 | `markets/do/documents.ts:48-85` | El dígito decide quién «es contribuyente» | **Sí:** dice si de verdad lo es |
| Comprador en la caja | `invoices/adapters/market-fiscal.adapter.ts:89` y `:244` | Dígito verificador | **Sí** con conexión. Sin conexión: lista compacta de números, sin nombres |
| Revisión del e-CF antes de enviarlo | `einvoicing/regimes/do/ecf-validator.service.ts:406` | Dígito verificador | **Sí, como filtro previo.** Decide la DGII |
| Rechazo fiscal y su motivo | `einvoicing/services/fiscal-rejection.service.ts:274` | Dígito verificador | **Sí:** explica el rechazo con el estado real |
| ¿El comprador recibe e-CF? | `einvoicing/regimes/do/dgii-directory.service.ts` | Servicio oficial de directorio | **No.** Se queda el de la DGII, ya integrado |
| Validez de un e-CF (estado, timbre) | `einvoicing/regimes/do/dgii-endpoints.ts` | Servicios oficiales | **No.** Se quedan los de la DGII |
| e-CF recibidos | `markets/do/purchases/received-ecf.ts:87` | Razón social del XML firmado | **En parte:** agrega el estado del proveedor |
| Captura de facturas de compra | `accounts-payable/bill-capture.service.ts:322` | Consulta `api.digital.gob.do` (sección 6.1) | **Sí:** reemplaza a ese driver |
| Cuentas por pagar | `accounts-payable/accounts-payable.service.ts:445` y `:674` | Dígito verificador | **Sí:** proveedor existente y su estado |
| NCF en papel de un proveedor | `markets/queries/purchases.ts:31` (`checkReceivedDocument`) | Solo el formato | **No.** No hay API oficial, solo la consulta web |
| 606, IR-1, IR-2, 623 | `markets/do/returns/purchases-606.ts:54`, `income-tax-ir1.ts:95`, `income-tax-ir2.ts:83`, `state-withholdings-623.ts:64` y `:123` | Dígito verificador | **Sí:** revisar antes de declarar. Que un número falte no bloquea (B11/E41) |
| TSS | `markets/do/returns/social-security.ts:307` | Dígito verificador, o el NSS si falla | **Casi nunca:** los asalariados son «registrados» |
| Certificado digital | `einvoicing/services/certificate-inspector.ts:171-187` | Dígito verificador | **Poco:** la entidad certificadora ya verificó |
| Consulta pública del registro | `localization/controllers/localization.controller.ts:192` | Llama a `api.digital.gob.do` (sección 6.1) | **Sí, con protección** (sección 6.6) |
| Vigilancia de contrapartes (nuevo) | — | No existe | **Sí:** avisar cuando un cliente o proveedor cambia de estado |
| Business Network (futuro) | [propuesta corregida, 4.6](../business-network/01-propuesta-corregida.md) | No existe | **Sí:** nivel 3 de verificación y sugerencias al vincular; nunca como directorio |

Las consultas a la DGII que sí son en línea, VIRTEX ya las hace por los servicios oficiales de e-CF:
autenticación, recepción, estado y resultado, directorio, aprobación comercial, anulación de rangos, timbre
y estado del servicio. El padrón no reemplaza ninguna. Cubre lo único para lo que la DGII no tiene API: de
quién es un número, cómo se llama y en qué estado está.

Los NCF en papel van a seguir apareciendo un tiempo. La prórroga para pequeños, micro y no clasificados
vencía el 15/11/2026, y los nuevos plazos para colmados y pymes se anunciarán en el primer trimestre de 2027.

---

## 4. ¿Una API de terceros en vez del archivo? No

Hay cuatro tipos de opciones:

- **Servicios comerciales:** MegaPlus, Dominicana API, api-dgii.dominicantechnology, actores de Apify y
  lookuptax.
- **Librerías que leen la web de la DGII:** ConsultasDgii y consultas-dgii-rnc.
- **Librerías que usan el servicio de la app móvil de la DGII** (`WSMovilDGII.asmx`, método
  `GetContribuyentes`), como python-stdnum. Se leyó su código.
- **Librerías que cargan este mismo archivo:** dgii-rnc y RNCImporter.

Todas sacan el dato de la DGII, así que ninguna puede tener más contribuyentes que el archivo.

| Criterio | Archivo de la DGII | API de terceros |
|---|---|---|
| Fuente | La DGII, sin intermediario | La misma DGII, con un intermediario |
| Cobertura | Todos los contribuyentes | La misma. Algunas agregan nombre comercial o registrados |
| Frescura | La de cada subida del archivo corregido. Según su foro de ayuda, la DGII lo actualiza a diario | Minutos, si consultan la web en vivo |
| Privacidad | Nada sale de VIRTEX | Cada consulta le dice a un tercero con quién comercia cada tenant |
| Disponibilidad | No depende de nadie en línea | Falla si la DGII cambia su web o bloquea al tercero |
| Integridad | Verificable por fecha, conteos y huella del archivo | Hay que creerle. Un nombre falso para un RNC abre la puerta al fraude de cambio de cuenta de un proveedor |
| Auditoría | Se guarda qué decía la DGII el día que se emitió | No |
| Base legal | Dato que publica la DGII | Sin verificar. La DGII dice que no tiene API habilitada |
| Pruebas | Padrón sintético `QA-`, sin red | Dependen de red o de simulaciones |

Un tercero solo da dos cosas que el archivo no tiene, y ninguna justifica sacar datos de VIRTEX:

- **Unos minutos de frescura.** Un alta de ayer se acepta como «sin verificar» y se vuelve a buscar con la
  siguiente versión del archivo. Para el e-CF, decide la DGII.
- **El nombre comercial.** Puede venir en el e-CF del proveedor, en `DGII_RNC.zip` si se confirma (sección 1),
  o lo escribe el tenant.

### Otros países hacen lo mismo

Perú y Brasil también publican su registro de contribuyentes como descarga masiva, y quienes lo usan lo
cargan en una base de datos propia. Esto viene de los resúmenes del buscador (búsquedas 11 y 12 del
[registro de búsquedas](../busquedas-web-2026-12-20.md)), no de leer las fuentes, que están en la
[lista por descargar](../fuentes-por-descargar.md).

- **Perú (SUNAT).**
  - Publica el «padrón reducido» del RUC: razón social, estado, condición de domicilio y domicilio fiscal.
  - Un proyecto de terceros dice que pasa de 11 millones de registros. Sus usuarios cuentan que buscar en el
    TXT es lento y que conviene cargarlo en una base SQL.
  - No se confirmó cada cuánto se actualiza.
- **Brasil (Receita Federal).**
  - Publica cada mes los datos abiertos del CNPJ en CSV comprimido, con el diseño del archivo en PDF.
  - Hay herramientas abiertas que los cargan en SQLite, PostgreSQL o MySQL.
  - Su API oficial (Conecta gov.br) es solo para organismos públicos.

Es el mismo patrón de las secciones 5 y 6: copia local versionada, cargada desde el archivo oficial.

---

## 5. Decisión

Se adopta el archivo de la DGII como **registro oficial de contribuyentes de RD**, capacidad general del
mercado. Business Network lo usa como un consumidor más.

Por qué, sin hablar de costo:

- es la fuente oficial;
- no saca datos de los tenants;
- no depende de nadie en línea;
- se puede auditar;
- responde en 0.057 ms sin límites (búsqueda exacta en el laboratorio);
- permite pruebas deterministas.

---

## 6. Diseño

### 6.1 Reemplazar el driver de `api.digital.gob.do`

[`DominicanTaxIdRegistry`](../../../apps/backend/api/src/app/localization/drivers/do/tax-id-registry.ts#L28)
llama a `https://api.digital.gob.do/v3/rnc/{rnc}` sin tiempo
límite (`HttpModule` se registra sin configuración en
[`localization-provisioning.module.ts:61`](../../../apps/backend/api/src/app/localization/localization-provisioning.module.ts#L61)).
Si falla, responde «no encontrado» en silencio.

Según su foro de ayuda, la DGII no tiene una API habilitada para consultar el RNC. A un integrador que usaba
otra ruta del mismo dominio (`/v1/contributors/…`) le respondió que esa API no está en funcionamiento. La
ruta `/v3/rnc/{rnc}` no se pudo probar desde la sesión, porque el dominio no está en su red permitida. El
reemplazo no depende de eso: aunque respondiera, cada consulta enviaría a un servicio externo los RNC de los
clientes y proveedores de cada tenant, sin tiempo límite y sin avisar cuando falla.

En su lugar va un registro local detrás de la misma interfaz `TaxIdRegistryLookup`, que devuelve además el
estado, el régimen, la actividad y la versión del padrón con su fecha. Ninguna consulta de un número sale
de VIRTEX.

### 6.2 Invertir la regla de validación

Hoy el dígito verificador manda y la consulta solo ahorra escribir
([`localization.service.ts:375-376`](../../../apps/backend/api/src/app/localization/services/localization.service.ts#L375)).
La regla nueva:

| El número… | Resultado |
|---|---|
| está en el padrón | **Válido**, aunque falle el dígito verificador. Se muestra su estado |
| no está, pero cumple el dígito | **Aceptado como «sin verificar».** Se vuelve a buscar en cada versión nueva del padrón |
| no está y falla el dígito | **Rechazado:** es un error de tipeo |

Las validaciones que deben responder al instante, sin consultar la base (por ejemplo, un validador de
formulario), usan una **lista de excepciones** generada del padrón en cada carga (hoy, 46 números: los 45 y
el de 8 dígitos), nunca escrita a mano. La regla debe ser la misma en los 16 archivos que hoy validan con el
dígito verificador, a través de una sola función de mercado (`validateTaxId` en
[`markets/queries/identity.ts:148`](../../../apps/backend/api/src/app/markets/queries/identity.ts#L148)).

### 6.3 El estado avisa; no bloquea por defecto

| Estado | Efecto por defecto |
|---|---|
| ACTIVO | Pasa |
| SUSPENDIDO, CESE TEMPORAL | Aviso |
| DADO DE BAJA, ANULADO, RECHAZADO | Aviso fuerte en B01/E31 y en compras |

Si alguno debe bloquear, y en qué documentos: **verificar con contador local**. Cada aviso guarda la versión
del padrón que lo produjo.

### 6.4 Carga robusta

**El archivo se sube ya corregido.** El responsable del producto decidió (20-12-2026) corregir los nombres
y los errores del archivo antes de subirlo, conservando la integridad de los datos. VIRTEX toma el archivo
que se sube como correcto e íntegro: no reescribe nombres, fechas ni ningún otro valor. Sí valida su
estructura. Esa validación no corrige nada: solo impide cargar un archivo cortado, vacío o equivocado.

Reutiliza el patrón que VIRTEX ya tiene para las fuentes oficiales de tasas de cambio (FINB-03,
[`currencies/official-rates.service.ts`](../../../apps/backend/api/src/app/currencies/official-rates.service.ts)):
lectura estricta (lo que no se reconoce falla y no escribe), el permiso de plataforma
`platform:reference_data:manage`, una bitácora de cada carga y alertas.

Pasos de cada carga:

1. **Subida.** Un operador de plataforma con `platform:reference_data:manage` sube el archivo corregido. Se
   guarda tal cual en el almacenamiento de objetos, con su huella SHA-256, quién lo subió y cuándo.
2. **Formato reconocido o rechazo.**
   - Se aceptan solo formatos conocidos y probados: el CSV de 6 columnas de `RNC_CONTRIBUYENTES_1.zip`, con
     su encabezado exacto, y, si se confirma, el TXT de `DGII_RNC.zip`.
   - La codificación se declara al subirlo: el original viene en ISO-8859-1 y el corregido puede venir en
     UTF-8.
   - La lectura es estricta. Si un byte no corresponde a esa codificación o una fila no se puede leer, el
     archivo se rechaza y se indica la fila y la columna.
   - Un formato desconocido se rechaza, no se adivina.
3. **Umbrales.** Se aborta si desaparece o cambia de estado un porcentaje anormal de filas respecto de la
   versión vigente, o si el conteo cae por debajo de un mínimo. El archivo pasa a cuarentena y la versión
   vigente no cambia.
4. **Valores tal como vienen.** Cada valor se guarda como está en el archivo, y un campo vacío queda vacío.
   La única conversión es de tipo, como pasar el texto de la fecha a fecha.
5. **Versión.** Cada carga es una versión con su fecha de publicación, su huella, sus conteos por tipo y
   estado, y su diferencia con la anterior (altas, bajas y cambios de estado).
6. **Cambio de una sola vez.** Ninguna consulta ve una mezcla de dos versiones. La carga completa tardó
   2.85 s en el laboratorio (sección 8).
7. **Antigüedad.** Alerta si la versión vigente supera un umbral configurable, de 48 horas al empezar,
   porque según el foro de ayuda de la DGII el listado se actualiza a diario. El umbral se ajusta cuando se
   confirme la frecuencia real (sección 10).
8. **Aviso de versión nueva.** Si la publicación de la DGII se puede consultar de forma automática, VIRTEX
   revisa cada día si hay una versión más nueva que la vigente y avisa para subir la corregida.
   - No la carga, porque vendría sin corregir.
   - Es el efecto externo `reference_data`: desarrollo y CI no consultan nada.
   - Empieza en modo de observación, hasta que un operador lo activa.
   - Una librería advierte que la DGII puede responder 403 a las descargas automáticas. Si pasa, sigue
     valiendo la alerta de antigüedad. Conviene pedirle a la DGII un canal oficial.
9. **Segunda fuente.** La DGII dijo que anunciaría vías de acceso por API. Si la publica, se evalúa como
   segunda fuente detrás de la misma interfaz.

**Criterios recomendados para la corrección previa**, para que conserve la integridad:

- Corregir solo la codificación (`¥` → Ñ, `¤` → ñ, `\x90` → É, acentos sueltos y espacios duros) y los
  espacios al inicio y al final.
- No cambiar la ortografía de una razón social. La que vale ante la DGII es la registrada, aunque tenga
  errores (por ejemplo, «HILARIO MUSIC FASHIN S A»).
- No tocar el RNC, el estado, el régimen ni la actividad. En particular, no «corregir» los 45 números que no
  cumplen el dígito verificador ni el RNC de 8 dígitos: son reales (sección 2).
- No inventar valores. Una fecha imposible o ilegible se deja vacía en vez de adivinarla, y un campo vacío
  queda vacío.
- Conservar todas las filas: el archivo del 19/12/2026 tiene 803,417.

### 6.5 Dónde vive

Es dato público de referencia, sin dueño entre los tenants:

- tablas sin `organization_id`, registradas como **globales** en
  [`tenant-table-classification.ts`](../../../apps/backend/api/src/app/shared/tenancy/tenant-table-classification.ts),
  como ya lo están `exchange_rate_feeds` y `exchange_rate_feed_runs`;
- de solo lectura para el rol de aplicación `virtex_app`; solo escribe el proceso de carga;
- la carga la hace un proceso del plano de control (ADR-0011), y cada celda tiene su copia;
- las consultas de cada tenant que usan el padrón (un aviso, una validación) guardan la versión usada en sus
  propios datos, bajo su RLS.

### 6.6 Privacidad y abuso

El archivo trae nombre, cédula y actividad de 296,340 personas. La consulta pública del registro
([`localization.controller.ts:192`](../../../apps/backend/api/src/app/localization/controllers/localization.controller.ts#L192))
se volvería un buscador «cédula → nombre». Para evitarlo:

- límite de consultas por usuario, por empresa y por dirección;
- a un usuario anónimo solo se le dice si el número existe, sin el nombre;
- la búsqueda por nombre es solo para personas jurídicas (RNC que empieza por 1 o 4);
- nada de exportación masiva, ni por la API ni desde la base;
- usarlo solo con fines fiscales y guardar lo mínimo;
- no añadir datos a las personas;
- definir cuánto tiempo se guarda cada versión;
- un proceso para pedidos de acceso, corrección y eliminación, que remita a la DGII como fuente.

La base legal para usar esos datos: **verificar con abogado local antes de producción**. La Ley 172-13
(artículo 27) no exige consentimiento para datos de fuentes de acceso público, pero el artículo 45 define
esas fuentes de forma estrecha y no está claro que la lista de la DGII entre; el artículo 44 exige
consentimiento para añadir datos. También aplican el
[artículo 47 del Código Tributario](../../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf)
(deber de reserva, modificado por la Ley 147-00; copia en el repositorio, COMP-01) y los términos de uso de la
DGII. Mientras tanto, se diseña como si aplicara la lectura más estricta, y el desarrollo con datos `QA-`
sigue.

### 6.7 La caja sin conexión

La caja necesita saber si el comprador es contribuyente aun sin conexión. Se le entrega una **lista compacta
de números de contribuyentes activos, sin nombres**, con la versión del padrón, que se actualiza al
reconectar. Así la caja elige B01/E31 o B02/E32 sin llevar datos personales al dispositivo.

### 6.8 Pruebas

- Un **padrón sintético** (nombres con prefijo `QA-`) para todas las pruebas, nunca el archivo real. Cubre:
  - archivo cortado o vacío;
  - columnas cambiadas;
  - codificación distinta de la declarada;
  - fila que no se puede leer (rechazo con la fila y la columna);
  - valores guardados tal como vienen;
  - variación por encima del umbral;
  - identificadores que no cumplen el dígito;
  - cambio de versión de una sola vez;
  - alerta de antigüedad;
  - aviso de versión nueva;
  - límites de consulta con `virtex_app`.
- De paso se encontró que **35 archivos de prueba usan RNC reales**: 131246753 es NL FITNESS SRL (en 25
  archivos; suspendida), 101123451 es HILARIO MUSIC FASHIN S A (en 3; suspendida) y 101010632 es el Banco
  Popular (en 10). Se cambian por números sintéticos que cumplan el dígito y no estén en el padrón.

---

## 7. Plan de implementación

Es la fase 1 de la [propuesta corregida de Business Network](../business-network/01-propuesta-corregida.md),
pero se puede hacer antes y por sí sola, porque sirve a todo VIRTEX.

| Paso | Qué | Se acepta cuando |
|---|---|---|
| P1 | ADR-0047 aceptado y opinión legal pedida | El ADR pasa a «Aceptada»; la solicitud de opinión está registrada |
| P2 | Tablas globales de padrón, versiones y bitácora de cargas, con su migración | `verify:rls-runtime` y la clasificación de tablas pasan; `virtex_app` no puede escribir |
| P3 | Lector estricto del archivo corregido (el CSV y, si se confirma, el TXT), con la codificación declarada | Pruebas con el padrón sintético: un archivo cortado, vacío, con otras columnas, con otra codificación o con una fila ilegible se rechaza; los valores se guardan tal como vienen |
| P4 | Carga versionada, umbrales, cuarentena y cambio de una sola vez | Pruebas de cuarentena y de cambio atómico en PostgreSQL |
| P5 | Subida del archivo corregido por un operador de plataforma, aviso de versión nueva de la DGII y alertas | Cada subida queda en la bitácora con quién, cuándo, la huella y los conteos; el aviso queda en observación hasta ver lecturas reales correctas; las alertas se disparan en prueba |
| P6 | Registro local detrás de `TaxIdRegistryLookup`; se retira la llamada a `api.digital.gob.do` | Ninguna consulta de número sale de VIRTEX (prueba de red bloqueada) |
| P7 | Regla invertida y lista de excepciones en los 16 archivos | Los 45 contribuyentes reales del hallazgo (sección 2) se aceptan; un número inventado que no está en el padrón queda «sin verificar» |
| P8 | Avisos por estado en clientes, proveedores, comprobante, caja y compras | Pruebas por estado; nada bloquea salvo lo que diga el contador |
| P9 | Consulta pública protegida y búsqueda solo de personas jurídicas | Pruebas de límite, de respuesta anónima sin nombre y de no exportación |
| P10 | Lista compacta para la caja sin conexión | La caja elige B01/E31 sin conexión con la lista vigente |
| P11 | RNC reales fuera de las pruebas | Ningún archivo de prueba usa un RNC que esté en el padrón |
| P12 | Vigilancia de contrapartes | Un cambio de estado entre versiones genera un aviso a las empresas que tienen ese cliente o proveedor |

Cada paso se cierra con pruebas reales y evidencia en vivo, como pide la propuesta corregida (25 y 31).

---

## 8. Laboratorio

El padrón completo se cargó en una base PostgreSQL de prueba (con `pg_trgm` y `unaccent`) y se borró al
terminar ([evidencias/mediciones/laboratorio-postgresql.txt](evidencias/mediciones/laboratorio-postgresql.txt)):

| Medida | Resultado |
|---|---|
| Carga de las 803,417 filas (`COPY`) | 2.85 s |
| Índice de trigramas sobre el nombre | 6.17 s |
| Tamaño | 164 MB de tabla + 83 MB de índices = 247 MB |
| Búsqueda exacta por número | 0.057 ms |
| Búsqueda aproximada por nombre (10 mejores) | 96.4 ms |
| Búsqueda por fragmento de nombre (`LIKE '%molinos%'`, primeras 20 filas) | 1.26 ms |

---

## 9. El archivo real no se guarda en el repositorio

El archivo trae datos personales de 296,340 personas (nombre, cédula y actividad). Guardarlo en git lo
dejaría para siempre en el historial, copiado en cada clon, fuera del control de acceso, la retención y la
eliminación que exige la Ley 172-13. Por eso:

- el repositorio guarda solo su nombre, su tamaño, su huella SHA-256 y las mediciones agregadas
  ([evidencias/archivo-dgii.md](evidencias/archivo-dgii.md));
- las pruebas usan un padrón sintético `QA-`;
- en producción, el archivo vive en el almacenamiento de objetos de la plataforma, cifrado y con su
  retención, cargado por el proceso de la sección 6.4.

---

## 10. Lo que no se pudo verificar

- No se pudo abrir `dgii.gov.do` desde la sesión de desarrollo: su dominio no está en la lista de red
  permitida. Lo de la DGII viene de sus páginas tal como las muestra el buscador y de su foro de ayuda. Los
  documentos están en la [lista de fuentes por descargar](../fuentes-por-descargar.md), con la carpeta donde
  guardar cada uno (una nueva, «14-rnc», dentro de `docs/fiscal/do-republica-dominicana/`).
- No se sabe si el servicio de la app móvil de la DGII sigue funcionando, ni si la publicación del archivo
  se puede consultar de forma automática (para el aviso de versión nueva de la sección 6.4).
- No se pudo confirmar si `DGII_RNC.zip` sigue publicado ni si trae el nombre comercial.
- No se pudo confirmar la frecuencia de publicación.
  - Según el resumen del buscador, una respuesta del foro de ayuda de la DGII habla de un FTP que se
    actualiza a diario.
  - Otra búsqueda no encontró una fuente que lo confirme. Un usuario del mismo foro dice que a veces faltan
    contribuyentes inscritos hace poco.
  - El propio archivo sí está al día: su fecha de inicio más reciente es de un día antes de su publicación
    (sección 1).
  - Las respuestas del foro están en la [lista de fuentes por descargar](../fuentes-por-descargar.md), y el
    registro de las búsquedas, en [busquedas-web-2026-12-20.md](../busquedas-web-2026-12-20.md).
- La base legal (sección 6.6) queda para el abogado local.

---

## Fuentes

- DGII:
  - [inscripción de RNC Registrados](https://dgii.gov.do/servicios/Documents/RNC/TRA-Inscripcion-RNC-Registrados.pdf)
  - [Conoce el RNC](https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Conoce-el-RNC.pdf)
  - [paso a paso: consulta RNC Contribuyentes](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20contribuyente.pdf)
  - [paso a paso: consulta RNC Registrados](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20Registrados.pdf)
  - [página de consulta de Registrados](https://dgii.gov.do/herramientas/consultas/Paginas/rnc-Registrados.aspx)
  - [contribuyentes obligados a facturación electrónica](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Listados-contribuyentes-obligados-implementar-facturacion-electronica.aspx)
- Foro de ayuda de la DGII:
  [API consulta RNC/Cédula](https://ayuda.dgii.gov.do/conversations/discusiones/api-consulta-rnccedula/68a4e3057461a7771d2f7399),
  [Web Services/EndPoint](https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221),
  [RNC Registrados](https://ayuda.dgii.gov.do/conversations/discusiones/rnc-registrados/683b23e4c6fa945499f53514),
  [Listado RNC Contribuyentes](https://ayuda.dgii.gov.do/conversations/discusiones/listado-rnc-contribuyentes/676564256bc4e346ab00b470)
- [Presidencia: nuevos plazos de facturación electrónica](https://www.presidencia.gob.do/noticias/nuevos-plazos-de-facturacion-electronica-para-colmados-pymes-y-otros-sectores-seran)
- Librerías: [python-stdnum, `stdnum/do`](https://github.com/arthurdejong/python-stdnum/tree/master/stdnum/do),
  [ConsultasDgii](https://github.com/wrobirson/ConsultasDgii),
  [consultas-dgii-rnc](https://packagist.org/packages/ronaldmirabal/consultas-dgii-rnc),
  [dgii-rnc](https://pypi.org/project/dgii-rnc), [RNCImporter](https://github.com/DiomedesDominguez/RNCImporter).
  Copias y licencias en [evidencias/terceros/](evidencias/terceros/README.md).
- Servicios comerciales: [MegaPlus](https://rnc.megaplus.com.do/), [Dominicana API](https://dominicanaapi.com/),
  [api-dgii.dominicantechnology](https://api-dgii.dominicantechnology.com/),
  [Apify dominican-rnc-lookup](https://apify.com/edmartinez/dominican-rnc-lookup),
  [Apify rnc-cedula-lookup](https://apify.com/databridge-api/dominican-republic-rnc-cedula-lookup),
  [lookuptax](https://lookuptax.com/validate/dominican-republic/rnc)
- Búsquedas web hechas para este análisis, con sus resúmenes: [../busquedas-web-2026-12-20.md](../busquedas-web-2026-12-20.md).
