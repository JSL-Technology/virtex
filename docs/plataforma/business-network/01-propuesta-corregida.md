# VIRTEX Business Network — propuesta corregida

**Estado:** `planned` · Propuesta · 2026-12-20 · Decisión registrada en [ADR-0033](../../arquitectura/adr/0033-virtex-business-network.md) (propuesta).

Es la propuesta original completa ([00-propuesta-original.txt](00-propuesta-original.txt)), sin omitir ni resumir nada, con 10 cambios y 8 adiciones aplicados en su sitio, y las notas de la implantación conjunta con la API pública. Cada cambio queda marcado:

- **✎ Corrección Cn**: el texto de la propuesta se cambió. El recuadro cita lo que decía y explica por qué.
- **➕ Adición An**: texto o sección que la propuesta no tenía.
- **🔗 Implantación conjunta**: nota de la actualización del 21-12-2026, que aplica el [plan de implantación conjunta con la API pública](../implantacion-conjunta-api-y-business-network.md). Si cambia el texto de la propuesta, el recuadro cita lo que decía.

La justificación completa de cada cambio está en [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md). Las secciones y reglas sin recuadro se mantienen palabra por palabra; solo se les dio formato Markdown (títulos, tablas e identificadores entre comillas como código).

Todo lo regulatorio queda **a verificar con contador o abogado local**.

---

VIRTEX Business Network

Propuesta arquitectónica integral, funcional y técnica

Tipo de documento: Propuesta arquitectónica y especificación funcional de una capacidad empresarial compartida.

Estado inicial: `planned`

Alcance: Exclusivamente VIRTEX Business Network.

Principio rector: Identidad empresarial global, relaciones comerciales autorizadas e intercambio interoperable de información, manteniendo la independencia de los datos, operaciones y responsabilidades de cada organización.


---

## 1. Visión y objetivo estratégico

### 1.1. Visión

VIRTEX Business Network será la infraestructura de identidad, descubrimiento, relaciones e intercambio comercial que permitirá que las empresas que utilizan VIRTEX se reconozcan, conecten e intercambien información de manera segura, independientemente de su organización, tenant, sistema empresarial o ubicación geográfica.

Business Network no será simplemente un directorio de empresas ni una funcionalidad de gestión de clientes y proveedores.

Será una red empresarial interoperable que permitirá:

- Reconocer identidades empresariales globales.
- Evitar duplicaciones innecesarias de identidades.
- Mantener representaciones comerciales independientes.
- Descubrir contrapartes empresariales bajo reglas de privacidad.
- Establecer conexiones comerciales verificables.
- Gestionar relaciones entre empresas.
- Administrar consentimientos y autorizaciones.
- Intercambiar documentos comerciales.
- Automatizar procesos entre organizaciones.
- Integrar empresas que utilizan otros ERP.
- Incorporar empresas que no son clientes de VIRTEX.
- Mantener trazabilidad y evidencia de cada interacción.

### 1.2. Objetivo principal

Crear una red empresarial que permita que diferentes organizaciones reconozcan una misma identidad empresarial global y establezcan relaciones comerciales autorizadas, sin compartir automáticamente sus bases de datos, registros internos ni información privada.

### 1.3. Ejemplo de funcionamiento

Supongamos que existen cuatro organizaciones:

- Molinos S.A.
- Supermercado A.
- Distribuidora B.
- Restaurante C.

Las cuatro utilizan VIRTEX.

Molinos S.A. es proveedor de Supermercado A y Restaurante C, y cliente de Distribuidora B.

Cada organización mantiene su propio registro comercial:

| Organización | Representación local de Molinos S.A. |
|---|---|
| Supermercado A | Proveedor PROV-001 |
| Distribuidora B | Cliente CLI-045 |
| Restaurante C | Proveedor y contraparte BP-103 |

VIRTEX reconoce que las tres representaciones corresponden a una misma identidad empresarial global.

Sin embargo:

- Supermercado A conserva sus precios y condiciones de compra.
- Distribuidora B conserva sus condiciones de crédito.
- Restaurante C conserva sus contratos y operaciones.
- Ninguna organización puede consultar los datos privados de las demás.
- Molinos S.A. administra su identidad global mediante representantes autorizados.
- Cada relación comercial se administra independientemente.

La identidad global permite reconocer a la contraparte. No sustituye los registros locales ni transfiere su propiedad.

### 1.4. Resultado estratégico esperado

VIRTEX Business Network debe evolucionar desde el reconocimiento empresarial hasta el intercambio comercial operativo.

El objetivo final es que una empresa pueda utilizar VIRTEX para interactuar con otra empresa que utilice:

- VIRTEX.
- SAP.
- Oracle NetSuite.
- Microsoft Dynamics.
- Otro ERP.
- Una solución empresarial propia.
- Un portal web.
- Ningún ERP.

La contraparte no debe estar obligada a contratar VIRTEX para participar en intercambios comerciales autorizados.


---

## 2. Principios arquitectónicos obligatorios

Los siguientes principios son reglas fundamentales del diseño y no deben tratarse como preferencias opcionales.

### 2.1. Identidad global, información local

La identidad empresarial global debe ser independiente de los registros comerciales de cada organización.

Una identidad global puede tener múltiples representaciones comerciales locales.

### 2.2. Independencia de organizaciones

Cada organización conserva la propiedad y responsabilidad de sus propios:

- Clientes.
- Proveedores.
- Contratos.
- Condiciones comerciales.
- Precios negociados.
- Cuentas por cobrar.
- Cuentas por pagar.
- Saldos.
- Transacciones.
- Documentos internos.
- Registros contables.
- Usuarios.
- Configuraciones.

Business Network no sustituye estos dominios.

### 2.3. Aislamiento multi-tenant

La existencia de Business Network no elimina ni debilita las fronteras de aislamiento existentes.

Se mantienen:

- `tenant_id`.
- Las políticas RLS existentes.
- Las reglas de autorización.
- Las fronteras de propiedad de los datos.
- Los mecanismos de segregación existentes.

No se debe utilizar la identidad global como mecanismo para eludir el aislamiento de tenants.

### 2.4. Conexión no significa autorización

Dos empresas pueden estar conectadas sin que una tenga acceso general a la información de la otra.

Toda operación de consulta, publicación, recepción o intercambio debe contar con autorización explícita y verificable.

### 2.5. Denegación por defecto

Cuando no exista una autorización válida, el acceso debe denegarse.

No se deben asumir permisos por:

- Existencia de una identidad global.
- Existencia de una conexión.
- Existencia de una relación comercial.
- Pertenencia a un mismo grupo empresarial.
- Utilización de VIRTEX.
- Conocimiento de un identificador documental.

### 2.6. Interoperabilidad independiente del proveedor

Los contratos internos de Business Network no deben depender de un único ERP, formato EDI, proveedor de transporte o mecanismo de integración.

### 2.7. Auditoría integral

Las operaciones relevantes deben producir evidencia verificable:

- Quién actuó.
- En nombre de quién.
- Sobre qué identidad.
- Sobre qué conexión.
- Con qué autorización.
- Qué información se intercambió.
- Cuándo ocurrió.
- Qué resultado produjo.

### 2.8. Evolución sin pérdida de trazabilidad

Las identidades, conexiones, documentos, verificaciones y autorizaciones deben conservar historial.

No se deben eliminar relaciones históricas para simplificar el estado actual.

### 2.9. Separación entre arquitectura y monetización

La arquitectura debe soportar distintos modelos comerciales, pero las decisiones de precios, planes, límites comerciales y facturación deben mantenerse fuera de las decisiones técnicas fundamentales.

### 2.10. No duplicación de dominios existentes

Business Network debe reutilizar los dominios y capacidades existentes cuando corresponda.

No debe crear implementaciones paralelas de:

- Identity.
- Organizations.
- Tenancy.
- CRM.
- Procurement.
- Sales.
- Documents.
- Notifications.
- Audit.
- Integrations.
- Billing.

La reutilización debe respetar las responsabilidades de cada dominio.


---

## 3. Modelo conceptual y entidades fundamentales

Es imprescindible diferenciar las entidades que participan en Business Network.

### 3.1. Global Business Identity

Representa la identidad empresarial global de una entidad legal.

Ejemplo:

Molinos S.A.

Esta identidad representa una entidad jurídica determinada, no una relación comercial ni un cliente SaaS.

Debe tener un identificador global interno, estable y no reutilizable.

Ejemplo:

`global_business_identity_id`

La identidad global no debe depender del RNC, razón social, dominio web ni identificador externo.

Estos atributos pueden cambiar; el identificador interno debe permanecer estable.

### 3.2. Legal Entity

Representa la entidad jurídica reconocida conforme a la legislación de una jurisdicción.

Debe distinguirse conceptualmente de una organización SaaS.

Una entidad legal puede utilizar VIRTEX directamente o estar representada mediante una organización que la administra.

La identidad global debe representar una entidad legal concreta.

No se debe confundir un grupo empresarial con una única entidad legal.

### 3.3. Organization

Representa el cliente o grupo organizativo que contrata y utiliza VIRTEX.

Una Organization pertenece al modelo SaaS existente.

Puede administrar:

- Una entidad legal.
- Varias entidades legales.
- Sucursales.
- Establecimientos.
- Usuarios.
- Configuraciones empresariales.

Una Organization no es necesariamente una única empresa legal.

Tampoco debe suponerse que todas las entidades legales administradas por una Organization comparten automáticamente sus relaciones comerciales.

### 3.4. Tenant

Representa la ubicación de los datos y del cómputo: la celda, la región, el nivel de aislamiento (pool, bridge o silo) y la residencia (ADR-0005, ADR-0011 y doc 02 de arquitectura).

Su responsabilidad es determinar el contexto de ejecución y de residencia, y confinar las operaciones de grupo (`GroupScope`, regla T5 del doc 02).

La frontera de aislamiento de los datos de negocio es la entidad legal: la RLS compara `organization_id` con la entidad legal de la petición en cada tabla de negocio (regla T2 del doc 02), y así se queda. Las entidades legales de un mismo grupo comparten tenant, y ninguna ve los datos de las demás.

> ✎ **Corrección C1 — aislamiento.** Decía: «Representa la frontera técnica de aislamiento. Su responsabilidad es determinar el contexto de segregación de datos y ejecución.» En VIRTEX el filtro que separa a cada empresa (RLS) compara la entidad legal en 190 tablas (regla T2). Si se aislara por tenant, las empresas de un mismo grupo, que comparten tenant, verían los datos unas de otras, contra 3.6 y las reglas T5 y T6 del doc 02. Ver [cambio 1](02-cambios-y-justificacion.md).

Una identidad global puede estar vinculada con registros locales pertenecientes a distintos tenants.

La existencia de una Global Business Identity no permite consultas directas entre esos tenants.

### 3.5. Business Establishment

Representa una sucursal, establecimiento o unidad operativa de una entidad legal.

Ejemplos:

- Casa matriz.
- Sucursal Santo Domingo.
- Centro de distribución Santiago.
- Planta de producción.

Un establecimiento no debe convertirse automáticamente en una identidad legal independiente.

Debe poder tener:

- Dirección.
- Identificadores propios cuando correspondan.
- Contactos.
- Funciones.
- Estado operativo.
- Relaciones con otros establecimientos.
- Fechas de vigencia.

### 3.6. Business Group

Representa un conjunto de entidades legales vinculadas económicamente, corporativamente o administrativamente.

Un grupo empresarial puede contener varias Global Business Identities.

La pertenencia a un mismo grupo no concede acceso automático a información comercial.

Las operaciones entre entidades legales de un mismo grupo siguen en el módulo `intercompany` de VIRTEX; Business Network no las duplica.

> ➕ **Adición A7 — operaciones dentro del grupo.** Esas empresas comparten tenant y ya tienen su propio módulo; pasarlas por la red duplicaría ese módulo (2.10). Ver [adición 7](02-cambios-y-justificacion.md).

### 3.7. Local Business Partner

Representa la contraparte comercial registrada localmente por una organización en su ERP.

Ejemplos:

- Cliente.
- Proveedor.
- Distribuidor.
- Transportista.

Es responsabilidad del dominio empresarial que administra esos registros.

Business Network únicamente debe mantener una referencia o mapping controlado.

Nunca debe sustituir el registro local.

### 3.8. Business Connection

Representa una conexión autorizada entre dos identidades empresariales.

Define el estado de la conexión, sus participantes y las condiciones generales de relación.

No equivale por sí sola a una autorización para consultar cualquier dato.

### 3.9. Business Relationship

Representa la naturaleza comercial de una relación entre dos empresas.

Ejemplos:

- Cliente.
- Proveedor.
- Fabricante.
- Distribuidor.
- Mayorista.
- Minorista.
- Transportista.
- Socio comercial.
- Prestador de servicios.

Una misma pareja de empresas puede tener varios tipos de relación simultáneos.

### 3.10. Business Network Participant

Representa la participación de una empresa en la red.

Debe distinguirse entre:

- Empresa con identidad registrada.
- Empresa verificada.
- Empresa administrada por un cliente VIRTEX.
- Empresa conectada.
- Empresa que utiliza VIRTEX.
- Empresa externa.
- Empresa invitada al portal.

Estas condiciones no deben confundirse.

Una empresa puede existir en el directorio sin ser cliente de VIRTEX ni tener una cuenta activa, pero solo si llegó a la red por una de estas vías: se unió, reclamó su identidad, fue invitada o un cliente de VIRTEX la vinculó con su cliente o proveedor local (8.2).

Estar en el registro oficial de contribuyentes de un país (4.6) no es ninguna de esas vías: la red nunca crea identidades a partir del padrón.

> ✎ **Corrección C3 — el directorio no se llena con el padrón.** Decía solo: «Una empresa puede existir en el directorio sin ser cliente de VIRTEX ni tener una cuenta activa.» El 37 % del padrón de la DGII son personas físicas, protegidas por la Ley 172-13, y crear 803,417 «empresas de la red» desde el archivo haría aparecer una participación que no existe, contra la distinción de esta misma sección. Ver [cambio 3](02-cambios-y-justificacion.md).


---

## 4. Identidad empresarial global

### 4.1. Directorio empresarial global

VIRTEX debe disponer de un directorio global de identidades empresariales.

El directorio contiene solo las empresas de la red (3.10). Es una pieza distinta del registro oficial de contribuyentes (4.6): el registro es una fuente de referencia, con historial, que sirve para verificar identificadores y sugerir datos, y nunca se muestra como «empresas de la red».

