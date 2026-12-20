# Fuentes por descargar a mano

**Fecha:** 2026-12-20. Documentos que respaldan [VIRTEX Business Network](business-network/README.md) y el
[padrón RNC de la DGII](padron-rnc/README.md), y que no se pudieron descargar desde la sesión de desarrollo.

## Por qué no se descargaron

- **La sesión solo abre los dominios de su lista de red permitida.** El 20/12/2026 se probó cada dominio de
  esta lista con una petición `HEAD`. El proxy de la sesión rechazó los 23 con HTTP 403 («this session's
  network settings don't allow this host»). El detalle está en
  [Comprobación de red](#comprobación-de-red-20122026).
- **Lo que sí se pudo descargar ya está guardado.** Son los archivos de librerías en GitHub, packagist y
  PyPI, en [evidencias/terceros/](padron-rnc/evidencias/terceros/README.md), con su licencia y su huella.
- **Lo que dicen estas fuentes se tomó del buscador.** Los resúmenes y enlaces de cada búsqueda están en el
  [registro de búsquedas](busquedas-web-2026-12-20.md). Descargarlas permite comprobar esas afirmaciones
  contra el documento.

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
   - cierro los puntos de la sección 10 del [padrón](padron-rnc/README.md) que el documento resuelva.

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
| D1 | Alta | [API Consulta RNC\Cedula](https://ayuda.dgii.gov.do/conversations/discusiones/api-consulta-rnccedula/68a4e3057461a7771d2f7399) | Que la DGII no tiene API de RNC y la frecuencia del listado ([padrón](padron-rnc/README.md), secciones 4 y 10; [ADR-0031](../arquitectura/adr/0031-padron-de-contribuyentes-dgii.md)) | `foro-ayuda/AAAA-MM-DD_api-consulta-rnc-cedula.pdf` |
| D2 | Alta | [Web Services/EndPoint (API) consultar RNC/Cédula](https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221) | Que la API de `api.digital.gob.do` que usaba un integrador no está en funcionamiento. VIRTEX llama hoy a otra ruta de ese dominio (padrón, sección 6.1; ADR-0031) | `foro-ayuda/AAAA-MM-DD_web-services-endpoint-rnc-cedula.pdf` |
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
| R1 | Alta | [Ley 172-13 de protección de datos personales](https://old.ogtic.gob.do/wp-content/uploads/2025/02/Ley172-13-sobre-proteccion-de-Datos-Personales.pdf) (copia de la OGTIC). Si no abre, hay copias de la [ONE](https://www.one.gob.do/media/u5ohmfyp/ley-172-13.pdf) y de [ADESS](https://transparencia.adess.gob.do/storage/documents/bab5c54bb195/Ley%20172-13%20sobre%20Protecci%C3%B3n%20de%20Datos%20Personales,%20de%20fecha%2013%20de%20diciembre%20de%202013..pdf) | Los artículos 27, 44 y 45 que cita la base legal (padrón, sección 6.6; ADR-0031; Business Network) | `docs/plataforma/padron-rnc/fuentes/normativa/Ley172-13_proteccion-datos-personales.pdf` |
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

---

## Lo que ya está y no hace falta descargar

- **El artículo 47 del Código Tributario.** Está en
  [Ley11-92_codigo-tributario.pdf](../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf)
  (COMP-01). Se comprobó el 20/12/2026 que trae el artículo 47, «Deber de reserva», en su versión modificada
  por la Ley 147-00.
- **Las librerías de terceros** (python-stdnum, ConsultasDgii, RNCImporter, consultas-dgii-rnc y dgii-rnc).
  Sus archivos están en [evidencias/terceros/](padron-rnc/evidencias/terceros/README.md).
- **`rnc.py` y `cedula.py` de python-stdnum.** Se descargaron y se leyeron, y quedan citados por su URL y su
  huella. No se suben: sus listas de excepciones traen datos de personas.
- **El CSV de la DGII que analizamos.** Ya lo tienes, y no va al repositorio
  ([archivo-dgii.md](padron-rnc/evidencias/archivo-dgii.md)).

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
```
