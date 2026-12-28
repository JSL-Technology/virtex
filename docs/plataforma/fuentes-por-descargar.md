# Fuentes por descargar a mano

**Fecha:** 2026-12-20; la sección 7 es del 2026-12-21, la 8, del 21 y el 22, y la 9, del 28. Documentos que respaldan
[VIRTEX Business Network](business-network/README.md), el [padrón RNC de la DGII](padron-rnc/README.md),
[VIRTEX API Platform](api-platform/README.md), la [plataforma documental](plataforma-documental/README.md) y la
[auditoría de responsabilidades por módulo](../auditorias/2026-12-21-auditoria-responsabilidades-modulos/README.md),
y que no se pudieron descargar desde la sesión de desarrollo.

## Por qué no se descargaron

- **La sesión solo abre los dominios de su lista de red permitida.** El 20/12/2026 se probó cada dominio de
  las secciones 1 a 6 con una petición `HEAD`. El proxy de la sesión rechazó los 23 con HTTP 403 («this
  session's network settings don't allow this host»). Los de la sección 7 tampoco están en esa lista, y no se
  probaron uno por uno: la sesión no hace peticiones a dominios que su lista no permite. El detalle está en
  [Comprobación de red](#comprobación-de-red-20122026).
- **Lo que sí se pudo descargar ya está guardado.** Para el padrón y Business Network, los archivos de
  librerías en GitHub, packagist y PyPI, en [evidencias/terceros/](padron-rnc/evidencias/terceros/README.md).
  Para la API, las especificaciones que se publican en GitHub (OpenAPI, Standard Webhooks, CloudEvents, el
  OWASP API Security Top 10 y la autorización de MCP) y la documentación de oasdiff, en
  [api-platform/evidencias/](api-platform/evidencias/README.md). Todos van con su licencia y su huella.
- **Lo que dicen estas fuentes se tomó del buscador.** Los resúmenes y enlaces de cada búsqueda están en los
  registros de búsquedas: el [del padrón y Business Network](busquedas-web-2026-12-20.md), el
  [de la API](busquedas-web-api-platform-2026-12-20.md) y el
  [de la auditoría](../auditorias/2026-12-21-auditoria-responsabilidades-modulos/evidencias/busquedas-web.md). Descargarlas permite comprobar esas afirmaciones
  contra el documento. Con las especificaciones de la API ya pasó: sus copias corrigieron tres datos del
  análisis
  ([02, actualización del 21-12-2026](api-platform/02-cambios-y-justificacion.md#actualización-del-21-12-2026--lo-que-corrigieron-las-copias-de-las-especificaciones)).

## Cómo guardarlos

1. **Los PDF**, tal como se descargan.
2. **Las páginas web y los hilos del foro**, en PDF (Imprimir → Guardar como PDF). Si el navegador lo
   permite, guarda también el HTML (Guardar como → Página web, solo HTML).
3. **El nombre**, el de la columna «Guardar como». En las páginas web y los hilos, cambia `AAAA-MM-DD` por
   la fecha en que los guardaste, porque una página cambia con el tiempo.
4. **La carpeta**, la que indica cada sección. Las que no existen se crean.
5. **Cuando los subas**, yo:
   - registro los de la DGII en
     [INDICE-CONTROL-DOCUMENTAL.csv](../fiscal/do-republica-dominicana/INDICE-CONTROL-DOCUMENTAL.csv), con el
     estado «Aportado por el usuario el DD/MM/2026», y todos en el `SHA256SUMS.txt` de su carpeta;
   - compruebo que cada documento dice lo que afirman los documentos de VIRTEX, y corrijo lo que no
     coincida;
   - cierro los puntos de la sección 10 del [padrón](padron-rnc/README.md) que el documento resuelva;
   - en los de la API, anoto en [sus evidencias](api-platform/evidencias/README.md) qué confirma cada uno, como
     ya se hizo con las especificaciones descargadas.

**Prioridad.** *Alta*: confirma o cambia una decisión. *Media*: confirma un dato que ya se cita. *Baja*:
respalda la descripción de un servicio o de la competencia.

---

## 1. DGII

Carpeta: `docs/fiscal/do-republica-dominicana/14-rnc/`. Es nueva y sigue la numeración de la carpeta de la
DGII. Los hilos del foro van en `14-rnc/foro-ayuda/` y las páginas web, en `14-rnc/paginas/`.

### 1.1 Foro de ayuda de la DGII

Según el resumen del buscador, una respuesta de la DGII en este foro dice «no contamos con una API
habilitada para la consulta de los datos básicos del Registro Nacional de Contribuyentes (RNC)», habla de un
FTP que se actualiza a diario y anuncia que más adelante informará las vías de acceso por API. El buscador
resumió varios hilos juntos, sin decir de cuál sale cada dato. Por eso van los cuatro primeros, y la columna
«Qué respalda» dice «probable» donde no es seguro. Al descargarlos se confirma.

| # | Prioridad | Hilo | Qué respalda | Guardar como |
|---|---|---|---|---|
| D1 | Alta | [API Consulta RNC\Cedula](https://ayuda.dgii.gov.do/conversations/discusiones/api-consulta-rnccedula/68a4e3057461a7771d2f7399) | Que la DGII no tiene API de RNC y la frecuencia del listado ([padrón](padron-rnc/README.md), secciones 4 y 10; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md)) | `foro-ayuda/AAAA-MM-DD_api-consulta-rnc-cedula.pdf` |
| D2 | Alta | [Web Services/EndPoint (API) consultar RNC/Cédula](https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221) | Que la API de `api.digital.gob.do` que usaba un integrador no está en funcionamiento. VIRTEX llama hoy a otra ruta de ese dominio (padrón, sección 6.1; ADR-0047) | `foro-ayuda/AAAA-MM-DD_web-services-endpoint-rnc-cedula.pdf` |
| D3 | Alta | [consulta cedula api](https://ayuda.dgii.gov.do/conversations/discusiones/consulta-cedula-api/643e13a62cb1aa58b1b1b54e) | Lo mismo que D1 | `foro-ayuda/AAAA-MM-DD_consulta-cedula-api.pdf` |
| D4 | Alta | [API para verificar RNC](https://ayuda.dgii.gov.do/conversations/discusiones/api-para-verificar-rnc/6581c265c99bc66ce07bed92) | Lo mismo que D1 | `foro-ayuda/AAAA-MM-DD_api-para-verificar-rnc.pdf` |
| D5 | Alta | [Listado RNC Contribuyentes](https://ayuda.dgii.gov.do/conversations/discusiones/listado-rnc-contribuyentes/676564256bc4e346ab00b470) | Probable: la ruta de `DGII_RNC.zip` y cada cuánto se actualiza el listado (padrón, secciones 1 y 10) | `foro-ayuda/AAAA-MM-DD_listado-rnc-contribuyentes.pdf` |
| D6 | Media | [Listado de empresa en Republica Dominicanan](https://ayuda.dgii.gov.do/conversations/discusiones/listado-de-empresa-en-republica-dominicanan/5f3c17cc8cd858ce87ab592f) | Probable: el comentario de un usuario de que al listado le faltan contribuyentes inscritos hace poco (padrón, sección 10) | `foro-ayuda/AAAA-MM-DD_listado-de-empresas.pdf` |
| D7 | Media | [RNC Registrados](https://ayuda.dgii.gov.do/conversations/discusiones/rnc-registrados/683b23e4c6fa945499f53514) | Que los «RNC Registrados» no vienen en el listado (padrón, sección 1) | `foro-ayuda/AAAA-MM-DD_rnc-registrados.pdf` |
| D8 | Media | [MegaPlus Lanza la API de Consulta de Datos DGII](https://ayuda.dgii.gov.do/conversations/discusiones/megaplus-lanza-la-api-de-consulta-de-datos-dgii-megaplus-api/690d3f8063b13c77ec4cf3e1) | El servicio de MegaPlus y lo que responde la DGII sobre él (padrón, sección 4) | `foro-ayuda/AAAA-MM-DD_megaplus-api.pdf` |

### 1.2 Documentos y páginas de la DGII

| # | Prioridad | Documento | Qué respalda | Guardar como |
|---|---|---|---|---|
| D9 | Alta | La página desde la que descargaste `RNC_CONTRIBUYENTES_1.zip`, con el enlace exacto del archivo | Cada cuánto se publica y si se puede consultar de forma automática: lo necesita el aviso de versión nueva (padrón, secciones 6.4 y 10) | `paginas/AAAA-MM-DD_consulta-rnc-descarga.pdf`, y anota el enlace del archivo |
| D10 | Media | [Inscripción de RNC Registrados](https://dgii.gov.do/servicios/Documents/RNC/TRA-Inscripcion-RNC-Registrados.pdf) | Qué son los Registrados (padrón, sección 1) | `TRA-Inscripcion-RNC-Registrados.pdf` |
| D11 | Media | [Conoce el RNC](https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Conoce-el-RNC.pdf) | Los dos tipos de RNC (padrón, sección 1) | `Conoce-el-RNC.pdf` |
| D12 | Media | [Paso a paso: consulta RNC Contribuyentes](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20contribuyente.pdf) | Los campos que muestra la consulta web y que el listado no trae: nombre comercial, categoría y administración local (padrón, sección 1) | `Paso-a-paso-consulta-RNC-contribuyente.pdf` |
| D13 | Media | [Paso a paso: consulta RNC Registrados](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20Registrados.pdf) | Que los Registrados tienen su propia consulta (padrón, sección 1) | `Paso-a-paso-consulta-RNC-Registrados.pdf` |
| D14 | Media | [Consulta de RNC Registrados](https://dgii.gov.do/herramientas/consultas/Paginas/rnc-Registrados.aspx) (página web) | Lo mismo que D13 | `paginas/AAAA-MM-DD_rnc-Registrados.pdf` |
| D15 | Media | [Listados de contribuyentes obligados a implementar facturación electrónica](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Listados-contribuyentes-obligados-implementar-facturacion-electronica.aspx) (página web) | El calendario de implementación del e-CF, del que salen los plazos que cita el padrón (sección 3) | `paginas/AAAA-MM-DD_listados-obligados-e-CF.pdf` |
| D16 | Baja | [Servicio de la app móvil de la DGII (WSDL)](https://www.dgii.gov.do/wsMovilDGII/WSMovilDGII.asmx?WSDL) | Si sigue funcionando: si el navegador muestra un XML con `GetContribuyentes`, el servicio existe (padrón, secciones 4 y 10) | `docs/plataforma/padron-rnc/fuentes/AAAA-MM-DD_WSMovilDGII.wsdl`. No va en la carpeta de la DGII porque no es un documento |

## 2. `DGII_RNC.zip`: descargar, pero no subir al repositorio

**Prioridad alta.** URL: <https://www.dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip>. Es la ruta oficial
que citan [RNCImporter](padron-rnc/evidencias/terceros/RNCImporter/README.md) (con `http://`) y una respuesta
del foro de la DGII (sin `www`).

- **Para qué:** confirmar si la DGII lo sigue publicando, si trae `NOMBRE_COMERCIAL` y si las columnas de
  régimen y estado vienen con los nombres cruzados (padrón, sección 1, «Matiz por verificar»). Si trae el
  nombre comercial, la carga aceptará también ese archivo y lo unirá al CSV por RNC.
- **No va al repositorio.** Trae los mismos datos personales que el CSV: cédulas, y nombres y números de
  personas con RNC. Por la misma razón el CSV tampoco está en el repositorio
  ([archivo-dgii.md](padron-rnc/evidencias/archivo-dgii.md)).
- **Cómo pasármelo:** adjúntalo en la sesión, como hiciste con el CSV. Lo analizo igual: en una carpeta
  temporal fuera del repositorio y solo con agregados. Al repositorio va únicamente su nombre, su tamaño, su
  huella y su formato.
- **Si la DGII ya no lo publica**, anótalo. El padrón cierra ese matiz con el nombre comercial que venga en
  el e-CF del proveedor o con el que escriba el tenant.

## 3. Otros documentos de RD

| # | Prioridad | Documento | Qué respalda | Guardar como |
|---|---|---|---|---|
| R1 | Alta | [Ley 172-13 de protección de datos personales](https://old.ogtic.gob.do/wp-content/uploads/2025/02/Ley172-13-sobre-proteccion-de-Datos-Personales.pdf) (copia de la OGTIC). Si no abre, hay copias de la [ONE](https://www.one.gob.do/media/u5ohmfyp/ley-172-13.pdf) y de [ADESS](https://transparencia.adess.gob.do/storage/documents/bab5c54bb195/Ley%20172-13%20sobre%20Protecci%C3%B3n%20de%20Datos%20Personales,%20de%20fecha%2013%20de%20diciembre%20de%202013..pdf) | Los artículos 27, 44 y 45 que cita la base legal (padrón, sección 6.6; ADR-0047; Business Network) | `docs/plataforma/padron-rnc/fuentes/normativa/Ley172-13_proteccion-datos-personales.pdf` |
| R2 | Media | [Presidencia: nuevos plazos de facturación electrónica para colmados, pymes y otros sectores](https://www.presidencia.gob.do/noticias/nuevos-plazos-de-facturacion-electronica-para-colmados-pymes-y-otros-sectores-seran) | Que los nuevos plazos se anunciarán en el primer trimestre de 2027 (padrón, sección 3) | `docs/fiscal/do-republica-dominicana/11-referencia/AAAA-MM-DD_presidencia-nuevos-plazos-e-CF.pdf` |

La Ley 172-13 no va en la carpeta de la DGII porque su
[README](../fiscal/do-republica-dominicana/README.md) la deja fuera: no es una ley tributaria.

## 4. Servicios de terceros para consultar RNC

Carpeta: `docs/plataforma/padron-rnc/fuentes/terceros/`. De cada uno, guarda la página principal y, si las
tiene, la de documentación de la API y la de términos de uso. Respaldan la sección 4 del
[padrón](padron-rnc/README.md): qué ofrece cada servicio y por qué no se usa ninguno.

| # | Prioridad | Servicio | Guardar como |
|---|---|---|---|
| T1 | Baja | [MegaPlus](https://rnc.megaplus.com.do/) | `AAAA-MM-DD_megaplus.pdf` |
| T2 | Baja | [Dominicana API](https://dominicanaapi.com/) | `AAAA-MM-DD_dominicanaapi.pdf` |
| T3 | Baja | [API De Consulta RNC DGII (dominicantechnology)](https://api-dgii.dominicantechnology.com/) | `AAAA-MM-DD_api-dgii-dominicantechnology.pdf` |
| T4 | Baja | [Apify: Dominican RNC / Tax ID Lookup](https://apify.com/edmartinez/dominican-rnc-lookup) | `AAAA-MM-DD_apify-edmartinez-rnc-lookup.pdf` |
| T5 | Baja | [Apify: Dominican Republic RNC Cedula Lookup](https://apify.com/databridge-api/dominican-republic-rnc-cedula-lookup) | `AAAA-MM-DD_apify-databridge-rnc-cedula-lookup.pdf` |
| T6 | Baja | [lookuptax: República Dominicana, RNC](https://lookuptax.com/validate/dominican-republic/rnc) | `AAAA-MM-DD_lookuptax-rnc.pdf` |

## 5. Otros países

Carpeta: `docs/plataforma/padron-rnc/fuentes/otros-paises/`. Respaldan «Otros países hacen lo mismo», en la
sección 4 del [padrón](padron-rnc/README.md), y la fila «Brasil y Perú» del
[análisis de Business Network](business-network/03-analisis-inicial.md). **Guarda solo las páginas y los
documentos que describen los archivos, no los archivos de datos**, que traen datos de personas.

| # | Prioridad | Fuente | Guardar como |
|---|---|---|---|
| P1 | Baja | [SUNAT: padrón reducido del RUC](http://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html) | `AAAA-MM-DD_sunat-padron-reducido-ruc.pdf` |
| P2 | Baja | [Receita Federal: datos abiertos del CNPJ](https://dadosabertos.rfb.gov.br/CNPJ/dados_abertos_cnpj/) y el PDF con el diseño de sus archivos | `AAAA-MM-DD_rfb-dados-abertos-cnpj.pdf` y el PDF del diseño con su nombre original |

## 6. Competencia de Business Network

Carpeta: `docs/plataforma/business-network/fuentes/`. Respaldan la sección 3 del
[análisis](business-network/03-analisis-inicial.md), los [cambios](business-network/02-cambios-y-justificacion.md)
que se apoyan en la competencia y [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md).

| # | Prioridad | Fuente | Qué respalda | Guardar como |
|---|---|---|---|---|
| C1 | Baja | [SAP, artículo 3172768](https://userapps.support.sap.com/sap/support/knowledge/en/3172768) | Con C2 y C3: el número fiscal obligatorio en el perfil (sin él, la cuenta se suspende) y la opción de ocultarse de las búsquedas. El buscador no dijo qué trae cada artículo | `AAAA-MM-DD_sap-kba-3172768.pdf` |
| C2 | Baja | [SAP, artículo 3514630](https://userapps.support.sap.com/sap/support/knowledge/en/3514630) | Lo mismo que C1 | `AAAA-MM-DD_sap-kba-3514630.pdf` |
| C3 | Baja | [SAP, artículo 3756207](https://userapps.support.sap.com/sap/support/knowledge/en/3756207) | Lo mismo que C1 | `AAAA-MM-DD_sap-kba-3756207.pdf` |
| C4 | Baja | [Coupa Verified](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/get-started-with-the-csp/programs-for-you/coupa-verified) | Que la verificación se cobra aparte | `AAAA-MM-DD_coupa-verified.pdf` |
| C5 | Baja | [Coupa: registro fiscal](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/set-up-the-csp/financial-setup/tax-registration) | Que el registro fiscal es obligatorio en el portal | `AAAA-MM-DD_coupa-tax-registration.pdf` |
| C6 | Baja | [UPS: guía para proveedores del portal de Coupa](https://about.ups.com/content/dam/upsstories/assets/supplier-documents/training/united-states/UPS-CSP%20Getting%20Started%20Supplier%20Training%20Guide-R37s.11.2023a.pdf) | Que UPS les dice a sus proveedores que no hace falta pagar la verificación | `UPS-CSP-Getting-Started-Supplier-Training-Guide-R37s.11.2023a.pdf` |
| C7 | Baja | [BILL: la red](https://developer.bill.com/docs/bill-network) | Con C8: el directorio por nombre, los perfiles privados que solo se conectan con su código de red y el cruce de tu lista de proveedores con la red | `AAAA-MM-DD_bill-network.pdf` |
| C8 | Baja | [BILL: conectar con un proveedor de la red](https://developer.bill.com/docs/connecting-with-a-bill-network-vendor) | Lo mismo que C7 | `AAAA-MM-DD_bill-connecting-vendor.pdf` |
| C9 | Baja | [BILL: reglas de la red](https://bill.com/legal/network-rules) | Las reglas de uso de la red | `AAAA-MM-DD_bill-network-rules.pdf` |
| C10 | Baja | [QuickBooks Business Network](https://quickbooks.intuit.com/learn-support/en-us/help-article/vendor-management/learn-quickbooks-business-network/L8RZ42iRj_US_en_US) | Con C11: buscar e invitar, la conexión previa antes de mandar facturas, que los datos no se verifican y que la red no se puede usar para spam | `AAAA-MM-DD_quickbooks-business-network.pdf` |
| C11 | Baja | [QuickBooks: conexiones y visibilidad](https://quickbooks.intuit.com/learn-support/en-us/help-article/business-profile/manage-connections-visibility-quickbooks-business/L220rRy7D_US_en_US) | Lo mismo que C10 | `AAAA-MM-DD_quickbooks-visibilidad.pdf` |
| C12 | Baja | [Xero a Xero](https://productideas.xero.com/forums/939198/suggestions/47768777) | La clave privada de red y que la factura llega como borrador de compra. Es un foro de usuarios de Xero, no su documentación oficial: si encuentras la página de ayuda de Xero, guárdala también | `AAAA-MM-DD_xero-a-xero.pdf` |
| C13 | Baja | [Peppol Lookup Service](https://peppol.org/tools-support/peppol-lookup-service/) | La consulta de si una empresa está publicada en la red y qué documentos puede recibir | `AAAA-MM-DD_peppol-lookup-service.pdf` |
| C14 | Baja | [Peppol Directory](https://directory.peppol.eu/public/locale-en_US/menuitem-docs-introduction) | El directorio voluntario (la «tarjeta de presentación»), y que no aparecer en él no impide recibir documentos | `AAAA-MM-DD_peppol-directory.pdf` |
| C15 | Baja | [Odoo: rnc_validation (versión 9.0)](https://apps.odoo.com/apps/modules/9.0/rnc_validation) | Módulo que copia los datos de la web de la DGII | `AAAA-MM-DD_odoo-rnc-validation.pdf` |
| C16 | Baja | [Odoo: pragmatic_ncf_validate (versión 14.0)](https://apps.odoo.com/apps/modules/14.0/pragmatic_ncf_validate) | Módulo que consulta la DGII leyendo su web | `AAAA-MM-DD_odoo-pragmatic-ncf-validate.pdf` |

Los artículos de SAP pueden pedir una cuenta de SAP. Si no tienes acceso, anótalo y se quedan citados por
su número.

## 7. VIRTEX API Platform

Carpeta: `docs/plataforma/api-platform/fuentes/`, con las subcarpetas que indica cada tabla. Respaldan el
[análisis](api-platform/03-analisis-inicial.md), los [cambios](api-platform/02-cambios-y-justificacion.md) y
[ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). OpenAPI, Standard Webhooks, CloudEvents, el OWASP
API Security Top 10, la autorización de MCP y oasdiff ya están en
[api-platform/evidencias/](api-platform/evidencias/README.md) y no hace falta descargarlos.

### 7.1 Estándares

Subcarpeta: `estandares/`. Los RFC se guardan en texto plano (`.txt`), que es su versión oficial.

| # | Prioridad | Fuente | Qué respalda | Guardar como |
|---|---|---|---|---|
| S1 | Alta | [RFC 9700, buenas prácticas de seguridad de OAuth 2.0](https://www.rfc-editor.org/rfc/rfc9700.txt) | Sin el flujo de contraseña, tokens de vida corta y atados al cliente (adición 2; ADR-0033, punto 7) | `rfc9700.txt` |
| S2 | Alta | [RFC 8707, indicadores de recurso](https://www.rfc-editor.org/rfc/rfc8707.txt) | Los tokens dirigidos a `api.virtex.com` y el parámetro `resource` que le falta al servidor OAuth del MCP (adición 2 y cambio 12) | `rfc8707.txt` |
| S3 | Alta | [RFC 9207, identificación del emisor en la respuesta de autorización](https://www.rfc-editor.org/rfc/rfc9207.txt) | El `iss` y su anuncio en los metadatos: el hallazgo 6 (cambio 12) | `rfc9207.txt` |
| S4 | Alta | [Borrador del IETF sobre `Idempotency-Key`, versión 09](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/09/) | Los códigos 409, 422 y 400 de la idempotencia (adición 4) | `draft-ietf-httpapi-idempotency-key-header-09.txt` |
| S5 | Media | [RFC 9457, Problem Details](https://www.rfc-editor.org/rfc/rfc9457.txt) | La forma de los errores (cambio 5) | `rfc9457.txt` |
| S6 | Media | [RFC 9745, cabecera `Deprecation`](https://www.rfc-editor.org/rfc/rfc9745.txt) | El aviso de deprecación (cambio 6) | `rfc9745.txt` |
| S7 | Media | [RFC 8594, cabecera `Sunset`](https://www.rfc-editor.org/rfc/rfc8594.txt) | La fecha de retirada (cambio 6) | `rfc8594.txt` |
| S8 | Media | [RFC 9449, DPoP](https://www.rfc-editor.org/rfc/rfc9449.txt) | Los tokens atados a una clave para los alcances de riesgo alto (adición 2) | `rfc9449.txt` |
| S9 | Media | [RFC 7523, autenticación de clientes con JWT](https://www.rfc-editor.org/rfc/rfc7523.txt) | `private_key_jwt` entre servidores (adición 2) | `rfc7523.txt` |
| S10 | Media | [RFC 9116, `security.txt`](https://www.rfc-editor.org/rfc/rfc9116.txt) | El programa de divulgación de vulnerabilidades (adición 9) | `rfc9116.txt` |
| S11 | Media | [RFC 8785, JSON en forma canónica](https://www.rfc-editor.org/rfc/rfc8785.txt) | La comparación del cuerpo de una petición repetida (adición 4) | `rfc8785.txt` |
| S12 | Media | [Borrador del IETF sobre las cabeceras `RateLimit`, versión 12](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/) | Las cabeceras de consumo que pide el capítulo 10 (nota de 9.1 de la propuesta corregida). Si hay una versión más reciente, guárdala también y anota cuál | `draft-ietf-httpapi-ratelimit-headers-12.txt` |
| S13 | Media | [Borrador del IETF sobre los documentos de metadatos de cliente](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/) | El registro de clientes que MCP recomienda (cambio 12). Guarda la versión más reciente y anota su número | `draft-ietf-oauth-client-id-metadata-document-NN.txt` |
| S14 | Media | [FAPI 2.0, perfil de seguridad (versión final)](https://openid.net/specs/fapi-security-profile-2_0-final.html). Si no abre, está en la [lista de especificaciones de la OpenID Foundation](https://openid.net/developers/specs/) | El perfil para pagos, contabilidad y fiscal (adición 2; ADR-0033, punto 7) | `fapi-2_0-security-profile-final.pdf` |
| S15 | Baja | [RFC 3339, fechas y horas](https://www.rfc-editor.org/rfc/rfc3339.txt) | Los instantes en UTC (cambio 5) | `rfc3339.txt` |
| S16 | Baja | [RFC 6648, el prefijo `X-`](https://www.rfc-editor.org/rfc/rfc6648.txt) | El argumento secundario contra las cabeceras `X-Virtex-*` (cambio 8) | `rfc6648.txt` |
| S17 | Baja | [RFC 7591, registro dinámico de clientes](https://www.rfc-editor.org/rfc/rfc7591.txt) | Lo que ya tiene el servidor OAuth del MCP (cambio 12) | `rfc7591.txt` |
| S18 | Baja | [RFC 8414, metadatos del servidor de autorización](https://www.rfc-editor.org/rfc/rfc8414.txt) | Lo mismo que S17 | `rfc8414.txt` |
| S19 | Baja | [RFC 9728, metadatos del recurso protegido](https://www.rfc-editor.org/rfc/rfc9728.txt) | Lo mismo que S17 | `rfc9728.txt` |

### 7.2 Competencia

Subcarpeta: `competencia/`. Respaldan la sección 3 del [análisis](api-platform/03-analisis-inicial.md) y los
cambios que se apoyan en la competencia.

| # | Prioridad | Fuente | Qué respalda | Guardar como |
|---|---|---|---|---|
| A1 | Media | [Xero: alcances granulares](https://developer.xero.com/faq/granular-scopes) | Las fechas del cambio de Xero: desde el 2 de marzo de 2026 para las aplicaciones nuevas y hasta el 13 de septiembre de 2027 para las existentes (cambio 7) | `AAAA-MM-DD_xero-granular-scopes.pdf` |
| A2 | Media | [GitHub Apps: autenticarse como instalación](https://docs.github.com/en/enterprise-server@3.22/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation) | Que los tokens de instalación duran una hora (adición 1) | `AAAA-MM-DD_github-app-installation.pdf` |
| A3 | Media | [Stripe: idempotencia](https://docs.stripe.com/api/idempotent_requests) | La clave en todo POST y que se puede borrar pasadas 24 horas (adición 4; fila de Stripe) | `AAAA-MM-DD_stripe-idempotency.pdf` |
| A4 | Baja | [Stripe: firmas de webhooks](https://docs.stripe.com/webhooks/signatures) | La cabecera propia `Stripe-Signature` (cambio 8) | `AAAA-MM-DD_stripe-webhook-signatures.pdf` |
| A5 | Baja | [Stripe: versionado](https://docs.stripe.com/api/versioning) | La versión por cabecera (fila de Stripe) | `AAAA-MM-DD_stripe-versioning.pdf` |
| A6 | Baja | [Stripe: destinos de eventos](https://docs.stripe.com/event-destinations) | Los eventos finos (adición 5) | `AAAA-MM-DD_stripe-event-destinations.pdf` |
| A7 | Baja | [Shopify: versionado](https://shopify.dev/docs/api/usage/versioning) | Una versión por trimestre, con un año de soporte (fila de Shopify) | `AAAA-MM-DD_shopify-versioning.pdf` |
| A8 | Baja | [Shopify: verificar los webhooks](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries) | La cabecera propia `X-Shopify-Hmac-Sha256` (cambio 8) | `AAAA-MM-DD_shopify-verify-webhooks.pdf` |
| A9 | Baja | [Shopify: límites de GraphQL](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits) | Los límites por costo de la consulta, con un máximo de 1,000 puntos (fila de Shopify) | `AAAA-MM-DD_shopify-graphql-rate-limits.pdf` |
| A10 | Baja | [Square: idempotencia](https://developer.squareup.com/docs/build-basics/common-api-patterns/idempotency) | La clave de idempotencia obligatoria y el 400 si llega otro cuerpo con la misma clave (fila de Square) | `AAAA-MM-DD_square-idempotency.pdf` |
| A11 | Baja | [Xero: límites](https://developer.xero.com/faq/limits) | Los límites por conexión con cada organización: 60 por minuto, 5,000 por día y 5 a la vez (fila de Xero) | `AAAA-MM-DD_xero-limits.pdf` |
| A12 | Baja | [Business Central: suscripciones a webhooks](https://learn.microsoft.com/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions) | La verificación del destino y que la suscripción caduca a los 3 días si no se renueva (fila de Business Central; adición 6) | `AAAA-MM-DD_business-central-subscriptions.pdf` |
| A13 | Baja | [QuickBooks Online: funciones de la API REST](https://developer.intuit.com/app/developer/qbo/docs/learn/rest-api-features) | Fila de QuickBooks Online | `AAAA-MM-DD_quickbooks-rest-api-features.pdf` |
| A14 | Baja | [Oracle NetSuite: ayuda](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1504769959.html) | Fila de Oracle NetSuite | `AAAA-MM-DD_netsuite-section-1504769959.pdf` |
| A15 | Baja | [SAP Business One: inicio de sesión en Service Layer](https://learning.sap.com/courses/leveraging-the-sap-business-one-service-layer/logging-in-and-logging-out-using-service-layer-api) | Fila de SAP Business One | `AAAA-MM-DD_sap-b1-service-layer-login.pdf` |
| A16 | Baja | [Odoo: cambio en la documentación sobre la API externa](https://github.com/odoo/documentation/commit/ae753161cdbd11e3052d314f56cddd02bf24b1aa). Para guardarlo como texto, añade `.patch` al final de la dirección | Que XML-RPC y JSON-RPC quedaron obsoletos desde la 19 (fila de Odoo) | `AAAA-MM-DD_odoo-documentation-ae753161.patch` |
| A17 | Baja | [Zoho Books: API v4](https://www.zoho.com/books/api/v4/introduction/) | Fila de Zoho Books | `AAAA-MM-DD_zoho-books-api-v4.pdf` |
| A18 | Baja | [Toast: límites](https://doc.toasttab.com/doc/devguide/apiRateLimiting.html) | Fila de Toast y Clover | `AAAA-MM-DD_toast-rate-limiting.pdf` |
| A19 | Baja | [Clover: límites](https://docs.clover.com/docs/api-usage-rate-limits) | Lo mismo que A18 | `AAAA-MM-DD_clover-rate-limits.pdf` |
| A20 | Baja | [Alegra: referencia de la API](https://developer.alegra.com/reference/ingresos) | Fila de Alegra | `AAAA-MM-DD_alegra-api.pdf` |

### 7.3 Keycloak y AWS

Subcarpeta: `proveedores/`. Respaldan las piezas de VIRTEX que la API reutiliza.

| # | Prioridad | Fuente | Qué respalda | Guardar como |
|---|---|---|---|---|
| K1 | Media | [Keycloak 26.4: DPoP](https://www.keycloak.org/2025/10/dpop-support-26-4) | DPoP y FAPI 2.0 en Keycloak 26.4 (adición 2). Si la página dice algo del `iss` del RFC 9207, anótalo: es lo que Keycloak tiene que cubrir antes de que el MCP pase a él (cambio 12) | `AAAA-MM-DD_keycloak-26-4-dpop.pdf` |
| W1 | Alta | [API Gateway: planes de uso](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html) | Que AWS desaconseja usar las claves y los planes de uso de API Gateway para autenticar o autorizar, y que sus límites se aplican en la medida de lo posible: la razón principal para no adoptar un producto de API management (cambio 1) | `AAAA-MM-DD_aws-api-gateway-usage-plans.pdf` |
| W2 | Media | [AWS WAF: reglas por frecuencia y sus claves de agregación](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html) | Los límites de frecuencia gruesos que hace el borde de AWS (cambio 1) | `AAAA-MM-DD_aws-waf-rate-based-aggregation.pdf` |

## 8. Auditoría de responsabilidades por módulo

Carpeta: `docs/auditorias/2026-12-21-auditoria-responsabilidades-modulos/evidencias/fuentes/`, junto a las
que ya están (con su `SHA256SUMS`). Las tres primeras respaldan las afirmaciones A-11, A-19, R-1, R-2 y R-4 del
[análisis del documento pegado](../auditorias/2026-12-21-auditoria-responsabilidades-modulos/01-veracidad-del-documento.md);
las N, los hallazgos del [módulo de Contabilidad](../auditorias/2026-12-21-auditoria-responsabilidades-modulos/08-modulo-contabilidad.md);
y las U, la comparación de la [auditoría visual](../auditorias/2026-12-21-auditoria-responsabilidades-modulos/09-auditoria-visual.md).
Sus sitios no están en la lista de red de la sesión.

| # | Prioridad | Fuente | Qué respalda | Guardar como |
|---|---|---|---|---|
| M1 | Media | [Dynamics 365: Business document management](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management) | Que Dynamics 365 gestiona los diseños de documentos de negocio en un espacio propio (A-11 y R-1, hoy sin verificar) | `AAAA-MM-DD_d365-business-document-management.pdf` |
| M2 | Media | [Dynamics 365: Configure document management](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/organization-administration/configure-document-management) | Que los adjuntos de los registros son una gestión aparte de la de los diseños (A-11 y R-2) | `AAAA-MM-DD_d365-configure-document-management.pdf` |
| O1 | Baja | [Odoo 13.0: QWeb Reports](https://www.odoo.com/documentation/13.0/developer/reference/reports.html) | La fuente que cita el documento pegado (R-4). Es de una versión obsoleta: la afirmación ya se verificó con la documentación 18.0 (A-19), así que esta copia solo conserva lo citado | `AAAA-MM-DD_odoo-13-qweb-reports.pdf` |
| N1 | Alta | [NIC 7: Estado de flujos de efectivo](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2026/issued/ias7.html) | Los párrafos 16, 17 y 43: qué es inversión, qué es financiación y qué pasa con lo comprado a crédito (C-17) | `AAAA-MM-DD_nic-7.pdf` |
| N2 | Media | [NIIF 18: Presentación e información a revelar](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/) | La fecha de vigencia y las categorías nuevas del estado de resultados (C-33) | `AAAA-MM-DD_niif-18.pdf` |
| N3 | Media | [NIC 1: Presentación de estados financieros](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2024/issued/ias1.html) | El párrafo 38: información comparativa (C-33) | `AAAA-MM-DD_nic-1.pdf` |
| N4 | Media | [ICAEW: Management override](https://www.icaew.com/technical/audit-and-assurance/faculty-resources/implementing--isas-international/management-override) | Que la ISA 240 obliga a probar los asientos y por qué (C-01 y C-02) | `AAAA-MM-DD_icaew-management-override.pdf` |
| U1 | Media | [NetSuite: Advanced PDF/HTML Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_4453550706.html) | Que el diseño de los documentos vive en *Customization › Forms* y tiene un permiso propio (V-01) | `AAAA-MM-DD_netsuite-advanced-pdf-html-templates.pdf` |
| U2 | Media | [NetSuite: File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N541319.html) | Que el archivo de documentos es otra función, con su permiso *Documents and Files* (V-01) | `AAAA-MM-DD_netsuite-file-cabinet.pdf` |
| U3 | Media | [NetSuite: cierre del período](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N1445226.html) | Que el cierre es una lista de tareas que se completan en orden (V-28 y C-11) | `AAAA-MM-DD_netsuite-period-close.pdf` |
| U4 | Media | [Zoho Books: plantillas](https://www.zoho.com/ae/books/help/settings/templates.html) | Que el diseño se elige en Ajustes, por tipo de documento (V-01) | `AAAA-MM-DD_zoho-books-templates.pdf` |
| U5 | Baja | [Zoho Books: Documents](https://www.zoho.com/books/help/documents/documents.html) | Que los archivos son un módulo aparte (V-01) | `AAAA-MM-DD_zoho-books-documents.pdf` |
| U6 | Media | [QuickBooks Online: diseñar facturas y cotizaciones](https://quickbooks.intuit.com/learn-support/en-us/help-article/customize-forms/customize-invoices-estimates-sales-receipts-online/L57kKA6b6_US_en_US) | Que el diseño vive en *Custom form styles*, dentro de Ajustes (V-01) | `AAAA-MM-DD_quickbooks-custom-form-styles.pdf` |
| U7 | Media | [Xero, según Ignition: temas de marca](https://support.ignitionapp.com/en/articles/7028638-creating-and-linking-your-xero-invoice-branding-theme-to-ignition) | Que Xero agrupa el diseño por temas de marca (V-01). Es de segunda mano: si encuentras la página de Xero Central sobre *branding themes*, sirve más | `AAAA-MM-DD_xero-branding-themes.pdf` |
| U8 | Baja | [SAP S/4HANA: plantillas de formularios](https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition/using-key-user-in-app-extensibility-to-customize-output-management-templates) | Que las plantillas y los logos tienen sus propias aplicaciones (V-01) | `AAAA-MM-DD_sap-form-templates.pdf` |
| U9 | Baja | [Nielsen Norman Group: las diez heurísticas](https://www.nngroup.com/articles/ten-usability-heuristics/) | Coherencia, prevención de errores y mensajes que ayudan a salir de ellos (V-09, V-22, V-31 y V-33) | `AAAA-MM-DD_nngroup-ten-heuristics.pdf` |

No hace falta descargar la documentación de Odoo 18 y de Business Central, las hojas de OWASP, los criterios del
W3C, la guía de Carbon ni la de Angular: se leyeron de su fuente en GitHub y están en esa misma carpeta con su licencia
y su huella.

---

## 9. Plataforma documental

Respaldan la [plataforma documental](plataforma-documental/README.md) y se añadieron el 28-12-2026. Lo que se cita de ellas viene del
[registro de búsquedas](busquedas-web-plataforma-documental-2026-12-28.md). Guárdalas en `docs/plataforma/plataforma-documental/evidencias/`. M1, de la sección 8, también es de aquí.

| # | Prioridad | Fuente | Qué respalda | Guardar como |
|---|---|---|---|---|
| P1 | Alta | [Amazon ECS: KernelCapabilities](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.html) | Que en Fargate una tarea solo puede añadir `SYS_PTRACE` (C4) | `AAAA-MM-DD_ecs-capabilities.pdf` |
| P2 | Alta | [Amazon S3 Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html) | Que el modo «compliance» no lo quita nadie y que activarlo es irreversible (A7) | `AAAA-MM-DD_s3-object-lock.pdf` |
| P3 | Alta | [Nunjucks: API](https://mozilla.github.io/nunjucks/api.html) | La advertencia de que no aísla la ejecución (C3) | `AAAA-MM-DD_nunjucks-api.pdf` |
| P4 | Media | [Handlebars: opciones de ejecución](https://handlebarsjs.com/api-reference/runtime-options.html) | Que los prototipos están cerrados por omisión (C3) | `AAAA-MM-DD_handlebars-runtime.pdf` |
| P5 | Media | [Puppeteer: resolución de problemas](https://pptr.dev/troubleshooting) | Cuándo se admite `--no-sandbox` (C4 y SD-13) | `AAAA-MM-DD_puppeteer-troubleshooting.pdf` |
| P6 | Media | [SAP: determinación de los parámetros de salida](https://learning.sap.com/courses/customizing-output-control-in-sap-s-4hana-sales/determining-output-parameters) | Las tablas de decisión (C8) | `AAAA-MM-DD_sap-output.pdf` |
| P7 | Media | [Docxtemplater: precios](https://docxtemplater.com/pricing) | Qué módulos se pagan (C15) | `AAAA-MM-DD_docxtemplater-precios.pdf` |
| P8 | Baja | [Odoo 19: informes PDF en Studio](https://www.odoo.com/documentation/19.0/applications/studio/pdf_reports.html) | El diseño por empresa y el editor aparte | `AAAA-MM-DD_odoo-19-pdf.pdf` |
| P9 | Media | [NetSuite: aprobación de los datos bancarios del proveedor](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1006112830.html) | La solución de SD-02 en la [auditoría](../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-02) | `AAAA-MM-DD_netsuite-banco-proveedor.pdf` |

---

## Lo que ya está y no hace falta descargar

- **El Código Tributario: artículos 44, 47, 50 y 300.** Está en
  [Ley11-92_codigo-tributario.pdf](../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf)
  (COMP-01). Se comprobó el 20/12/2026 que trae el artículo 47, «Deber de reserva», en su versión modificada
  por la Ley 147-00, y el 22/12/2026, los tres que usa la auditoría de Contabilidad: soporte de los registros
  (44), libros y conservación diez años (50) y fechas de cierre del ejercicio (300).
- **Las librerías de terceros** (python-stdnum, ConsultasDgii, RNCImporter, consultas-dgii-rnc y dgii-rnc).
  Sus archivos están en [evidencias/terceros/](padron-rnc/evidencias/terceros/README.md).
- **`rnc.py` y `cedula.py` de python-stdnum.** Se descargaron y se leyeron, y quedan citados por su URL y su
  huella. No se suben: sus listas de excepciones traen datos de personas.
- **El CSV de la DGII que analizamos.** Ya lo tienes, y no va al repositorio
  ([archivo-dgii.md](padron-rnc/evidencias/archivo-dgii.md)).
- **Las especificaciones de la API que se publican en GitHub**: OpenAPI (3.2.1, con el historial de
  versiones), Standard Webhooks, CloudEvents 1.0.2, el OWASP API Security Top 10 de 2023, la autorización de
  MCP (25-11-2025 y 28-07-2026) y la documentación de oasdiff. Están en
  [api-platform/evidencias/](api-platform/evidencias/README.md), descargadas el 21/12/2026 con su licencia y
  su huella. Por eso no hacen falta `spec.openapis.org`, `owasp.org`, `modelcontextprotocol.io` ni el
  anuncio de la CNCF.

## Comprobación de red (20/12/2026)

Petición `HEAD` a la raíz de cada dominio desde la sesión. Los 23 dieron el mismo resultado: el proxy de la
sesión rechazó el túnel con HTTP 403, sin llegar al sitio.

| Dominio | Fuentes |
|---|---|
| `ayuda.dgii.gov.do` | D1 a D8 |
| `dgii.gov.do` | D10, D12 a D15 |
| `www.dgii.gov.do` | D11, D16 y `DGII_RNC.zip` |
| `old.ogtic.gob.do`, `www.one.gob.do`, `transparencia.adess.gob.do` | R1 |
| `www.presidencia.gob.do` | R2 |
| `rnc.megaplus.com.do`, `dominicanaapi.com`, `api-dgii.dominicantechnology.com`, `apify.com`, `lookuptax.com` | T1 a T6 |
| `www.sunat.gob.pe`, `dadosabertos.rfb.gov.br` | P1 y P2 |
| `userapps.support.sap.com`, `compass.coupa.com`, `developer.bill.com`, `bill.com`, `quickbooks.intuit.com`, `productideas.xero.com`, `peppol.org`, `directory.peppol.eu`, `apps.odoo.com` | C1 a C5 y C7 a C16 |

`about.ups.com` (C6) no se probó: se agregó a esta lista después de la comprobación.

**Sección 7 (21/12/2026).** Sus dominios no se probaron: no están en la lista de red permitida de la
sesión, y la sesión no hace peticiones a dominios que su lista no permite. Son `www.rfc-editor.org` y
`datatracker.ietf.org` (S1 a S13 y S15 a S19), `openid.net` (S14), `developer.xero.com` (A1 y A11),
`docs.github.com` (A2), `docs.stripe.com` (A3 a A6), `shopify.dev` (A7 a A9), `developer.squareup.com`
(A10), `learn.microsoft.com` (A12), `developer.intuit.com` (A13), `docs.oracle.com` (A14),
`learning.sap.com` (A15), `www.zoho.com` (A17), `doc.toasttab.com` (A18), `docs.clover.com` (A19),
`developer.alegra.com` (A20), `www.keycloak.org` (K1) y `docs.aws.amazon.com` (W1 y W2). La excepción es
A16: `github.com` sí está en la lista, pero el proxy de GitHub de la sesión rechazó la página con HTTP 403
porque el repositorio `odoo/documentation` no está entre los que la sesión puede leer.

## Todas las URL

Una por línea, para copiarlas de una vez en un gestor de descargas. La de D9 no está porque es la página
desde la que descargaste el CSV.

```text
https://ayuda.dgii.gov.do/conversations/discusiones/api-consulta-rnccedula/68a4e3057461a7771d2f7399
https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221
https://ayuda.dgii.gov.do/conversations/discusiones/consulta-cedula-api/643e13a62cb1aa58b1b1b54e
https://ayuda.dgii.gov.do/conversations/discusiones/api-para-verificar-rnc/6581c265c99bc66ce07bed92
https://ayuda.dgii.gov.do/conversations/discusiones/listado-rnc-contribuyentes/676564256bc4e346ab00b470
https://ayuda.dgii.gov.do/conversations/discusiones/listado-de-empresa-en-republica-dominicanan/5f3c17cc8cd858ce87ab592f
https://ayuda.dgii.gov.do/conversations/discusiones/rnc-registrados/683b23e4c6fa945499f53514
https://ayuda.dgii.gov.do/conversations/discusiones/megaplus-lanza-la-api-de-consulta-de-datos-dgii-megaplus-api/690d3f8063b13c77ec4cf3e1
https://dgii.gov.do/servicios/Documents/RNC/TRA-Inscripcion-RNC-Registrados.pdf
https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Conoce-el-RNC.pdf
https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20contribuyente.pdf
https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20Registrados.pdf
https://dgii.gov.do/herramientas/consultas/Paginas/rnc-Registrados.aspx
https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Listados-contribuyentes-obligados-implementar-facturacion-electronica.aspx
https://www.dgii.gov.do/wsMovilDGII/WSMovilDGII.asmx?WSDL
https://www.dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip
https://old.ogtic.gob.do/wp-content/uploads/2025/02/Ley172-13-sobre-proteccion-de-Datos-Personales.pdf
https://www.one.gob.do/media/u5ohmfyp/ley-172-13.pdf
https://transparencia.adess.gob.do/storage/documents/bab5c54bb195/Ley%20172-13%20sobre%20Protecci%C3%B3n%20de%20Datos%20Personales,%20de%20fecha%2013%20de%20diciembre%20de%202013..pdf
https://www.presidencia.gob.do/noticias/nuevos-plazos-de-facturacion-electronica-para-colmados-pymes-y-otros-sectores-seran
https://rnc.megaplus.com.do/
https://dominicanaapi.com/
https://api-dgii.dominicantechnology.com/
https://apify.com/edmartinez/dominican-rnc-lookup
https://apify.com/databridge-api/dominican-republic-rnc-cedula-lookup
https://lookuptax.com/validate/dominican-republic/rnc
http://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html
https://dadosabertos.rfb.gov.br/CNPJ/dados_abertos_cnpj/
https://userapps.support.sap.com/sap/support/knowledge/en/3172768
https://userapps.support.sap.com/sap/support/knowledge/en/3514630
https://userapps.support.sap.com/sap/support/knowledge/en/3756207
https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/get-started-with-the-csp/programs-for-you/coupa-verified
https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/set-up-the-csp/financial-setup/tax-registration
https://about.ups.com/content/dam/upsstories/assets/supplier-documents/training/united-states/UPS-CSP%20Getting%20Started%20Supplier%20Training%20Guide-R37s.11.2023a.pdf
https://developer.bill.com/docs/bill-network
https://developer.bill.com/docs/connecting-with-a-bill-network-vendor
https://bill.com/legal/network-rules
https://quickbooks.intuit.com/learn-support/en-us/help-article/vendor-management/learn-quickbooks-business-network/L8RZ42iRj_US_en_US
https://quickbooks.intuit.com/learn-support/en-us/help-article/business-profile/manage-connections-visibility-quickbooks-business/L220rRy7D_US_en_US
https://productideas.xero.com/forums/939198/suggestions/47768777
https://peppol.org/tools-support/peppol-lookup-service/
https://directory.peppol.eu/public/locale-en_US/menuitem-docs-introduction
https://apps.odoo.com/apps/modules/9.0/rnc_validation
https://apps.odoo.com/apps/modules/14.0/pragmatic_ncf_validate
https://www.rfc-editor.org/rfc/rfc9700.txt
https://www.rfc-editor.org/rfc/rfc8707.txt
https://www.rfc-editor.org/rfc/rfc9207.txt
https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/09/
https://www.rfc-editor.org/rfc/rfc9457.txt
https://www.rfc-editor.org/rfc/rfc9745.txt
https://www.rfc-editor.org/rfc/rfc8594.txt
https://www.rfc-editor.org/rfc/rfc9449.txt
https://www.rfc-editor.org/rfc/rfc7523.txt
https://www.rfc-editor.org/rfc/rfc9116.txt
https://www.rfc-editor.org/rfc/rfc8785.txt
https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/
https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/
https://openid.net/specs/fapi-security-profile-2_0-final.html
https://www.rfc-editor.org/rfc/rfc3339.txt
https://www.rfc-editor.org/rfc/rfc6648.txt
https://www.rfc-editor.org/rfc/rfc7591.txt
https://www.rfc-editor.org/rfc/rfc8414.txt
https://www.rfc-editor.org/rfc/rfc9728.txt
https://developer.xero.com/faq/granular-scopes
https://docs.github.com/en/enterprise-server@3.22/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation
https://docs.stripe.com/api/idempotent_requests
https://docs.stripe.com/webhooks/signatures
https://docs.stripe.com/api/versioning
https://docs.stripe.com/event-destinations
https://shopify.dev/docs/api/usage/versioning
https://shopify.dev/docs/apps/build/webhooks/verify-deliveries
https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits
https://developer.squareup.com/docs/build-basics/common-api-patterns/idempotency
https://developer.xero.com/faq/limits
https://learn.microsoft.com/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions
https://developer.intuit.com/app/developer/qbo/docs/learn/rest-api-features
https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1504769959.html
https://learning.sap.com/courses/leveraging-the-sap-business-one-service-layer/logging-in-and-logging-out-using-service-layer-api
https://github.com/odoo/documentation/commit/ae753161cdbd11e3052d314f56cddd02bf24b1aa.patch
https://www.zoho.com/books/api/v4/introduction/
https://doc.toasttab.com/doc/devguide/apiRateLimiting.html
https://docs.clover.com/docs/api-usage-rate-limits
https://developer.alegra.com/reference/ingresos
https://www.keycloak.org/2025/10/dpop-support-26-4
https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html
https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html
https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management
https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/organization-administration/configure-document-management
https://www.odoo.com/documentation/13.0/developer/reference/reports.html
https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2026/issued/ias7.html
https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/
https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2024/issued/ias1.html
https://www.icaew.com/technical/audit-and-assurance/faculty-resources/implementing--isas-international/management-override
https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_4453550706.html
https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N541319.html
https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N1445226.html
https://www.zoho.com/ae/books/help/settings/templates.html
https://www.zoho.com/books/help/documents/documents.html
https://quickbooks.intuit.com/learn-support/en-us/help-article/customize-forms/customize-invoices-estimates-sales-receipts-online/L57kKA6b6_US_en_US
https://support.ignitionapp.com/en/articles/7028638-creating-and-linking-your-xero-invoice-branding-theme-to-ignition
https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition/using-key-user-in-app-extensibility-to-customize-output-management-templates
https://www.nngroup.com/articles/ten-usability-heuristics/
https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.html
https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html
https://mozilla.github.io/nunjucks/api.html
https://handlebarsjs.com/api-reference/runtime-options.html
https://pptr.dev/troubleshooting
https://learning.sap.com/courses/customizing-output-control-in-sap-s-4hana-sales/determining-output-parameters
https://docxtemplater.com/pricing
https://www.odoo.com/documentation/19.0/applications/studio/pdf_reports.html
https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1006112830.html
```