> ✎ **Corrección C3 — directorio y padrón son dos piezas.** La propuesta no mencionaba el padrón. Esta sección pide la fuente de cada dato («Fuente de información»): el padrón es una fuente, no un perfil de empresa. Publicarlo como directorio sería el recorrido masivo que prohíbe 7.3. Ver [cambio 3](02-cambios-y-justificacion.md).

Cada identidad podrá almacenar:

- Nombre legal.
- Nombre comercial.
- País de constitución.
- Jurisdicción.
- Tipo de entidad jurídica.
- RNC o identificador fiscal.
- Identificadores registrales.
- Identificadores internacionales.
- Dirección legal.
- Direcciones empresariales publicables.
- Sitios web oficiales.
- Información de contacto autorizada.
- Actividad económica.
- Clasificación empresarial.
- Estado de existencia legal.
- Estado de verificación.
- Evidencias.
- Fuente de información.
- Fecha de actualización.
- Fecha de vigencia.
- Historial de cambios.

Los campos deberán admitir internacionalización.

No se debe asumir que todos los países tienen los mismos atributos, documentos o identificadores.

### 4.2. Identificadores empresariales

Cada identificador debe registrar:

- País emisor.
- Jurisdicción.
- Tipo de identificador.
- Valor original.
- Valor normalizado.
- Entidad a la que corresponde.
- Fecha de emisión, si está disponible.
- Fecha de expiración, si aplica.
- Fecha de inicio de vigencia.
- Fecha de finalización de vigencia.
- Estado.
- Fuente.
- Método de verificación.
- Evidencia.
- Fecha de verificación.

Ejemplos:

- RNC en República Dominicana.
- Identificadores fiscales equivalentes en otros países.
- Identificadores registrales.
- LEI cuando corresponda.
- Identificadores de establecimientos.

Los identificadores deben ser normalizados según las reglas de cada jurisdicción.

La normalización no debe destruir el valor original.

No se debe asumir que identificadores con formatos visualmente parecidos son equivalentes.

### 4.3. Jerarquía de identificación

El proceso de reconocimiento debe considerar:

1. Coincidencia exacta de identificador empresarial verificado y compatible con la jurisdicción.
2. Coincidencia de identificadores registrales.
3. Coincidencia de atributos legales adicionales.
4. Coincidencia de nombre legal.
5. Coincidencia de dirección.
6. Coincidencia de información empresarial complementaria.

La similitud de nombres no debe ser suficiente para fusionar identidades.

Una coincidencia ambigua debe generar una propuesta de vinculación o revisión.

### 4.4. Detección de duplicados

Business Network debe implementar un mecanismo de resolución de identidades duplicadas.

Debe distinguir entre:

- Coincidencia exacta.
- Coincidencia probable.
- Coincidencia ambigua.
- Identidad diferente.
- Identificador incorrecto.
- Identidad duplicada confirmada.

El sistema podrá sugerir coincidencias automáticamente.

No debe fusionar automáticamente identidades únicamente por similitud de nombres o direcciones.

La resolución debe conservar:

- Identidades originales.
- Identidad superviviente.
- Motivo de resolución.
- Evidencias.
- Responsable.
- Fecha.
- Relaciones afectadas.
- Referencias históricas.
- Posibilidad de reversión controlada.

La fusión debe ser una operación gobernada, no una eliminación física.

### 4.5. Normalización internacional

Debe existir una estrategia extensible de normalización por país.

Cada adaptador jurisdiccional podrá definir:

- Tipos de identificadores.
- Reglas de formato.
- Validaciones.
- Fuentes de verificación.
- Requisitos legales.
- Estructuras de direcciones.
- Tipos de entidades jurídicas.
- Estados de vigencia.

Cuando una fuente oficial no esté disponible, el sistema debe reflejar la limitación y no presentar la identidad como oficialmente verificada.

### 4.6. Registro oficial de contribuyentes

> ➕ **Adición A1 — registro oficial de contribuyentes.** La propuesta exige contrastar los identificadores con fuentes oficiales (4.5 y 19.2), pero la DGII no tiene API pública para eso. Hoy VIRTEX consulta `api.digital.gob.do`, que según la DGII no está en funcionamiento, y esa consulta enviaría a un tercero los RNC de los clientes y proveedores de cada tenant. El diseño completo está en [el padrón RNC de la DGII](../padron-rnc/README.md) y en [ADR-0032](../../arquitectura/adr/0032-padron-de-contribuyentes-dgii.md) (propuesta). Ver [adición 1](02-cambios-y-justificacion.md).

Cada país puede tener un registro oficial de contribuyentes que VIRTEX carga como datos de referencia. En República Dominicana es el padrón RNC que publica la DGII.

El registro:

- Es una capacidad general del mercado: lo usan el alta de la empresa, los clientes y proveedores, la elección del comprobante, la caja, las compras, los formatos de envío a la DGII y Business Network. No pertenece a Business Network.
- Se carga desde el archivo oficial de la DGII, que el responsable del producto sube ya corregido; VIRTEX lo toma como correcto e íntegro y no reescribe ningún valor. Cada carga es una versión con su fecha, su huella SHA-256 y sus conteos.
- Valida el archivo antes de usarlo (encabezado, columnas, codificación, conteos y umbrales de variación) y deja en cuarentena el que no pasa, sin tocar la versión vigente.
- Cambia de versión de una sola vez y conserva el historial de altas, bajas y cambios de estado.
- Responde por número exacto; la búsqueda por nombre solo devuelve personas jurídicas y tiene límites de consulta.
- No permite copias masivas, ni desde la API ni desde la base de datos.
- Alerta cuando la versión vigente lleva más de 48 horas sin actualizarse (20.3).

Business Network lo usa para:

- Contrastar un identificador con una fuente oficial (nivel 3 de 19.2), citando la fecha de la versión.
- Sugerir el nombre legal, el estado y la actividad al vincular un registro local (8.2).
- Avisar cuando un contribuyente vinculado pasa a suspendido, dado de baja o anulado.

Nunca lo usa para crear identidades ni para poblar el directorio (3.10 y 4.1).


---

## 5. Gobernanza, propiedad y administración de identidades

### 5.1. Principio de propiedad

Una organización que registra una empresa como proveedor no adquiere propiedad sobre su identidad global.

La referencia comercial no concede autoridad administrativa.

La identidad global debe tener un modelo de gobernanza independiente.

### 5.2. Roles de gobernanza

Se contemplan tres niveles principales.

#### A. VIRTEX Identity Authority

Responsable de la gobernanza central de identidades.

Funciones:

- Verificación.
- Resolución de duplicados.
- Revisión de disputas.
- Gestión de evidencias.
- Corrección de inconsistencias.
- Resolución de conflictos de autoridad.
- Administración de estados.
- Supervisión de cambios legales.
- Control de operaciones de fusión y separación.

No debe modificar arbitrariamente condiciones comerciales privadas.

#### B. Business Identity Owner

Representante autorizado de la entidad legal.

Puede:

- Reclamar la administración de una identidad.
- Solicitar cambios.
- Actualizar información autorizada.
- Registrar representantes.
- Administrar contactos publicables.
- Aportar evidencias.
- Reportar información incorrecta.
- Gestionar publicaciones.
- Solicitar la desvinculación de representantes.

La autoridad debe estar demostrada y limitada por alcance.

Solo puede ser Business Identity Owner quien alcance el nivel 5 de verificación (19.2) y entre con doble factor. Una firma contable que administra la empresa de un cliente actúa por delegación de ese cliente (5.4 y ADR-0029), nunca como dueña de su identidad.

> ➕ **Adición A3 — quién puede ser dueño.** La sección 17.6 nombra el secuestro de cuentas y el abuso de representantes como amenazas, y el dueño es la cuenta más valiosa de la red. Ver [adición 3](02-cambios-y-justificacion.md).

#### C. Connected Organization

Organización que mantiene una relación comercial con la identidad.

Puede:

- Consultar información publicable.
- Proponer correcciones.
- Reportar inconsistencias.
- Solicitar conexiones.
- Administrar sus relaciones comerciales.
- Compartir documentos propios bajo autorización.

No puede modificar directamente la identidad global de otra empresa.

### 5.3. Reclamación de identidad

Una empresa debe poder reclamar la administración de una identidad global existente.

El proceso debe contemplar:

1. Identificación del solicitante.
2. Identificación de la entidad legal.
3. Verificación de autoridad.
4. Presentación de evidencias.
5. Revisión automática o manual.
6. Resolución.
7. Registro de representantes autorizados.
8. Auditoría.

Una reclamación pendiente no debe otorgar automáticamente permisos de administración.

### 5.4. Representación empresarial

Una entidad legal puede tener múltiples representantes.

Deben existir mecanismos para:

- Registrar representantes.
- Asignar roles.
- Definir alcances.
- Limitar facultades.
- Establecer vigencia.
- Revocar representación.
- Registrar delegaciones.
- Mantener historial.

La administración de una identidad no debe implicar autoridad ilimitada sobre documentos, relaciones o cuentas comerciales.

### 5.5. Conflictos de autoridad

Si dos organizaciones o representantes reclaman administrar la misma identidad, el sistema debe:

- Detectar el conflicto.
- Suspender cambios administrativos disputados cuando corresponda.
- Mantener disponibles las funciones no afectadas.
- Registrar evidencias.
- Notificar a las partes autorizadas.
- Permitir revisión.
- Resolver mediante un procedimiento documentado.


---

## 6. Jerarquía empresarial y relaciones legales

### 6.1. Estructura empresarial

Business Network debe soportar estructuras corporativas complejas.

Ejemplos:

- Matriz y subsidiarias.
- Empresa y sucursales.
- Grupo empresarial.
- Empresas relacionadas.
- Empresas sucesoras.
- Fusiones.
- Escisiones.
- Cambios de razón social.

### 6.2. Relaciones estructurales

Se deben contemplar relaciones tipadas como:

- `branch_of`
- `subsidiary_of`
- `owned_by`
- `parent_of`
- `member_of_group`
- `successor_of`
- `merged_into`
- `spun_off_from`
- `operates_as`

Cada relación debe tener:

- Entidad de origen.
- Entidad de destino.
- Tipo.
- Fecha de inicio.
- Fecha de finalización.
- Estado.
- Evidencia.
- Fuente.
- Nivel de verificación.
- Responsable de registro.

### 6.3. Cambios legales

Los cambios de razón social no deben crear automáticamente una identidad nueva.

Las fusiones, adquisiciones y escisiones deben representarse mediante relaciones históricas y fechas de vigencia.

La identidad anterior no debe desaparecer.

Cuando una entidad deje de existir legalmente, su estado debe reflejarlo sin destruir sus referencias históricas.


---

## 7. Descubrimiento y directorio empresarial

### 7.1. Capacidades de descubrimiento

Business Network permitirá buscar empresas mediante:

- Nombre legal.
- Nombre comercial.
- Identificador fiscal.
- Identificador registral.
- País.
- Actividad económica.
- Información empresarial publicable.
- Identificadores autorizados.

La disponibilidad de cada criterio dependerá de las reglas de privacidad.

### 7.2. Privacidad del directorio

La existencia de una identidad global no significa que sea públicamente descubrible.

Cada identidad debe tener políticas de visibilidad.

Estados conceptuales:

- No publicada.
- Visible bajo coincidencia exacta.
- Visible para organizaciones autorizadas.
- Visible en el directorio de la red.
- Información restringida.
- Suspendida de publicación.

Visibilidad por defecto:

- Una persona física con identificador fiscal queda «Visible bajo coincidencia exacta»: solo aparece si se busca su número exacto, y nunca en el directorio de la red.
- Una empresa queda «Visible para organizaciones autorizadas»: solo sabe que está en la red quien ya la tiene vinculada como cliente o proveedor (8.1).
- Pasar a «Visible en el directorio de la red» lo decide cada empresa, de forma expresa y revocable.

> ✎ **Corrección C4 — visibilidad por defecto.** La propuesta definía los seis estados, pero no cuál se aplica por defecto. Con estos valores, la regla siguiente se cumple desde el diseño y no con un ajuste que alguien puede olvidar; además, la Ley 172-13 protege a las personas físicas. Ver [cambio 4](02-cambios-y-justificacion.md).

No se debe revelar que una empresa utiliza VIRTEX sin autorización.

Tampoco se debe permitir enumerar identidades para descubrir empresas privadas o relaciones comerciales.

### 7.3. Búsqueda protegida

La búsqueda debe prevenir:

- Enumeración masiva.
- Descubrimiento de clientes de otros tenants.
- Revelación de relaciones comerciales.
- Extracción automatizada de contactos.
- Consultas abusivas por identificadores.
- Inferencia de información privada mediante respuestas diferenciales.

Se deben aplicar límites de consulta, controles de abuso, autorización y monitoreo.

### 7.4. Resultado de búsqueda

El resultado debe contener únicamente información que el solicitante esté autorizado a conocer.

Cuando no sea posible revelar la existencia de una identidad, la respuesta debe evitar confirmar o negar información protegida.


---

## 8. Vinculación con registros empresariales locales

### 8.1. Business Partner Mapping

Business Network debe mantener una relación controlada entre:

- Global Business Identity.
- Entidad legal propietaria del registro local (`organization_id`).
- Organización y tenant de esa entidad legal, que se deducen de ella.
- Identificador del registro local.
- Tipo de contraparte.
- Estado de vinculación.

El registro local continúa perteneciendo al dominio empresarial que lo administra.

> ✎ **Corrección C2 — el dueño es la entidad legal.** Decía «Organización propietaria del registro local» y «Tenant». En VIRTEX todo dato de negocio pertenece a una entidad legal, y cada petición trabaja en una sola (reglas T1 y T4 del doc 02). Si el vínculo fuera de la organización, la empresa B de un grupo vería los proveedores y las conexiones de la empresa A. Ver [cambio 2](02-cambios-y-justificacion.md).

### 8.2. Proceso de vinculación

Cuando una organización cree un cliente o proveedor:

1. El dominio local crea su registro.
2. Se normalizan los identificadores.
3. Business Network recibe una solicitud de reconocimiento.
4. Se buscan identidades compatibles.
5. Se calcula el nivel de coincidencia.
6. Se presenta una sugerencia cuando corresponde.
7. El usuario confirma, rechaza o solicita revisión.
8. Se registra el mapping.
9. Se conserva el historial.

### 8.3. Reglas de vinculación

- Nunca fusionar registros locales automáticamente.
- Nunca modificar códigos locales.
- No modificar condiciones comerciales.
- No modificar saldos.
- No modificar cuentas contables.
- No modificar movimientos históricos.
- No transferir propiedad del registro.
- No conceder acceso a otros tenants.

### 8.4. Correcciones

Debe ser posible:

- Desvincular un registro.
- Corregir un mapping.
- Sustituir una identidad vinculada.
- Reportar una coincidencia incorrecta.
- Revisar mappings históricos.

Todas estas operaciones deben estar auditadas.


---

## 9. Conexiones empresariales

### 9.1. Business Connection

Una empresa podrá solicitar una conexión comercial con otra.

Ejemplo:

Supermercado A solicita conectar con Molinos S.A.

La contraparte recibirá una solicitud y podrá:

- Aceptar.
- Rechazar.
- Solicitar información adicional.
- Aceptar con alcance limitado.
- Mantener la solicitud pendiente.
- Revocar posteriormente la conexión.

### 9.2. Estados de conexión

Estados mínimos:

- `draft`
- `pending`
- `under_review`
- `accepted`
- `rejected`
- `suspended`
- `revoked`
- `expired`

Las transiciones deben estar definidas y validadas en el backend.

Una conexión revocada no debe reactivarse silenciosamente.

La reactivación debe producir una nueva autorización o un proceso de restablecimiento explícito.

### 9.3. Bilateralidad

La conexión debe tener participantes identificados y una aceptación verificable.

Debe conservar:

- Solicitante.
- Destinatario.
- Identidades participantes.
- Representantes que actuaron.
- Fecha de solicitud.
- Fecha de aceptación.
- Condiciones.
- Estado.
- Historial.
- Motivo de rechazo o revocación.

### 9.4. Relaciones comerciales

Tipos iniciales:

- Cliente.
- Proveedor.
- Distribuidor.
- Fabricante.
- Mayorista.
- Minorista.
- Transportista.
- Socio comercial.
- Prestador de servicios.
- Agente.
- Intermediario.
- Otro tipo configurable.

Una misma conexión puede contener varias relaciones.

La relación comercial debe ser independiente del estado técnico de la conexión.

### 9.5. Gestión de múltiples relaciones

Una misma pareja de empresas puede tener simultáneamente:

- Relación cliente-proveedor.
- Relación de distribución.
- Relación logística.
- Relación de servicios.

Cada relación debe tener su propio alcance, estado, vigencia y permisos.

### 9.6. Revocación

Al revocar una conexión:

- Se bloquean nuevos intercambios que dependan de ella.
- Se revocan las autorizaciones derivadas que deban terminar.
- Se invalidan credenciales o tokens de acceso asociados cuando corresponda.
- Se preservan documentos históricos.
- Se mantienen registros de auditoría.
- Se aplican las políticas de retención existentes.
- Se permite consultar documentos históricos únicamente a los participantes que conserven autorización para ello.

La revocación no debe destruir obligaciones legales ni evidencia documental.


---

## 10. Autorización, consentimiento y control de acceso

Esta sección constituye uno de los componentes más importantes de toda la arquitectura.

### 10.1. Modelo de autorización

Business Network debe utilizar un modelo combinado:

RBAC: control basado en roles.

ABAC: control basado en atributos y contexto.

Relationship-Based Access Control: control basado en relaciones entre participantes.

Cada mecanismo resuelve una dimensión diferente.

RBAC determina qué puede hacer un rol.

ABAC determina bajo qué condiciones puede realizarlo.

El control basado en relaciones determina si existe un vínculo válido entre los participantes.

Los tres se construyen dentro del módulo de autorización que VIRTEX ya tiene (ADR-0007: RBAC + ABAC + políticas contextuales). La conexión y el consentimiento vigentes entran como condiciones de esas políticas. No hay un motor de autorización aparte.

> ✎ **Corrección C7 — sin motor de autorización aparte.** La propuesta pedía este modelo combinado y entregaba un «Motor de autorización» en la fase de directorio y conexiones. La combinación se mantiene; cambia dónde vive, y no por costo: con la regla en la misma base que la conexión, al revocarla la siguiente petición ya se rechaza (10.9), mientras que un motor aparte guarda sus propios datos y tarda en enterarse. Además, 16.7 pide reutilizar el sistema central, y un servicio consultado en cada petición es un punto más de falla (ADR-0003). Ver [cambio 7](02-cambios-y-justificacion.md).

### 10.2. Dimensiones de autorización

Toda decisión debe considerar, cuando corresponda:

- Tenant.
- Organization.
- Identidad empresarial.
- Entidad legal.
- Establecimiento.
- Usuario.
- Rol.
- Relación comercial.
- Conexión.
- Tipo de documento.
- Tipo de información.
- Acción.
- Finalidad.
- Destinatario.
- Vigencia.
- Estado del consentimiento.
- Estado del documento.
- Restricciones legales.

### 10.3. Denegación por defecto

Toda operación debe estar denegada salvo que exista una autorización válida.

No se deben inferir permisos de manera implícita.

### 10.4. Separación de permisos

Se deben distinguir permisos para:

- Descubrir una identidad.
- Consultar información pública.
- Consultar información restringida.
- Solicitar conexión.
- Aceptar conexión.
- Administrar conexión.
- Publicar información.
- Compartir información.
- Enviar documentos.
- Recibir documentos.
- Consultar documentos.
- Descargar documentos.
- Aceptar documentos.
- Rechazar documentos.
- Administrar usuarios externos.
- Revocar permisos.

Recibir un documento no concede automáticamente acceso general a todos los documentos de la empresa emisora.

### 10.5. Business Connection Consent

El consentimiento debe registrar:

- Participantes.
- Identidad que otorga el consentimiento.
- Representante autorizado.
- Finalidad.
- Datos permitidos.
- Tipos de documentos.
- Acciones permitidas.
- Alcance.
- Vigencia.
- Condiciones.
- Versión de política.
- Fecha de aceptación.
- Evidencia.
- Estado.
- Fecha de revocación.

### 10.6. Autorizaciones granulares

Ejemplo:

Supermercado A autoriza a Molinos S.A. a recibir:

- Órdenes de compra.
- Modificaciones de órdenes.
- Avisos de despacho.

Pero no autoriza automáticamente:

- Acceso a documentos internos.
- Acceso a otros proveedores.
- Acceso a información financiera.
- Acceso a contratos internos.
- Consulta de otros clientes.
- Consulta de precios negociados con terceros.

### 10.7. Evaluación de permisos

El backend debe evaluar las autorizaciones antes de ejecutar cada operación.

La evaluación debe considerar:

1. Identidad autenticada.
2. Entidad legal representada (`organization_id`), una sola por petición.
3. Tenant de origen, deducido de esa entidad legal.
4. Recurso solicitado.
5. Propiedad del recurso.
6. Conexión vigente.
7. Relación comercial aplicable.
8. Consentimiento vigente.
9. Rol y atributos.
10. Finalidad permitida.
11. Restricciones legales.
12. Estado del documento.

> ✎ **Corrección C2 — el dueño es la entidad legal.** Decía «Organización representada» y «Tenant de origen». Cada petición trabaja en una sola entidad legal (regla T4 del doc 02); la organización y el tenant se deducen de ella. Ver [cambio 2](02-cambios-y-justificacion.md).

### 10.8. Versionado de políticas

Las políticas de autorización deben tener versiones.

Cada decisión importante debe poder reconstruirse con referencia a la política que estaba vigente.

### 10.9. Revocación efectiva

La revocación debe impedir nuevos accesos y operaciones.

Se deben controlar:

- Tokens activos.
- Sesiones externas.
- URLs firmadas.
- Credenciales de integración.
- Permisos heredados.
- Cachés de autorización.
- Suscripciones a eventos.

Las URLs de descarga deben ser temporales y limitarse al recurso autorizado.

### 10.10. Registro de decisiones

Deben registrarse las decisiones relevantes:

- Permitido.
- Denegado.
- Motivo.
- Política aplicada.
- Contexto.
- Participantes.
- Fecha.
- Recurso.

No se deben almacenar indiscriminadamente datos sensibles en los logs.


---

## 11. Intercambio documental empresarial

### 11.1. Business Network Exchange

Business Network debe proporcionar un mecanismo de intercambio documental independiente de los sistemas internos de cada organización.

El intercambio no debe requerir acceso directo a la base de datos de la contraparte.

### 11.2. Documentos soportados

Compras y abastecimiento

- Solicitudes de cotización.
- Cotizaciones.
- Órdenes de compra.
- Modificaciones de órdenes.
- Cancelaciones.
- Confirmaciones de órdenes.

Logística

- Avisos de despacho.
- Confirmaciones de despacho.
- Confirmaciones de recepción.
- Documentos de transporte.
- Información logística autorizada.

Facturación

- Facturas.
- Notas de crédito.
- Notas de débito.
- Facturas corregidas.
- Documentos fiscales electrónicos cuando corresponda.

En República Dominicana, la factura y sus notas de crédito y de débito viajan siempre por la facturación electrónica de la DGII (e-CF), que VIRTEX ya emite y recibe. La red no transporta una segunda copia fiscal: relaciona el e-CF con la orden, el despacho y la recepción, y comparte su estado. En otros países se usa el sistema oficial de cada país, desde su paquete de localización.

> ✎ **Corrección C5 — la factura en RD va por la DGII.** Decía que la factura es uno de los documentos del intercambio y que los documentos fiscales se usan «cuando corresponda». La validez fiscal la da el flujo de la DGII; un segundo camino crea dos versiones de la misma factura que pueden no coincidir. La recepción de e-CF ya existe y 2.10 prohíbe duplicarla, y 26.5 pide que lo propio de RD viva en la parte de RD. Ver [cambio 5](02-cambios-y-justificacion.md).

Pagos

- Avisos de pago.
- Confirmaciones de pago.
- Estados de cuenta autorizados.
- Información de conciliación permitida.

La red intercambia avisos, confirmaciones e información para conciliar, pero no mueve ni guarda dinero: no inicia pagos, no custodia fondos y no actúa como intermediaria de pagos.

> ➕ **Adición A5 — la red no mueve dinero.** Manejar dinero de terceros es una actividad regulada (verificar con abogado local). Dejarlo escrito evita que una fase futura lo agregue sin esa revisión. Ver [adición 5](02-cambios-y-justificacion.md).

Información comercial

- Catálogos.
- Productos.
- Listas de precios.
- Cotizaciones.
- Documentación comercial.
- Documentación legal autorizada.

### 11.3. Sobre documental

Cada intercambio debe tener un sobre de transporte y control.

El sobre debe contener, como mínimo:

- Identificador único.
- Emisor.
- Destinatario.
- Identidad empresarial de origen.
- Identidad empresarial de destino.
- Entidad legal emisora (`organization_id`).
- Entidad legal destinataria cuando corresponda.
- Tenant de origen, deducido de la entidad legal emisora.
- Tipo de documento.
- Identificador del documento original.
- Versión.
- Fecha de emisión.
- Fecha de envío.
- Finalidad.
- Clasificación.
- Referencia a la conexión.
- Referencia a la autorización.
- Referencia de correlación.
- Metadatos de transporte.
- Integridad verificable.
- Estado de entrega.

Los datos del sobre no deben sustituir el contenido comercial del documento.

> ✎ **Corrección C2 — el dueño es la entidad legal.** Decía «Organización emisora», «Organización destinataria cuando corresponda» y «Tenant de origen». Ver [cambio 2](02-cambios-y-justificacion.md).

### 11.4. Ciclo de vida documental

Se deben distinguir los siguientes estados:

- `created`
- `validated`
- `authorized`
- `queued`
- `dispatched`
- `delivered`
- `acknowledged`
- `accepted`
- `partially_accepted`
- `rejected`
- `failed`
- `cancelled`
- `expired`

Las transiciones dependen del tipo documental.

No todos los documentos utilizan todos los estados.

Es obligatorio distinguir:

Dispatched: el sistema inició el envío.

Delivered: el canal receptor confirmó la entrega técnica.

Acknowledged: el receptor confirmó la recepción del mensaje o documento.

Accepted: el receptor aceptó el contenido comercial.

Processed: el sistema destinatario confirmó el procesamiento de negocio, cuando el flujo lo contemple.

Una entrega técnica no implica aceptación comercial.

En el sistema de quien recibe, todo documento entra como borrador: una orden de compra recibida crea un pedido de venta en borrador, y una factura recibida, una factura de compra en borrador. Nada se aprueba, se contabiliza ni se paga solo: una persona autorizada de la entidad legal receptora lo revisa y lo confirma.

> ✎ **Corrección C6 — lo recibido llega en borrador.** La sección distinguía la entrega técnica de la aceptación comercial, pero no decía qué crea el sistema de quien recibe. Es la forma concreta de cumplir la regla anterior, y protege el control interno de quien recibe: un error o un fraude del que envía no entra solo a su contabilidad. Ver [cambio 6](02-cambios-y-justificacion.md).

> 🔗 **Implantación conjunta — el pedido de venta todavía no existe.** VIRTEX tiene órdenes de compra y facturas de compra, pero ninguna entidad de pedido de venta. Se construye en el dominio de ventas antes de que la fase 4 reciba órdenes, y la API pública también lo necesita para exponer pedidos. Las facturas recibidas ya tienen su destino: la factura de compra. Ver [la actualización del 21-12-2026](02-cambios-y-justificacion.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

### 11.5. Versionado documental

Los documentos deben conservar versiones.

Una modificación debe generar una nueva versión o un nuevo documento relacionado, según el tipo y las reglas de negocio.

No se deben sobrescribir silenciosamente documentos previamente emitidos.

Cada versión debe conservar:

- Contenido.
- Identificador.
- Número de versión.
- Hash.
- Fecha.
- Emisor.
- Motivo de modificación.
- Referencia a la versión anterior.
- Estado.
- Evidencia.

### 11.6. Integridad y autenticidad

Se deben implementar mecanismos para verificar:

- Integridad del contenido.
- Autenticidad del emisor cuando corresponda.
- Integridad del transporte.
- Identidad del destinatario.
- Referencia documental.
- Evidencia de entrega.

Se podrán utilizar hashes criptográficos, firmas digitales y mecanismos de sellado temporal según el riesgo y los requisitos jurídicos.

Un hash demuestra integridad del contenido, pero no demuestra por sí mismo quién lo emitió.

La firma digital debe utilizarse cuando se requiera autenticidad criptográfica o validez legal.

### 11.7. Almacenamiento

Los documentos deben almacenarse de acuerdo con las responsabilidades de cada dominio.

Business Network no debe apropiarse de todos los documentos empresariales.

Debe distinguir entre:

- Documento original del emisor.
- Copia de intercambio.
- Sobre de transporte.
- Acuse.
- Evidencia de entrega.
- Documento recibido.
- Referencia al documento almacenado en otro dominio.

La retención debe respetar los requisitos legales y las políticas documentales existentes.

Dónde vive cada parte:

- La parte central de Business Network guarda solo el sobre, los estados, las huellas (hashes) y la ruta.
- El contenido del documento vive en la entidad legal que lo envía y en la que lo recibe, dentro de su tenant y protegido por su RLS.

> ✎ **Corrección C9 — el contenido vive en los tenants.** La propuesta decía que la red no debe apropiarse de los documentos, pero no dónde vive cada parte. Cada región guarda sus propios datos (ADR-0011); si alguien entra a la parte central, no encuentra documentos; y se guarda solo lo mínimo (18.2). Ver [cambio 9](02-cambios-y-justificacion.md).

### 11.8. Trazabilidad

Cada documento debe permitir reconstruir:

- Creación.
- Validación.
- Autorización.
- Envío.
- Entrega.
- Acuse.
- Aceptación o rechazo.
- Reintentos.
- Modificaciones.
- Cancelaciones.
- Errores.


---

## 12. Business Network Exchange Gateway

Se establece un componente conceptual específico para gestionar el intercambio.

### 12.1. Responsabilidad

Business Network Exchange Gateway será responsable de coordinar el intercambio documental entre organizaciones y sistemas externos.

No sustituye los dominios funcionales que crean los documentos.

No debe convertirse en un ERP paralelo.

### 12.2. Responsabilidades funcionales

- Recibir solicitudes de intercambio.
- Validar el sobre.
- Validar el documento.
- Identificar emisor y destinatario.
- Comprobar la conexión.
- Evaluar permisos.
- Comprobar la finalidad.
- Determinar el canal.
- Enrutar documentos.
- Aplicar idempotencia.
- Registrar entregas.
- Procesar acuses.
- Gestionar reintentos.
- Gestionar errores.
- Aplicar políticas de retención.
- Emitir eventos.
- Mantener correlación.

### 12.3. Separación entre transporte y negocio

El Gateway debe separar:

- Transporte.
- Entrega.
- Validación estructural.
- Validación de negocio.
- Aceptación comercial.

Un mensaje puede estar correctamente entregado y ser rechazado comercialmente.

### 12.4. Enrutamiento

El enrutamiento debe utilizar:

- Identidad destinataria.
- Endpoint registrado.
- Canal autorizado.
- Tipo documental.
- Preferencias de integración.
- Compatibilidad de formatos.
- Políticas de seguridad.
- Estado de conexión.

No debe enviar información a endpoints no verificados o no autorizados.

### 12.5. Idempotencia

Cada operación de intercambio debe utilizar una clave de idempotencia apropiada.

Los reintentos no deben producir:

- Órdenes duplicadas.
- Facturas duplicadas.
- Confirmaciones repetidas como nuevas operaciones.
- Entregas inconsistentes.

Se debe distinguir entre una repetición técnica y un nuevo documento comercial.

### 12.6. Reintentos y errores

Se deben contemplar:

- Errores temporales.
- Errores permanentes.
- Errores de autenticación.
- Errores de autorización.
- Errores de formato.
- Errores de validación.
- Endpoints no disponibles.
- Rechazos comerciales.

Los reintentos deben tener límites y políticas configurables.

Los mensajes que no puedan procesarse deben pasar a mecanismos de recuperación o dead-letter queues.

### 12.7. Consistencia distribuida

No se debe asumir que las operaciones entre dos organizaciones pueden ejecutarse dentro de una única transacción de base de datos.

Se debe utilizar un modelo de consistencia eventual para la entrega de eventos y documentos.

Cuando corresponda, se podrán utilizar patrones Saga para coordinar procesos empresariales de varios pasos.

No se deben mantener transacciones distribuidas prolongadas entre tenants.


---

## 13. Arquitectura basada en eventos

### 13.1. Objetivo

Business Network debe soportar eventos para desacoplar las operaciones entre organizaciones.

Los eventos no sustituyen los documentos ni los registros transaccionales.

Representan hechos ocurridos dentro del ciclo de vida.

### 13.2. Eventos principales

Identidad

- `business.identity.created`
- `business.identity.updated`
- `business.identity.claimed`
- `business.identity.verified`
- `business.identity.disputed`
- `business.identity.merged`
- `business.identity.status_changed`

Conexiones

- `business.connection.requested`
- `business.connection.accepted`
- `business.connection.rejected`
- `business.connection.suspended`
- `business.connection.revoked`

Consentimientos

- `business.consent.granted`
- `business.consent.updated`
- `business.consent.expired`
- `business.consent.revoked`

Intercambio

- `business.document.created`
- `business.document.validated`
- `business.document.authorized`
- `business.document.dispatched`
- `business.document.delivered`
- `business.document.acknowledged`
- `business.document.accepted`
- `business.document.rejected`
- `business.document.failed`

### 13.3. Contrato de eventos

Cada evento debe incluir:

- Identificador único.
- Tipo.
- Versión del esquema.
- Fecha de ocurrencia.
- Fecha de publicación.
- Emisor.
- Contexto de entidad legal (`organization_id`).
- Referencia de correlación.
- Referencia de causalidad.
- Identificador del agregado.
- Metadatos necesarios.

Los eventos no deben contener información privada innecesaria.

> ✎ **Corrección C2 — el dueño es la entidad legal (aplicado también aquí).** Decía «Contexto de organización». Es la misma idea que el cambio 2 corrige en 8.1, 10.7, 11.3 y 16.11. Ver [cambio 2](02-cambios-y-justificacion.md).

### 13.4. Patrones obligatorios

La arquitectura debe considerar:

- Transactional Outbox.
- Consumidores idempotentes.
- Reintentos controlados.
- Dead-letter queues.
- Versionado de esquemas.
- Correlation IDs.
- Causalidad.
- Ordenamiento por agregado cuando sea necesario.
- Observabilidad de consumidores.

### 13.5. Entrega de eventos

No se debe prometer entrega exactamente una vez como garantía general del transporte.

Se debe diseñar para entrega al menos una vez, con consumidores idempotentes y deduplicación.

Las suscripciones deben estar limitadas por permisos.

Una organización no debe poder suscribirse a eventos privados de otra organización.


---

## 14. Canales e interoperabilidad externa

### 14.1. Principio de interoperabilidad

Business Network no debe funcionar exclusivamente entre empresas que utilizan VIRTEX.

Debe soportar sistemas empresariales externos mediante adaptadores.

### 14.2. Canales previstos

| Canal | Responsabilidad |
|---|---|
| VIRTEX Business Network | Intercambio nativo |
| API REST | Integración directa |
| Webhooks | Notificación de eventos |
| cXML | Intercambio comercial |
| X12 | EDI |
| EDIFACT | EDI internacional |
| AS2 | Transporte EDI seguro |
| Email | Notificaciones y documentos cuando corresponda |
| Portal web | Interacción externa |
| Adaptadores específicos | Integración con ERP y sistemas de terceros |
| e-CF de la DGII (República Dominicana) | Canal obligatorio en RD para la factura, las notas de crédito y de débito y su estado; en otros países, el sistema oficial de cada país |

> ✎ **Corrección C5 — canal fiscal obligatorio.** La tabla no incluía a la DGII. Ver [cambio 5](02-cambios-y-justificacion.md).

### 14.3. Adaptadores

Cada adaptador debe implementar contratos comunes.

Debe encargarse de:

- Transformación de formatos.
- Validación.
- Autenticación.
- Transporte.
- Recepción.
- Acuses.
- Gestión de errores.
- Registro de operaciones.

No debe incorporar reglas de negocio que pertenecen al dominio documental o comercial.

### 14.4. API REST

Las APIs deben proporcionar operaciones para:

- Consultar identidades autorizadas.
- Gestionar conexiones.
- Administrar relaciones.
- Gestionar consentimientos.
- Registrar endpoints.
- Enviar documentos.
- Consultar estados.
- Recibir acuses.
- Administrar integraciones.

Deben contemplar:

- Versionado.
- Autenticación.
- Autorización.
- Límites de consumo.
- Idempotencia.
- Paginación.
- Validación de esquemas.
- Manejo consistente de errores.
- Correlation IDs.

> 🔗 **Implantación conjunta — una sola API.** Estas APIs son parte de la API pública de VIRTEX (ADR-0034): la misma dirección (`api.virtex.com/v1`), el mismo contrato y su versionado, las aplicaciones e instalaciones, la empresa de cada petición, los alcances del catálogo de permisos, las cuotas, la idempotencia, los errores y las trazas. Cubren cada punto de esta lista; la red no construye otra API. Ver [la actualización del 21-12-2026](02-cambios-y-justificacion.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

### 14.5. Webhooks

Los webhooks deben contar con:

- Registro de endpoints.
- Verificación de propiedad.
- Autenticación.
- Firma de mensajes.
- Secretos rotables.
- Reintentos.
- Control de duplicados.
- Confirmación de entrega.
- Desactivación de endpoints inválidos.
- Registro de resultados.

> 🔗 **Implantación conjunta — un solo servicio de webhooks.** Los webhooks de la red los entrega el servicio común de la API pública: cabeceras de Standard Webhooks, secreto rotable con dos firmas vigentes, reintentos durante 72 horas, destinos verificados y protegidos contra SSRF, y desactivación con aviso al administrador. Cubre cada punto de esta lista. Ver [la actualización del 21-12-2026](02-cambios-y-justificacion.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

### 14.6. EDI y formatos comerciales

La arquitectura debe permitir transformar documentos internos a formatos externos.

Los formatos no deben convertirse en el modelo de dominio interno.

Debe existir un modelo canónico de intercambio y adaptadores por estándar.

Los formatos iniciales se priorizarán según los casos de uso reales.

El modelo canónico y los adaptadores se construyen en su fase. Cada estándar (cXML, X12, EDIFACT, AS2, Peppol) se implementa junto con un socio real que lo use, con su guía de implementación y su certificación (por ejemplo, la de Drummond para AS2), o mediante un proveedor ya certificado. Peppol exige operar como punto de acceso certificado y solo aplica en los países que lo usan; República Dominicana no lo usa.

> ✎ **Corrección C10 — cada estándar con un socio real (precisión).** No existe un X12 o un EDIFACT «genérico»: cada socio publica su propia guía, y sin un socio no hay forma de probar que funciona (30.6 exige pruebas reales). Un punto AS2 abierto y sin uso solo agrega superficie de ataque. Ver [cambio 10](02-cambios-y-justificacion.md).

### 14.7. AS2

Cuando se implemente AS2, deberán considerarse:

- Certificados.
- Autenticación.
- Cifrado.
- Firmas.
- MDN.
- Acuses síncronos o asíncronos.
- Rotación de certificados.
- Gestión de errores.
- Trazabilidad.

### 14.8. Selección automática del canal

VIRTEX podrá seleccionar el canal preferido según:

1. Compatibilidad.
2. Configuración del destinatario.
3. Autorización.
4. Disponibilidad.
5. Requisitos de seguridad.
6. Prioridad configurada.
7. Capacidad del canal.
8. Requisitos del documento.

El canal no debe cambiar silenciosamente hacia uno menos seguro.

Un canal alternativo debe cumplir las políticas aplicables.

### 14.9. Registro de resultados

Debe distinguirse entre:

- Envío iniciado.
- Envío completado.
- Entrega confirmada.
- Acuse recibido.
- Documento aceptado.
- Documento rechazado.
- Error de transporte.
- Error de procesamiento.


---

## 15. Portal de proveedores y contrapartes externas

### 15.1. Objetivo

Permitir que empresas externas participen en intercambios comerciales sin tener que contratar un ERP completo.

### 15.2. Acceso externo

Debe existir un modelo de acceso limitado para:

- Proveedores invitados.
- Clientes invitados.
- Distribuidores.
- Transportistas.
- Contrapartes ocasionales.

El acceso no debe implicar convertirse en un tenant completo de VIRTEX.

### 15.3. Funcionalidades

El portal podrá permitir:

- Recibir órdenes de compra.
- Confirmar órdenes.
- Rechazar órdenes.
- Aceptar parcialmente.
- Solicitar modificaciones.
- Consultar documentos recibidos.
- Enviar cotizaciones.
- Compartir catálogos autorizados.
- Enviar facturas.
- Consultar estados.
- Confirmar despachos.
- Enviar avisos de despacho.
- Gestionar usuarios externos.
- Administrar permisos de acceso.
- Consultar historial autorizado.

### 15.4. Modelo de usuarios externos

Los usuarios externos deben tener:

- Identidad autenticada.
- Organización representada.
- Entidad legal representada cuando corresponda.
- Relación de acceso.
- Roles.
- Permisos.
- Vigencia.
- Estado.
- Auditoría.

La autenticación y el ciclo de vida de usuarios deben reutilizar el dominio Identity existente.

### 15.5. Seguridad del portal

Se deben implementar:

- MFA cuando corresponda.
- Sesiones seguras.
- Protección contra fuerza bruta.
- Control de acceso por recurso.
- Expiración de sesiones.
- Revocación.
- Límites de descarga.
- Protección de documentos.
- Auditoría.
- Protección contra CSRF, XSS y otras amenazas aplicables.

### 15.6. Restricciones

Un usuario externo no debe poder:

- Consultar otros proveedores.
- Descubrir otros clientes.
- Acceder a información contable privada.
- Modificar documentos originales de otra empresa.
- Consultar información no autorizada.
- Cambiar la identidad global sin facultades.
- Administrar conexiones ajenas.


---

## 16. Modelo de datos propuesto

### 16.1. Criterios generales

Se establece un dominio independiente de Business Network.

El modelo físico definitivo deberá validarse contra los dominios existentes antes de crear nuevas tablas.

No se deben duplicar entidades que ya tengan una responsabilidad definida en la arquitectura de VIRTEX.

Se debe mantener integridad referencial, historial y trazabilidad.

### 16.2. Identidades

| Entidad | Responsabilidad |
|---|---|
| `global_business_identity` | Identidad empresarial global |
| `business_identity_identifier` | Identificadores fiscales y registrales |
| `business_identity_verification` | Verificaciones y evidencias |
| `business_identity_claim` | Solicitudes de reclamación de identidad |
| `business_identity_membership` | Representantes y administradores autorizados |
| `business_identity_history` | Historial de cambios |
| `business_identity_merge` | Resoluciones de identidades duplicadas |
| `business_identity_dispute` | Disputas de identidad |
| `business_identity_source` | Procedencia de información |

### 16.3. Estructura empresarial

| Entidad | Responsabilidad |
|---|---|
| `business_establishment` | Sucursales y establecimientos |
| `business_establishment_identifier` | Identificadores de establecimientos |
| `business_group` | Grupos empresariales |
| `business_group_membership` | Pertenencia a grupos |
| `business_structural_relationship` | Relaciones corporativas y legales |

Los establecimientos y el grupo de una empresa que usa VIRTEX no se vuelven a capturar: se publican desde lo que VIRTEX ya tiene registrado (`branches` y `organization_subsidiaries`), si el dueño de la identidad lo decide, y se mantienen sincronizados. Para empresas de fuera de VIRTEX, los declara su dueño con evidencias. Estas tablas guardan esa publicación y lo declarado, nunca una segunda copia editable de lo que ya existe.

> ✎ **Corrección C8 — sin tablas duplicadas.** Dos copias de lo mismo terminan siendo distintas (2.10). Ver [cambio 8](02-cambios-y-justificacion.md).

### 16.4. Directorio

| Entidad | Responsabilidad |
|---|---|
| `business_directory_listing` | Información publicable |
| `business_directory_visibility` | Políticas de visibilidad |
| `business_directory_publication` | Historial de publicaciones |

### 16.5. Vinculación local

| Entidad | Responsabilidad |
|---|---|
| `business_partner_mapping` | Relación entre identidad global y registro local |
| `business_partner_match_candidate` | Coincidencias propuestas |
| `business_partner_mapping_history` | Historial de mappings |

El mapping debe hacer referencia al registro local mediante un contrato estable, sin apropiarse de sus datos ni modificar su propiedad.

Debe conservar el contexto de tenant y organización conforme al modelo existente. En ese modelo, el contexto de propiedad es la entidad legal (`organization_id`); la organización y el tenant se deducen de ella.

> ✎ **Corrección C2 — el dueño es la entidad legal (aplicado también aquí).** Precisión de lo que significa «el modelo existente» (doc 02, reglas T1 y T4). Ver [cambio 2](02-cambios-y-justificacion.md).

### 16.6. Conexiones y relaciones

| Entidad | Responsabilidad |
|---|---|
| `business_connection` | Conexiones empresariales |
| `business_connection_participant` | Participantes |
| `business_connection_request` | Solicitudes |
| `business_connection_history` | Historial de estados |
| `business_relationship` | Relaciones comerciales |
| `business_relationship_scope` | Alcances comerciales |
| `business_relationship_history` | Historial de relaciones |

### 16.7. Consentimiento y autorización

| Entidad | Responsabilidad |
|---|---|
| `business_connection_consent` | Consentimientos |
| `business_consent_scope` | Alcances de consentimiento |

Cuando existan componentes equivalentes en el dominio central de autorización, deben reutilizarse en lugar de crear una implementación paralela.

Por eso las políticas, las decisiones y su historial (`business_authorization_policy`, `business_authorization_decision` y `business_authorization_history` en la versión original) viven en el módulo central de autorización (ADR-0007). Si ese módulo aún no versiona las políticas o no registra las decisiones como piden 10.8 y 10.10, se agrega allí, no aquí. Business Network aporta la conexión y el consentimiento como condiciones.

> ✎ **Corrección C8 — sin tablas duplicadas.** Lo exige esta misma sección y 2.10: dos copias de lo mismo terminan siendo distintas. Ver [cambio 8](02-cambios-y-justificacion.md).

### 16.8. Intercambio documental

| Entidad | Responsabilidad |
|---|---|
| `business_document_envelope` | Sobre de intercambio |
| `business_document_delivery` | Entrega y acuses |
| `business_document_version` | Versionado |
| `business_document_reference` | Referencias entre documentos |
| `business_document_integrity` | Hashes y evidencias de integridad |
| `business_document_status_history` | Historial de estados |

En la parte central se guardan el sobre, los estados, las huellas y la ruta. El contenido de cada versión vive en los tenants de quien envía y de quien recibe (11.7): `business_document_version` registra en la parte central el número, la huella y la referencia de cada versión, no su contenido.

> ✎ **Corrección C9 — el contenido vive en los tenants.** Si alguien entra a la parte central, no encuentra documentos. Ver [cambio 9](02-cambios-y-justificacion.md).

### 16.9. Integraciones

| Entidad | Responsabilidad |
|---|---|
| `business_external_endpoint` | Endpoints |
| `business_integration_profile` | Configuración de integraciones |
| `business_channel_configuration` | Canales |
| `business_endpoint_credential_reference` | Referencias a credenciales seguras |
| `business_exchange_attempt` | Intentos de intercambio |

Los secretos no deben almacenarse en texto plano en estas entidades.

Deben utilizarse los mecanismos de gestión de secretos existentes.

Las suscripciones a los webhooks de la red son suscripciones del servicio común de la API pública, filtradas a los eventos de la red, así que la tabla `business_webhook_subscription` de la versión original no se crea. Las demás entidades de esta sección sirven a los canales propios de la red (cXML, X12, EDIFACT, AS2, correo y adaptadores) y se mantienen; un destino de webhook se registra en el servicio común, no aquí.

> 🔗 **Implantación conjunta — sin un segundo servicio de webhooks.** La tabla tenía la fila `business_webhook_subscription` (Suscripciones). Lo exigen 2.10 y 16.10: no duplicar un mecanismo que ya satisface estos requisitos. Ver [la actualización del 21-12-2026](02-cambios-y-justificacion.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

### 16.10. Eventos y auditoría

| Entidad | Responsabilidad |
|---|---|
| `business_exchange_event` | Eventos de intercambio |
| `business_event_delivery` | Entrega de eventos |

La auditoría general puede reutilizar el dominio Audit existente.

No debe duplicarse si ya existe un mecanismo que satisfaga estos requisitos.

Por eso la publicación transaccional usa la bandeja común de eventos de la plataforma (outbox transaccional, ADR-0009, con RabbitMQ, ADR-0022), que falta terminar y se termina en las bases en paralelo de la sección 24; y la auditoría de operaciones usa el módulo de auditoría existente. Las tablas `business_event_outbox` y `business_network_audit` de la versión original no se crean.

> ✎ **Corrección C8 — sin tablas duplicadas.** Lo exigen esta misma sección y 2.10. Ver [cambio 8](02-cambios-y-justificacion.md).

### 16.11. Requisitos transversales de persistencia

Las entidades deben definir:

- Identificador primario.
- Propietario: en los datos privados, la entidad legal (`organization_id`).
- Contexto de organización, deducido de la entidad legal.
- Contexto de tenant cuando corresponda, deducido de la entidad legal.
- Estado.
- Fecha de creación.
- Fecha de actualización.
- Actor responsable.
- Vigencia.
- Historial.
- Reglas de retención.

No todas las entidades globales deben tener una semántica de propiedad tenant. La identidad global pertenece al dominio compartido de Business Network; los mappings y registros comerciales privados sí deben conservar su contexto de propiedad.

Ese contexto de propiedad es la entidad legal: los mappings y los registros comerciales privados llevan `organization_id`, y la RLS los filtra como al resto de las tablas de negocio.

> ✎ **Corrección C2 — el dueño es la entidad legal.** Decía «Propietario», «Contexto de organización» y «Contexto de tenant cuando corresponda», sin decir cuál manda. Ver [cambio 2](02-cambios-y-justificacion.md).

Los campos y restricciones definitivos se documentarán en los contratos físicos y migraciones correspondientes.


---

## 17. Arquitectura de seguridad y aislamiento

### 17.1. Separación lógica

Business Network debe ubicarse como capacidad compartida dentro del plano de control de VIRTEX, separado lógicamente de los datos transaccionales privados de los tenants.

La comunicación debe realizarse mediante APIs y contratos controlados.

En el plano de control viven las piezas compartidas de la red: las identidades globales, el directorio publicable, las conexiones y los sobres con sus estados, huellas y rutas. El contenido de los documentos (11.7) y los mappings y registros comerciales privados (16.11) viven en las celdas, con su entidad legal y bajo su RLS.

> ✎ **Corrección C9 — qué vive en cada lado.** Cada región guarda sus propios datos (ADR-0011). Ver [cambio 9](02-cambios-y-justificacion.md).

### 17.2. Reglas de aislamiento

- No eliminar `tenant_id`.
- No cambiar la RLS de `organization_id` a `tenant_id`: la RLS sigue comparando la entidad legal.
- No utilizar la identidad global para evitar controles de tenant ni de entidad legal: la identidad global nunca da acceso.
- No permitir consultas arbitrarias entre esquemas de clientes.
- No conceder acceso por coincidencia de identidad.
- No exponer relaciones privadas.
- No permitir que un tenant administre identidades ajenas sin autoridad.
- No confiar exclusivamente en permisos del frontend.
- No exponer credenciales internas.
- No compartir documentos sin autorización.

> ✎ **Corrección C1 — aislamiento.** Decía «No sustituir RLS por `organization_id`». En VIRTEX la RLS ya es por `organization_id` (regla T2 del doc 02) y así se queda; cambiarla a `tenant_id` abriría los datos entre las empresas de un mismo grupo. Ver [cambio 1](02-cambios-y-justificacion.md).

### 17.3. Seguridad de APIs

Todas las APIs deben validar:

- Autenticación.
- Entidad legal representada (`organization_id`).
- Tenant, deducido de la entidad legal.
- Permisos.
- Relación.
- Consentimiento.
- Propiedad del recurso.
- Finalidad.
- Estado.

Se debe proteger contra IDOR y acceso directo a objetos mediante identificadores conocidos.

> ✎ **Corrección C2 — el dueño es la entidad legal (aplicado también aquí).** Decía «Organización representada» y «Tenant». Ver [cambio 2](02-cambios-y-justificacion.md).

### 17.4. Seguridad documental

Los documentos deben contar con:

- Cifrado en tránsito.
- Cifrado en reposo.
- Control de acceso.
- URLs temporales.
- Validación de archivos.
- Restricciones de tamaño y formato.
- Análisis de malware cuando corresponda.
- Registro de descargas.
- Política de retención.

### 17.5. Protección criptográfica

Se deben utilizar mecanismos adecuados para:

- TLS.
- Firma de mensajes.
- Integridad documental.
- Gestión de certificados.
- Rotación de secretos.
- Gestión de claves.
- Cifrado de almacenamiento.

La arquitectura debe utilizar los servicios de seguridad existentes cuando sean suficientes.

### 17.6. Amenazas que deben contemplarse

- Suplantación empresarial.
- Secuestro de cuentas.
- Robo de credenciales.
- Enumeración de directorios.
- Escalamiento de privilegios.
- Acceso horizontal entre tenants.
- Manipulación documental.
- Repetición de mensajes.
- Falsificación de webhooks.
- Exposición de URLs.
- Compromiso de endpoints externos.
- Abuso de integraciones.
- Filtración mediante logs.
- Abuso de representantes autorizados.
- Fraude por cambio de datos bancarios (17.8).
- Extracción masiva de datos personales del registro oficial de contribuyentes (4.6).

> ➕ **Adiciones A4 y A1 — amenazas que faltaban.** La primera es la que trata 17.8; la segunda, la que el registro oficial de contribuyentes (4.6) impide con su búsqueda protegida. Ver [cambios y adiciones](02-cambios-y-justificacion.md).

### 17.7. Auditoría de seguridad

Las operaciones críticas deben ser auditables.

La evidencia debe protegerse contra alteraciones no autorizadas.

Los controles de acceso a auditoría deben ser independientes de los permisos comerciales ordinarios.

### 17.8. Cambio de datos bancarios

> ➕ **Adición A4 — fraude por cambio de cuenta bancaria.** Con avisos de pago y perfiles compartidos, cambiar la cuenta bancaria es el blanco típico del fraude entre empresas, y 17.6 no lo mencionaba. Ver [adición 4](02-cambios-y-justificacion.md).

Un cambio de cuenta bancaria en el perfil de una identidad:

- Exige volver a iniciar sesión.
- Avisa a todas las entidades legales conectadas.
- Tiene un plazo de espera antes de quedar vigente.
- Nunca cambia solo la cuenta del proveedor en el sistema de quien le paga: cada pagador la confirma en su propio registro local.
- Queda auditado (2.7 y 17.7).


---

## 18. Privacidad, retención y cumplimiento

### 18.1. Clasificación de información

La información debe clasificarse, como mínimo, en:

- Información empresarial publicable.
- Información empresarial restringida.
- Información comercial confidencial.
- Información transaccional.
- Información financiera.
- Información personal.
- Evidencia legal.
- Metadatos técnicos.

### 18.2. Minimización

Business Network solo debe almacenar los datos necesarios para sus responsabilidades.

No debe copiar información completa de los ERP de los participantes por conveniencia.

### 18.3. Finalidad

La información compartida debe utilizarse exclusivamente para las finalidades autorizadas.

No se debe reutilizar información comercial para otros propósitos sin base legal y autorización correspondiente.

### 18.4. Retención

Deben definirse políticas para:

- Identidades.
- Identificadores.
- Evidencias.
- Conexiones.
- Consentimientos.
- Documentos.
- Eventos.
- Auditoría.
- Credenciales.
- Datos de usuarios externos.

La revocación de una conexión no implica eliminar automáticamente documentos que deban conservarse por obligaciones legales.

### 18.5. Derechos y solicitudes

Se deben contemplar procesos para:

- Rectificación.
- Actualización.
- Supresión cuando legalmente proceda.
- Restricción de publicación.
- Revocación de consentimiento.
- Atención de disputas.
- Portabilidad cuando aplique.

La identidad global puede requerir conservar información mínima para prevenir duplicados, fraude o pérdida de trazabilidad, sujeto a la normativa aplicable.

### 18.6. Internacionalización jurídica

La arquitectura debe permitir configurar requisitos por jurisdicción:

- Protección de datos.
- Conservación documental.
- Firma electrónica.
- Identificación empresarial.
- Facturación electrónica.
- Transferencias internacionales.
- Residencia de datos.
- Obligaciones de auditoría.

No se debe asumir que una autorización comercial sustituye las obligaciones legales de cada país.

### 18.7. Opinión legal antes de producción

> ➕ **Adición A6 — opinión legal.** La propia propuesta (30.10) pide intervención humana cuando hay requisitos legales sin definir, y estos lo están solo a medias. Ver [adición 6](02-cambios-y-justificacion.md).

Antes de llevar a producción Business Network o el registro oficial de contribuyentes, un abogado local debe dar una opinión escrita sobre, como mínimo:

- La Ley 172-13 de protección de datos personales, artículos 27, 44 y 45: si el padrón de la DGII es una fuente de acceso público, y qué se puede añadir a los datos de una persona sin su consentimiento.
- El artículo 47 del Código Tributario (reserva de la información).
- Los términos de uso de la DGII para sus publicaciones y consultas.

El desarrollo con datos `QA-` no se detiene mientras tanto. Todo lo regulatorio de este documento queda «a verificar con contador o abogado local».


---

## 19. Verificación, confianza y calidad de identidad

### 19.1. Estados de verificación

Se establecen los siguientes estados:

- `unverified`
- `pending`
- `verified`
- `expired`
- `disputed`
- `rejected`

Estos estados deben estar asociados a evidencias y vigencias.

### 19.2. Niveles de verificación

La arquitectura debe permitir diferentes niveles:

1. Información declarada por un usuario.
2. Información validada mediante reglas de formato.
3. Identificador contrastado con una fuente.
4. Existencia legal contrastada con fuente autorizada.
5. Representación empresarial comprobada.
6. Verificación reforzada mediante evidencias adicionales.

No se debe presentar una validación sintáctica como verificación legal.

Evidencia de cada nivel en República Dominicana, dentro del adaptador de RD (26.5):

| Nivel | Evidencia en RD |
|---|---|
| 1. Declarada | Lo que escribe el usuario. No se contrasta. |
| 2. Formato | Dígito verificador del RNC (9 dígitos) o de la cédula (11 dígitos), sin rechazar las excepciones reales: la lista de identificadores del padrón que no cumplen el dígito se genera en cada carga, nunca a mano. |
| 3. Identificador contrastado | El identificador aparece en el padrón de la DGII. Se guardan la fecha y la huella de la versión del padrón usada. |
| 4. Existencia legal | Registro Mercantil u otra fuente autorizada. El padrón no la demuestra. |
| 5. Representación comprobada | La entidad emite desde VIRTEX e-CF que la DGII aceptó (la DGII solo acepta e-CF firmados con un certificado autorizado para ese RNC), o se revisan sus documentos de representación. A verificar con abogado local. |
| 6. Reforzada | Evidencias adicionales según el riesgo; sin evidencia propia de RD por ahora. |

> ➕ **Adición A2 — evidencia de RD por nivel.** Sin evidencia definida, cada nivel queda a criterio de quien revisa. La prueba con e-CF es fuerte porque la DGII solo acepta e-CF firmados por alguien autorizado para ese RNC. Ver [adición 2](02-cambios-y-justificacion.md).

### 19.3. Evidencias

Cada verificación debe conservar:

- Fuente.
- Fecha.
- Método.
- Resultado.
- Datos contrastados.
- Evidencia.
- Responsable.
- Vigencia.
- Nivel de confianza.
- Motivo de revisión.

### 19.4. Actualización

Las verificaciones deben poder caducar o requerir actualización.

La falta de actualización no debe destruir la identidad.

Debe cambiar el estado de confianza y limitar las operaciones que requieran verificación vigente.

### 19.5. Disputas

Se deben contemplar:

- Suplantación.
- Identidad duplicada.
- Identificador incorrecto.
- Empresa inexistente.
- Cambio legal no reconocido.
- Reclamación de representación.
- Conflicto de propiedad.
- Información comercial engañosa.

Cada disputa debe tener:

- Identificador.
- Reportante.
- Identidad afectada.
- Motivo.
- Evidencias.
- Estado.
- Responsable.
- Resolución.
- Fecha.
- Historial.

### 19.6. Reputación

La arquitectura podrá incorporar posteriormente señales de confianza basadas en hechos verificables.

No se deben publicar puntuaciones de reputación comercial sin reglas claras, procedencia, consentimiento cuando corresponda y mecanismos de impugnación.

Los historiales comerciales privados no deben convertirse automáticamente en indicadores públicos.


---

## 20. Observabilidad y operación

### 20.1. Observabilidad

Business Network debe permitir supervisar:

- Identidades creadas.
- Identidades verificadas.
- Duplicados detectados.
- Conexiones solicitadas.
- Conexiones aceptadas.
- Conexiones revocadas.
- Documentos enviados.
- Documentos entregados.
- Documentos rechazados.
- Errores.
- Reintentos.
- Latencia.
- Disponibilidad de endpoints.
- Colas pendientes.
- Eventos no procesados.

### 20.2. Métricas

Deben definirse indicadores operativos:

- Tiempo de verificación.
- Tasa de coincidencias correctas.
- Tasa de falsos positivos.
- Tasa de falsos negativos.
- Tiempo de conexión.
- Porcentaje de entrega exitosa.
- Tiempo de entrega.
- Porcentaje de documentos rechazados.
- Tasa de reintentos.
- Antigüedad de colas.
- Tiempo de resolución de disputas.

### 20.3. Alertas

Se deben generar alertas para:

- Fallos persistentes.
- Colas saturadas.
- Endpoints no disponibles.
- Fallos de autenticación repetidos.
- Accesos denegados anómalos.
- Intentos de enumeración.
- Cambios de permisos críticos.
- Certificados próximos a expirar.
- Integraciones comprometidas.
- Errores de integridad.
- Registro oficial de contribuyentes con más de 48 horas sin actualizarse, o con una carga en cuarentena.

> ➕ **Adición A8 — alertas del padrón.** El registro es una pieza nueva y la sección 20 exige vigilar cada pieza. Ver [adición 8](02-cambios-y-justificacion.md).

### 20.4. Continuidad

La arquitectura debe definir:

- Backups.
- Recuperación.
- Restauración.
- Continuidad de servicio.
- Recuperación de eventos.
- Reprocesamiento.
- Reconciliación.
- Manejo de indisponibilidad externa.

Los objetivos RPO y RTO deben definirse conforme a los estándares operativos de VIRTEX y la criticidad del intercambio.

### 20.5. Reconciliación

Se debe disponer de mecanismos para detectar inconsistencias entre:

- Estado del sobre.
- Estado del canal.
- Acuses.
- Eventos.
- Referencias documentales.
- Registros del emisor.
- Registros del receptor.

La reconciliación debe ser controlada, repetible y auditable.


---

## 21. Modelo de APIs y contratos funcionales

### 21.1. Principios

Las APIs deben exponer contratos de negocio estables y no estructuras internas de base de datos.

Los contratos deben estar versionados.

### 21.2. Áreas funcionales

Identity API

Responsable de:

- Crear referencias de identidad.
- Consultar identidades autorizadas.
- Registrar identificadores.
- Solicitar verificaciones.
- Consultar estados.
- Reportar correcciones.
- Gestionar reclamaciones.

Directory API

Responsable de:

- Buscar empresas.
- Consultar publicaciones.
- Gestionar visibilidad.
- Administrar información publicable.

Connection API

Responsable de:

- Solicitar conexiones.
- Aceptar.
- Rechazar.
- Suspender.
- Revocar.
- Consultar estados.

Relationship API

Responsable de:

- Crear relaciones.
- Actualizar relaciones.
- Definir vigencias.
- Administrar alcances.

Consent and Authorization API

Responsable de:

- Otorgar permisos.
- Consultar autorizaciones.
- Revocar consentimientos.
- Registrar políticas.
- Consultar evidencias.

Exchange API

Responsable de:

- Crear sobres.
- Enviar documentos.
- Consultar entregas.
- Procesar acuses.
- Consultar estados.
- Gestionar errores.

Integration API

Responsable de:

- Registrar endpoints.
- Administrar perfiles.
- Configurar canales.
- Gestionar webhooks.
- Administrar credenciales mediante referencias seguras.

> 🔗 **Implantación conjunta — la Integration API.** Los webhooks y el acceso de las aplicaciones se administran con las piezas comunes de la API pública: el servicio de webhooks y las aplicaciones e instalaciones (ADR-0034). Esta API administra los canales propios de la red y sus credenciales. Ver [la actualización del 21-12-2026](02-cambios-y-justificacion.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

### 21.3. Contratos

Cada contrato debe definir:

- Operación.
- Entrada.
- Salida.
- Autenticación.
- Autorización.
- Errores.
- Idempotencia.
- Versionado.
- Límites.
- Eventos asociados.
- Reglas de auditoría.

### 21.4. Compatibilidad

Los cambios incompatibles deben introducir nuevas versiones.

Los consumidores no deben romperse por modificaciones internas de implementación.


---

## 22. Monetización y administración comercial

### 22.1. Capacidad central

Business Network debe poder funcionar como una capacidad compartida de VIRTEX.

### 22.2. Capacidades comerciales potenciales

La arquitectura debe permitir ofrecer:

- Directorio empresarial.
- Conexiones empresariales.
- Verificación avanzada.
- Intercambio documental.
- Portal de proveedores.
- Integraciones API.
- EDI.
- Automatización de compras.
- Catálogos compartidos.
- Servicios de interoperabilidad.
- Analítica de intercambio.

### 22.3. Separación de decisiones

No se deben introducir restricciones comerciales sin aprobación.

No se deben bloquear conexiones o documentos por decisiones de monetización no aprobadas.

La arquitectura puede contemplar límites configurables, pero su activación y política comercial requieren decisiones expresas.

### 22.4. Administración

Debe existir capacidad administrativa para gestionar:

- Identidades.
- Verificaciones.
- Disputas.
- Duplicados.
- Conexiones.
- Integraciones.
- Canales.
- Incidentes.
- Auditorías.
- Configuración global.

El acceso administrativo debe estar limitado por roles y registrar todas las acciones.


---

## 23. Experiencia funcional de Business Network

La experiencia debe organizarse alrededor de las responsabilidades de la red.

### 23.1. Identidad empresarial

Permitir:

- Consultar identidad.
- Verificar identidad.
- Reclamar administración.
- Actualizar información autorizada.
- Administrar representantes.
- Reportar errores.
- Consultar historial.

### 23.2. Directorio

Permitir:

- Buscar empresas.
- Consultar información visible.
- Identificar empresas verificadas.
- Solicitar conexión.
- Reportar inconsistencias.

### 23.3. Conexiones

Permitir:

- Ver solicitudes.
- Aceptar.
- Rechazar.
- Consultar relaciones.
- Administrar permisos.
- Revocar.
- Consultar historial.

### 23.4. Intercambio

Permitir:

- Enviar documentos.
- Recibir documentos.
- Consultar estados.
- Consultar acuses.
- Gestionar rechazos.
- Reintentar operaciones autorizadas.
- Consultar trazabilidad.

### 23.5. Integraciones

Permitir:

- Configurar endpoints.
- Registrar canales.
- Administrar credenciales mediante mecanismos seguros.
- Consultar disponibilidad.
- Consultar resultados.
- Administrar webhooks.

La experiencia debe diferenciar claramente las funciones de administración global, administración empresarial y operación comercial.


---

## 24. Fases de implementación

La implementación debe ser progresiva, con dependencias explícitas y entregables verificables.

> ✎ **Fases.** Las fases de la versión original se mantienen y en el mismo orden. Se agrega la fase 1 (registro oficial de contribuyentes) antes de la identidad y, en paralelo, las bases que la propia propuesta pide reutilizar; por eso las fases originales 1 a 6 pasan a ser las 2 a 7. Cada fase se cierra con pruebas reales (secciones 25 y 31) y con evidencia en vivo. Ver [cómo quedan las fases](02-cambios-y-justificacion.md).

### Fase 0 — Descubrimiento y validación arquitectónica

Objetivo: validar la compatibilidad con la arquitectura existente.

Actividades:

- Inspeccionar dominios.
- Inspeccionar tablas.
- Inspeccionar APIs.
- Inspeccionar Identity.
- Inspeccionar Organizations.
- Inspeccionar Tenancy.
- Inspeccionar Documents.
- Inspeccionar Audit.
- Inspeccionar Integrations.
- Revisar RLS.
- Revisar ADR existentes.
- Revisar ADR-0025.
- Identificar componentes reutilizables.
- Identificar conflictos.
- Identificar dependencias.
- Validar límites de responsabilidad.
- Elaborar diagramas.
- Definir contratos iniciales.
- Corregir las reglas de aislamiento (3.4, 17.2 y regla 31).
- Analizar amenazas (17.6 y 17.8).
- Evaluar el impacto en la privacidad (18).
- Pedir la opinión legal (18.7).

Entregables:

- Informe de arquitectura existente.
- Mapa de dominios.
- Matriz de reutilización.
- Modelo conceptual.
- ADR.
- Registro de riesgos.
- Plan de migraciones.
- ADR-0032 (registro oficial de contribuyentes) y ADR-0033 (Business Network).
- Modelo de amenazas.
- Evaluación de impacto en la privacidad.
- Solicitud de opinión legal; la opinión se exige antes de producción, no antes de desarrollar con datos `QA-`.

No se deben crear tablas antes de completar esta validación.

### Fase 1 — Registro oficial de contribuyentes

> ➕ **Adición A1 — fase nueva.** Para reconocer empresas, 4.3 pide primero comparar el identificador con una fuente oficial, y hoy no existe. Ver [adición 1](02-cambios-y-justificacion.md).

Objetivo: tener el padrón de la DGII como dato de referencia confiable, para todo VIRTEX y no solo para la red.

Actividades:

- Carga del archivo corregido, versionada y con cuarentena (4.6).
- Aviso cuando la DGII publica una versión más nueva que la vigente, si su publicación se puede consultar de forma automática.
- Reemplazo del registro que hoy consulta `api.digital.gob.do`.
- Regla de validación invertida: lo que está en el padrón es válido aunque falle el dígito verificador.
- Lista de excepciones al dígito, generada en cada carga.
- Consulta protegida y límites de consulta.
- Alerta de antigüedad.
- Padrón sintético `QA-` para las pruebas.

Entregables:

- Registro versionado en cada celda.
- APIs de consulta por número exacto y de búsqueda de personas jurídicas.
- Pruebas de 25.11.

Criterio de finalización: VIRTEX contrasta un RNC o una cédula con la versión vigente del padrón, cita su fecha y no rechaza a ningún contribuyente que el padrón tenga.

### Bases en paralelo — Bandeja común de eventos, acceso externo y API pública

> ✎ **Fases — bases en paralelo.** La propuesta exige la bandeja de eventos (13.4) y reutilizar el inicio de sesión (15.4), sin duplicar (2.10). Ver [cómo quedan las fases](02-cambios-y-justificacion.md).

Objetivo: terminar las piezas de plataforma que Business Network reutiliza, mientras avanzan las fases 1 a 3.

Actividades:

- Terminar la bandeja común de eventos (outbox transaccional, ADR-0009, con RabbitMQ, ADR-0022).
- Inicio de sesión para usuarios de fuera de VIRTEX en el proveedor de identidad central (ADR-0006 y ADR-0021).
- API pública versionada y notificaciones (webhooks) firmadas (ADR-0017 y ADR-0034).

Criterio de finalización: las fases 4, 5 y 6 pueden usar estas piezas sin crear las suyas.

> 🔗 **Implantación conjunta — las mismas bases que la API pública.** Estas bases son también las de la API pública (ADR-0034). Se construyen una sola vez, en el orden y con los criterios de aceptación del plan de implantación conjunta, que además pide el pedido de venta antes de que la fase 4 reciba órdenes. Ver [la actualización del 21-12-2026](02-cambios-y-justificacion.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

### Fase 2 — Identidad empresarial global (antes fase 1)

Objetivo: construir la capacidad de identidad.

Actividades:

- Modelo Global Business Identity.
- Identificadores internacionales.
- Normalización.
- Verificación.
- Evidencias.
- Historial.
- Gobernanza.
- Reclamaciones.
- Detección de duplicados.
- Resolución de duplicados.
- Establecimientos.
- Relaciones estructurales.
- Vinculación local.
- Auditoría.
- Evidencia de RD por nivel de verificación (19.2).
- Reglas de dueño de identidad (5.2).

Depende de: fase 1.

Entregables:

- Directorio interno de identidades.
- APIs de identidad.
- Mecanismos de verificación.
- Mappings locales.
- Gestión de duplicados.
- Pruebas de aislamiento.

Criterio de finalización: las organizaciones pueden reconocer una identidad empresarial sin fusionar sus registros locales ni exponer datos privados.

### Fase 3 — Directorio y conexiones (antes fase 2)

Objetivo: permitir el descubrimiento y las relaciones empresariales.

Actividades:

- Publicación.
- Visibilidad.
- Búsqueda.
- Protección contra enumeración.
- Solicitudes de conexión.
- Aceptación.
- Rechazo.
- Suspensión.
- Revocación.
- Relaciones comerciales.
- Consentimientos.
- Administración de representantes.
- Autorizaciones.
- Visibilidad por defecto (7.2).

Depende de: fase 2.

Entregables:

- Directorio empresarial.
- APIs de conexión.
- Modelo de relaciones.
- Autorización de conexiones y consentimientos dentro del módulo central (ADR-0007), sin motor aparte.
- Auditoría de consentimientos.
- Pruebas de privacidad.

> ✎ **Corrección C7 — sin motor de autorización aparte.** El tercer entregable decía «Motor de autorización». Ver [cambio 7](02-cambios-y-justificacion.md).

Criterio de finalización: las empresas pueden establecer conexiones sin adquirir acceso automático a información privada.

### Fase 4 — Intercambio documental nativo (antes fase 3)

Objetivo: habilitar intercambios comerciales entre empresas VIRTEX.

Actividades:

- Sobre documental.
- Validación.
- Autorización.
- Versionado.
- Integridad.
- Enrutamiento.
- Idempotencia.
- Entrega.
- Acuses.
- Reintentos.
- Estados.
- Eventos.
- Trazabilidad.
- Recepción como borrador (11.4).

Depende de: fase 3, la bandeja común de eventos y, para recibir órdenes, el pedido de venta (11.4).

Primeros documentos:

- Órdenes de compra.
- Confirmaciones.
- Modificaciones.
- Avisos de despacho.
- Confirmaciones de recepción.
- Facturas: en RD, vínculo con el e-CF de la DGII (11.2), nunca una segunda copia fiscal.

> ✎ **Corrección C5 — la factura en RD va por la DGII.** Este punto decía solo «Facturas». Ver [cambio 5](02-cambios-y-justificacion.md).

Entregables:

- Exchange Gateway.
- Exchange API.
- Contratos documentales.
- Modelo de eventos.
- Pruebas E2E.
- Evidencias de entrega.

Criterio de finalización: dos organizaciones pueden intercambiar documentos de forma segura, verificable e independiente.

### Fase 5 — Portal externo (antes fase 4)

Objetivo: permitir que contrapartes sin VIRTEX participen en intercambios.

Actividades:

- Invitaciones.
- Usuarios externos.
- Autenticación.
- Roles.
- Acceso limitado.
- Recepción documental.
- Confirmaciones.
- Cotizaciones.
- Facturas.
- Despachos.
- Auditoría.

Depende de: fase 4 y el inicio de sesión para usuarios de fuera.

Entregables:

- Portal.
- Modelo de usuarios invitados.
- Integración con Identity.
- Controles de seguridad.
- Pruebas de aislamiento.

Criterio de finalización: una empresa externa puede operar documentos autorizados sin contratar un ERP completo de VIRTEX.

### Fase 6 — Integraciones externas (antes fase 5)

Objetivo: interoperar con otros sistemas empresariales.

Actividades:

- APIs.
- Webhooks.
- Adaptadores.
- cXML.
- X12.
- EDIFACT.
- AS2.
- Integraciones ERP.
- Gestión de certificados.
- Monitoreo.
- Reconciliación.

La implementación debe priorizar los canales de mayor demanda y no intentar desarrollar todos simultáneamente.

Cada estándar se implementa con un socio real, su guía y su certificación, o mediante un proveedor certificado (14.6).

Depende de: fase 4 y la API pública.

> ✎ **Corrección C10 — cada estándar con un socio real.** Precisión de la frase anterior. Ver [cambio 10](02-cambios-y-justificacion.md).

Entregables:

- Contratos de integración.
- Adaptadores.
- Gestión de endpoints.
- Gestión de credenciales.
- Pruebas de interoperabilidad.

Criterio de finalización: una contraparte externa puede intercambiar documentos sin depender de la interfaz interna de VIRTEX.

### Fase 7 — Ecosistema empresarial (antes fase 6)

Objetivo: ampliar las capacidades de la red.

Actividades:

- Catálogos.
- Listas de precios autorizadas.
- Automatización de compras.
- Flujos comerciales avanzados.
- Verificación avanzada.
- Servicios de interoperabilidad.
- Analítica autorizada.
- Integraciones adicionales.
- Capacidades comerciales avanzadas.

Depende de: el intercambio ya probado (fases 4 a 6).

Criterio de finalización: Business Network soporta un ecosistema de intercambio empresarial extensible y gobernado.

Cada fase se cierra con pruebas reales, según las secciones 25 y 31, y con evidencia en vivo (capturas de las pruebas).


---

## 25. Pruebas y criterios de aceptación

Ninguna fase debe considerarse terminada sin evidencias verificables.

### 25.1. Identidad

- Crear identidad.
- Registrar identificadores.
- Normalizar identificadores.
- Validar identificadores.
- Verificar fuentes.
- Gestionar evidencias.
- Detectar duplicados.
- Resolver duplicados.
- Revertir una resolución cuando proceda.
- Gestionar cambios legales.
- Gestionar sucursales.
- Gestionar grupos empresariales.
- Gestionar disputas.

### 25.2. Multi-tenancy

- Tenant A no puede acceder a mappings privados de Tenant B.
- Tenant A no puede consultar documentos privados de Tenant B.
- Tenant A no puede administrar conexiones ajenas.
- Tenant A no puede consultar saldos de Tenant B.
- Tenant A no puede consultar relaciones privadas de Tenant B.
- La identidad global no permite saltarse RLS.
- Las APIs rechazan contextos de tenant inconsistentes.
- La empresa A no ve los mappings, las conexiones privadas ni los documentos de la empresa B del mismo grupo (mismo tenant).
- Todas las pruebas de aislamiento se ejecutan con el rol de aplicación `virtex_app`, que no salta la RLS (regla T7 del doc 02).

> ✎ **Corrección C1 — pruebas de aislamiento.** Las pruebas entre tenants no detectan una fuga entre empresas del mismo grupo, que comparten tenant. Ver [cambio 1](02-cambios-y-justificacion.md).

### 25.3. Privacidad

- Identidades privadas no aparecen en búsquedas no autorizadas.
- No se puede enumerar el directorio.
- No se revela la condición de cliente VIRTEX.
- No se revelan conexiones privadas.
- No se revelan endpoints.
- No se revelan contactos restringidos.
- Las respuestas no permiten inferir datos protegidos.

### 25.4. Conexiones

- Solicitar conexión.
- Aceptar conexión.
- Rechazar conexión.
- Suspender conexión.
- Revocar conexión.
- Intentar operar con conexión revocada.
- Reactivar mediante flujo autorizado.
- Mantener historial.
- Gestionar varias relaciones entre dos empresas.

### 25.5. Autorización

- Acceso permitido.
- Acceso denegado.
- Consentimiento expirado.
- Consentimiento revocado.
- Permisos insuficientes.
- Usuario externo sin facultades.
- Usuario de otra organización.
- Cambio de rol.
- Cambio de política.
- Acceso a documentos históricos.
- Revocación de tokens.
- Acceso mediante URL expirada.

### 25.6. Intercambio documental

- Documento válido.
- Documento inválido.
- Destinatario incorrecto.
- Conexión inexistente.
- Conexión revocada.
- Autorización insuficiente.
- Entrega exitosa.
- Entrega fallida.
- Acuse.
- Rechazo.
- Aceptación parcial.
- Reintento.
- Duplicación.
- Modificación.
- Cancelación.
- Error de integridad.

### 25.7. Eventos

- Publicación.
- Entrega duplicada.
- Consumidor detenido.
- Reprocesamiento.
- Dead-letter queue.
- Error de esquema.
- Cambio de versión.
- Ordenamiento.
- Correlación.
- Reconciliación.

### 25.8. Integraciones

- API válida.
- API no autorizada.
- Webhook válido.
- Webhook falsificado.
- Endpoint no disponible.
- Certificado expirado.
- Error de transformación.
- Error de transporte.
- Acuse inválido.
- Reintento.
- Reconciliación.

### 25.9. Seguridad

- IDOR.
- Escalamiento horizontal.
- Escalamiento vertical.
- Suplantación.
- Repetición de mensajes.
- Robo de tokens.
- Manipulación de documentos.
- Enumeración.
- Fuerza bruta.
- Inyección.
- Exposición de secretos.
- Acceso a logs.
- Abuso de endpoints.

### 25.10. Rendimiento y resiliencia

Se deben realizar pruebas de:

- Concurrencia.
- Carga.
- Volumen documental.
- Búsquedas.
- Colas.
- Reintentos.
- Recuperación.
- Indisponibilidad externa.
- Restauración.
- Reconciliación.

Los objetivos cuantitativos deben definirse mediante requisitos operativos y pruebas de carga, no inventarse antes de conocer la infraestructura disponible.

### 25.11. Registro oficial de contribuyentes

> ➕ **Adición A8 — pruebas del padrón.** Las secciones 20 y 25 exigen pruebas y monitoreo de cada pieza, y el registro es una pieza nueva. Ver [adición 8](02-cambios-y-justificacion.md).

Con un padrón sintético (nombres con prefijo `QA-`; nunca el archivo real), se debe probar:

- Archivo cortado o vacío: queda en cuarentena y la versión vigente no cambia.
- Columnas cambiadas, renombradas o de más: cuarentena.
- Archivo con una codificación distinta de la declarada, o con una fila que no se puede leer: cuarentena, indicando la fila y la columna.
- Valores tal como vienen en el archivo: ninguna carga reescribe nombres, fechas ni estados, y un campo vacío queda vacío.
- Variación de filas por encima del umbral: cuarentena hasta revisión.
- Identificadores del padrón que no cumplen el dígito verificador: se aceptan y entran en la lista de excepciones.
- Cambio de versión de una sola vez: ninguna consulta ve una mezcla de dos versiones.
- Alerta cuando la versión vigente supera las 48 horas.
- Límites de consulta y bloqueo de extracción masiva, con el rol `virtex_app`.


---

## 26. Requisitos no funcionales

### 26.1. Escalabilidad

La arquitectura debe soportar el crecimiento de:

- Identidades.
- Identificadores.
- Organizaciones.
- Conexiones.
- Relaciones.
- Documentos.
- Eventos.
- Integraciones.
- Usuarios externos.

### 26.2. Disponibilidad

La disponibilidad de Business Network debe definirse conforme a la criticidad de cada capacidad.

El directorio, las conexiones, el intercambio documental y los adaptadores externos pueden tener objetivos operativos diferentes.

### 26.3. Rendimiento

Se deben medir:

- Latencia de búsquedas.
- Latencia de autorización.
- Tiempo de creación de conexiones.
- Tiempo de validación.
- Tiempo de enrutamiento.
- Tiempo de entrega.
- Tiempo de procesamiento de eventos.

### 26.4. Mantenibilidad

Se deben utilizar:

- Contratos estables.
- Módulos independientes.
- Adaptadores.
- Versionado.
- Migraciones controladas.
- Pruebas automatizadas.
- Documentación.
- Observabilidad.

### 26.5. Internacionalización

El sistema debe soportar:

- Múltiples países.
- Múltiples jurisdicciones.
- Monedas.
- Idiomas.
- Formatos de dirección.
- Identificadores fiscales.
- Tipos legales.
- Zonas horarias.
- Fechas de vigencia.
- Normativas locales.

No se debe introducir lógica exclusiva de República Dominicana en el núcleo global.

Lo propio de República Dominicana —la evidencia por nivel de 19.2, el padrón de la DGII (4.6) y el canal e-CF (11.2 y 14.2)— vive en el adaptador de RD (`apps/backend/api/src/app/markets/do`), detrás de contratos comunes que cada país implementa a su manera.

> ➕ **Precisión: dónde vive lo de RD.** Se deriva del cambio 5 y de las adiciones 1 y 2. Ver [cambios y adiciones](02-cambios-y-justificacion.md).


---

## 27. Riesgos arquitectónicos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Duplicación de identidades | Identificación, normalización y resolución gobernada |
| Suplantación empresarial | Verificación y autoridad de representación |
| Fuga entre tenants | RLS, autorización backend y pruebas de aislamiento |
| Descubrimiento de relaciones privadas | Directorio protegido y respuestas no reveladoras |
| Acceso excesivo por conexión | Permisos granulares y denegación por defecto |
| Duplicación documental | Idempotencia y referencias únicas |
| Pérdida de eventos | Outbox, reintentos y reconciliación |
| Integraciones inseguras | Autenticación, firma y validación de endpoints |
| Cambios legales | Historial y relaciones temporales |
| Dependencia de un ERP | Modelo canónico y adaptadores |
| Complejidad internacional | Adaptadores jurisdiccionales |
| Autoridad empresarial incorrecta | Gobernanza y reclamación de identidad |
| Revocación incompleta | Invalidación de tokens, sesiones y permisos |
| Pérdida de evidencia | Retención y auditoría protegida |
| Aislamiento por tenant en lugar de entidad legal | RLS por `organization_id` y pruebas entre empresas del mismo grupo con `virtex_app` (3.4, 17.2 y 25.2) |
| Exposición de datos personales del padrón | Consulta por número exacto, búsqueda por nombre solo de personas jurídicas, límites de consulta, sin exportación masiva y opinión legal (4.6 y 18.7) |
| Padrón desactualizado o con formato cambiado | Validación de cada carga, cuarentena, versión vigente intacta y alerta a las 48 horas (4.6, 20.3 y 25.11) |
| Contribuyentes reales rechazados por el dígito verificador | Lo que está en el padrón es válido; lista de excepciones generada en cada carga (19.2) |
| Fraude por cambio de datos bancarios | Reautenticación, aviso a las conexiones, plazo de espera y confirmación de cada pagador (17.8) |
| Dos versiones de la misma factura en RD | La factura viaja solo por el e-CF de la DGII (11.2) |

> ➕ **Riesgos nuevos.** Las seis últimas filas cubren los riesgos que atienden o traen los cambios 1 y 5 y las adiciones 1, 2 y 4. Ver [cambios y adiciones](02-cambios-y-justificacion.md).


---

## 28. Reglas de arquitectura y decisiones que deben mantenerse

29. Global Business Identity representa una entidad legal, no una cuenta SaaS.

30. Organization representa el cliente organizativo de VIRTEX.

31. Tenant conserva la frontera de residencia y ejecución, y confina las operaciones de grupo; la frontera de aislamiento de los datos es la entidad legal (3.4).

> ✎ **Corrección C1 — aislamiento.** Decía «Tenant conserva la frontera técnica de aislamiento.» Ver [cambio 1](02-cambios-y-justificacion.md).

32. Business Establishment representa una unidad operativa o sucursal.

33. Business Group representa una agrupación empresarial.

34. Local Business Partner pertenece al dominio empresarial local.

35. Business Connection representa una relación de conexión autorizada.

36. Business Relationship representa la naturaleza comercial del vínculo.

37. Consent representa la autorización de intercambio.

38. Exchange representa el transporte y seguimiento de documentos.

39. El directorio no debe revelar empresas privadas.

40. La conexión no concede acceso general.

41. La identidad global no sustituye registros locales.

42. La identidad global no concede acceso entre tenants.

43. Los documentos no deben sobrescribirse.

44. Los eventos deben ser idempotentes en su procesamiento.

45. Los cambios legales deben conservar historial.

46. Las fusiones deben ser gobernadas y reversibles cuando corresponda.

47. Los documentos históricos deben conservar trazabilidad.

48. Las integraciones deben utilizar contratos estables.

49. Los secretos deben administrarse mediante mecanismos seguros.

50. Las decisiones de autorización deben evaluarse en backend.

51. Las funcionalidades comerciales no deben introducirse sin aprobación.

52. No se deben duplicar dominios existentes.

53. No se deben modificar decisiones arquitectónicas aprobadas sin el procedimiento correspondiente.

54. La RLS sigue por `organization_id`, no se cambia a `tenant_id`, y la identidad global nunca da acceso.

55. El registro oficial de contribuyentes es una fuente de referencia: nunca crea identidades ni puebla el directorio.

56. En República Dominicana la factura viaja siempre por el e-CF de la DGII.

57. Lo recibido por la red entra como borrador en el sistema de quien recibe.

58. La red no mueve ni guarda dinero.

59. El contenido de los documentos vive en los tenants de quien envía y de quien recibe.

> ✎ **Reglas nuevas.** La 54 es la regla del cambio 1; las 55 a 59 dejan como regla los cambios 3, 5, 6 y 9 y la adición 5. Ver [cambios y adiciones](02-cambios-y-justificacion.md).


---

## 29. Documentación técnica obligatoria

Antes y durante la implementación deben prepararse:

### 29.1. Arquitectura

- Diagrama de contexto.
- Diagrama de contenedores.
- Diagrama de componentes.
- Diagrama de secuencia.
- Diagrama de despliegue.
- Diagrama de flujos documentales.
- Diagrama de identidad y relaciones.

### 29.2. Modelo de datos

- Modelo conceptual.
- Modelo lógico.
- Modelo físico.
- Diccionario de datos.
- Relaciones.
- Restricciones.
- Índices.
- Políticas de retención.
- Políticas de acceso.

### 29.3. Seguridad

- Modelo de amenazas.
- Matriz de autorización.
- Matriz de roles.
- Matriz de permisos.
- Modelo de confianza.
- Política de secretos.
- Política criptográfica.
- Política de auditoría.

### 29.4. Integración

- Contratos API.
- Esquemas de eventos.
- Esquemas documentales.
- Adaptadores.
- Reglas de transformación.
- Política de reintentos.
- Contratos de webhooks.

### 29.5. ADR

Se deben elaborar ADR para las decisiones arquitectónicas relevantes, incluyendo:

- Identidad global.
- Gobernanza de identidades.
- Jerarquía empresarial.
- Modelo de conexiones.
- Autorización.
- Directorio y privacidad.
- Exchange Gateway.
- Modelo de eventos.
- Consistencia distribuida.
- Integraciones.
- Almacenamiento documental.
- Retención.
- Verificación internacional.
- Registro oficial de contribuyentes por país (ADR-0032, en propuesta).
- Business Network como capacidad, con esta propuesta corregida (ADR-0033, en propuesta).

> ➕ **Adición A1 — ADR del registro.** El registro oficial de contribuyentes es una decisión de arquitectura propia, útil fuera de la red. Ver [adición 1](02-cambios-y-justificacion.md).

Los ADR deben documentar contexto, alternativas, decisión, consecuencias y estado.

No deben modificar ni contradecir ADR-0025 ni otras decisiones aprobadas.


---

## 30. Instrucciones de ejecución

La ejecución debe realizarse con autonomía dentro de las decisiones arquitectónicas aprobadas.

### 30.1. Inspección inicial

Antes de modificar código:

- Inspeccionar la estructura del repositorio.
- Inspeccionar dominios.
- Inspeccionar modelos.
- Inspeccionar tablas.
- Inspeccionar APIs.
- Inspeccionar migraciones.
- Inspeccionar RLS.
- Inspeccionar servicios de identidad.
- Inspeccionar auditoría.
- Inspeccionar documentos.
- Inspeccionar integraciones.
- Revisar ADR.
- Revisar ADR-0025.

### 30.2. Reutilización

Identificar capacidades existentes que deban reutilizarse.

No crear implementaciones duplicadas de servicios existentes.

### 30.3. Diseño

Preparar:

- ADR.
- Diagramas.
- Contratos.
- Modelo de datos.
- Matriz de permisos.
- Flujos.
- Riesgos.
- Plan de pruebas.

### 30.4. Implementación

Implementar incrementalmente.

Cada fase debe incluir:

- Código.
- Migraciones.
- Validaciones.
- Pruebas.
- Documentación.
- Evidencias.
- Revisión de seguridad.

### 30.5. Migraciones

Las migraciones deben ser:

- Seguras.
- Reversibles cuando sea técnicamente posible.
- Compatibles con los datos existentes.
- Probadas.
- Auditables.
- Ejecutables de manera controlada.

No realizar cambios destructivos sin aprobación.

### 30.6. Pruebas

Ejecutar pruebas reales.

No sustituir pruebas por afirmaciones de que el código parece correcto.

Registrar resultados y errores.

### 30.7. Git

Crear commits y PR cuando corresponda.

Los cambios deben estar organizados por responsabilidad y fase.

### 30.8. Estado de capacidades

Mantener inicialmente Business Network en estado `planned`.

No marcar capacidades como `implemented`, `ready` o `completed` sin cumplir los criterios establecidos.

No declarar disponibilidad comercial antes de completar los controles y pruebas correspondientes.

### 30.9. Hallazgos

Corregir los hallazgos relacionados dentro del alcance aprobado.

Documentar cualquier dependencia externa.

### 30.10. Intervención humana

Solicitar intervención únicamente cuando sea necesario resolver:

- Decisiones comerciales no aprobadas.
- Gastos.
- Contrataciones externas.
- Accesos a servicios externos.
- Cambios irreversibles.
- Riesgos de seguridad que requieran aceptación expresa.
- Conflictos con decisiones arquitectónicas aprobadas.
- Requisitos legales que no estén definidos.

No detener la ejecución por decisiones técnicas que estén suficientemente determinadas por esta propuesta y los ADR existentes.


---

## 31. Criterios globales para considerar Business Network terminado

Business Network no debe considerarse completo únicamente porque sus tablas, APIs o pantallas existan.

La capacidad deberá demostrar:

1. Que las identidades empresariales pueden reconocerse globalmente.
2. Que los registros comerciales locales permanecen independientes.
3. Que las identidades pueden verificarse con evidencias.
4. Que los duplicados pueden resolverse sin perder historial.
5. Que las entidades legales y establecimientos están correctamente diferenciados.
6. Que la autoridad sobre identidades está gobernada.
7. Que las empresas pueden descubrirse bajo políticas de privacidad.
8. Que las conexiones son verificables.
9. Que las relaciones comerciales tienen alcances independientes.
10. Que los consentimientos pueden otorgarse y revocarse.
11. Que las autorizaciones se verifican en backend.
12. Que el aislamiento multi-tenant se conserva.
13. Que los documentos pueden intercambiarse de forma segura.
14. Que los estados técnicos y comerciales están diferenciados.
15. Que los documentos conservan integridad y trazabilidad.
16. Que los eventos se procesan de manera resiliente.
17. Que los intercambios son idempotentes.
18. Que los errores pueden recuperarse.
19. Que existen mecanismos de reconciliación.
20. Que el portal externo funciona con acceso limitado.
21. Que las integraciones externas utilizan contratos definidos.
22. Que las operaciones quedan auditadas.
23. Que la privacidad y retención están gobernadas.
24. Que existe observabilidad operativa.
25. Que las pruebas de seguridad y aislamiento han sido superadas.
26. Que existe documentación técnica suficiente.
27. Que las decisiones están registradas en ADR.
28. Que no se han duplicado responsabilidades existentes.
29. Que no se han infringido decisiones arquitectónicas aprobadas.
30. Que existe evidencia verificable de funcionamiento.
31. Que el registro oficial de contribuyentes se carga, se versiona y se vigila, y nunca se usa como directorio de la red.

> ➕ **Criterio nuevo.** Deja como criterio de terminado las adiciones 1 y 8. Ver [cambios y adiciones](02-cambios-y-justificacion.md).

La disponibilidad comercial debe ser una decisión posterior, basada en resultados técnicos, operativos, jurídicos y comerciales.


---

## 32. Resultado esperado

VIRTEX Business Network permitirá que Molinos S.A., Supermercado A, Distribuidora B y otras empresas puedan reconocerse mediante identidades empresariales globales, establecer relaciones comerciales autorizadas e intercambiar documentos e información específica de esas relaciones.

Cada organización conservará:

- Sus registros locales.
- Sus clientes.
- Sus proveedores.
- Sus precios.
- Sus condiciones comerciales.
- Sus contratos.
- Sus saldos.
- Sus documentos internos.
- Sus operaciones.
- Su contabilidad.
- Su información privada.

La identidad empresarial global será compartida únicamente dentro de los límites de visibilidad y autorización establecidos.

Las conexiones no otorgarán acceso indiscriminado.

Los documentos se intercambiarán mediante mecanismos verificables, auditables y seguros.

Las empresas externas podrán participar mediante integraciones o portales limitados, sin necesidad de contratar VIRTEX.

La arquitectura será internacionalizable, extensible y compatible con diferentes sistemas empresariales.

El resultado no será una base de datos compartida entre clientes, sino una infraestructura de confianza e interoperabilidad empresarial.


---

## 33. Recomendación arquitectónica final

La decisión estratégica fundamental es construir VIRTEX Business Network como una infraestructura de cinco pilares interdependientes:

### 33.1. Business Identity

Resuelve quién es cada empresa.

Incluye identidad global, identificadores, verificación, gobernanza, establecimientos, grupos empresariales e historial.

### 33.2. Business Discovery

Resuelve cómo encontrar y reconocer empresas.

Incluye directorio, búsqueda, visibilidad, normalización y protección contra descubrimiento no autorizado.

### 33.3. Business Relationships

Resuelve quién está autorizado a relacionarse con quién.

Incluye conexiones, relaciones comerciales, consentimiento, representación y autorización.

### 33.4. Business Exchange

Resuelve cómo ejecutar intercambios comerciales.

Incluye documentos, sobres, versiones, entrega, acuses, eventos, trazabilidad e idempotencia.

### 33.5. Business Interoperability

Resuelve cómo conectar a VIRTEX con el ecosistema empresarial.

Incluye APIs, webhooks, EDI, cXML, AS2, adaptadores, ERP externos y portales.

Los cinco pilares deben tener responsabilidades independientes, contratos claros y mecanismos de integración.

No deben convertirse en cinco implementaciones aisladas sin una gobernanza común.


---

## 34. Principio definitivo de VIRTEX Business Network

La propuesta debe guiarse permanentemente por el siguiente principio:

VIRTEX Business Network permite que las empresas sean reconocibles globalmente, relacionables comercialmente e interoperables operacionalmente, sin dejar de ser independientes en sus datos, procesos, finanzas, responsabilidades y decisiones empresariales.

La identidad responde quién es la empresa.

El directorio responde cómo puede descubrirse.

La conexión responde quién puede relacionarse con ella.

La autorización responde qué puede hacerse.

El intercambio responde qué información puede circular y bajo qué condiciones.

La interoperabilidad responde cómo participan sistemas diferentes.

La gobernanza responde quién puede administrar y verificar cada elemento.

La auditoría responde qué ocurrió y cómo puede demostrarse.

Ninguno de estos elementos debe confundirse con los demás.

La red debe permitir colaboración sin apropiación de datos, interoperabilidad sin dependencia tecnológica y confianza sin exposición innecesaria de información.

Instrucción final: ejecutar VIRTEX Business Network como una capacidad compartida, independiente en responsabilidades y plenamente integrada con la arquitectura existente de VIRTEX. Respetar los ADR aprobados, inspeccionar antes de implementar, reutilizar lo existente, documentar las decisiones nuevas, desarrollar incrementalmente, validar cada fase con pruebas reales y no declarar completa ninguna capacidad sin evidencia.

Estado inicial de la capacidad: `planned`.
