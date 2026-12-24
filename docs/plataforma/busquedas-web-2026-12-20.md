# Registro de búsquedas web del 20-12-2026

**Fecha:** 2026-12-20. Son las búsquedas que respaldan el análisis de
[VIRTEX Business Network](business-network/README.md) y del [padrón RNC de la DGII](padron-rnc/README.md).

## Cómo leer este registro

- Están las 23 búsquedas en el orden en que se hicieron, con la hora (UTC), la consulta exacta, el resumen
  y los enlaces que devolvió el buscador: 373 en total.
- **El resumen es automático.** Lo escribe la herramienta de búsqueda a partir de fragmentos de las
  páginas, y se copia tal como vino, sin traducir ni corregir. Por eso la mayoría está en inglés y alguno en
  español o en portugués, y algunos hablan en primera persona o le hablan a quien buscaba.
- **Un resumen no es una fuente.** Las fuentes son los documentos. Los que no se pudieron abrir desde la
  sesión están en la [lista de fuentes por descargar](fuentes-por-descargar.md). Cuando un documento usa
  un dato de una búsqueda, lo dice («según el resumen del buscador» o «por confirmar»).
- **Los enlaces se copian como los devolvió el buscador.** Solo se codificaron los espacios, los paréntesis
  y los caracteres que no son ASCII. No se abrieron todos, y varios dominios (por ejemplo `dgii.gov.do` y
  `ayuda.dgii.gov.do`) no están en la lista de red permitida de la sesión.
- **Sin datos personales.** Se revisó que no haya cédulas, RNC de personas (empiezan por 5) ni correos de
  personas. Los números de 9 dígitos que aparecen son identificadores de artículos dentro de URL, más un RNC
  de empresa.

## Índice

| # | Hora (UTC) | Consulta | Enlaces | Dónde se usa |
|---:|---|---|---:|---|
| [1](#búsqueda-1) | 13:44:49 | DGII listado RNC contribuyentes descarga archivo zip actualizado diariamente | 9 | [padrón](padron-rnc/README.md), secciones 1 (frescura), 6.4 (la advertencia del 403) y 10 |
| [2](#búsqueda-2) | 13:44:50 | api.digital.gob.do rnc API consulta OGTIC | 9 | [padrón](padron-rnc/README.md), secciones 4, 6.1 y 10; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md); [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network |
| [3](#búsqueda-3) | 13:44:52 | Odoo República Dominicana módulo consulta RNC DGII autocompletar contribuyentes | 17 | [análisis](business-network/03-analisis-inicial.md) de Business Network: los sistemas que ya hay en RD y sus fuentes |
| [4](#búsqueda-4) | 13:44:54 | Ley 172-13 protección datos personales República Dominicana fuentes de acceso público bases de datos crediticias excepciones | 9 | [padrón](padron-rnc/README.md), sección 6.6; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md); [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network |
| [5](#búsqueda-5) | 13:45:13 | SAP Business Network supplier profile verification Discovery buyers find suppliers ANID tax ID D-U-N-S | 19 | [análisis](business-network/03-analisis-inicial.md) de Business Network: la competencia; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) |
| [6](#búsqueda-6) | 13:45:13 | BILL network businesses find vendors pay each other verified network members | 19 | [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) |
| [7](#búsqueda-7) | 13:45:14 | Coupa Supplier Portal free suppliers Coupa Verify tax ID validation business network | 19 | [análisis](business-network/03-analisis-inicial.md) de Business Network: la competencia, incluida la guía de UPS; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) |
| [8](#búsqueda-8) | 13:45:15 | Peppol Directory SMP SML participant lookup how it works business card visibility | 18 | [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) |
| [9](#búsqueda-9) | 13:45:24 | Xero to Xero invoices network send bills directly between Xero organisations how it works | 16 | [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) |
| [10](#búsqueda-10) | 13:45:24 | QuickBooks Business Network Intuit connect businesses find vendors customers network launch | 19 | [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) |
| [11](#búsqueda-11) | 13:45:25 | SUNAT padrón reducido RUC descarga diaria uso sistemas facturación consulta RUC local | 18 | [padrón](padron-rnc/README.md), sección 4 («Otros países hacen lo mismo»); [análisis](business-network/03-analisis-inicial.md) de Business Network (fila «Brasil y Perú») |
| [12](#búsqueda-12) | 13:45:25 | Receita Federal dados abertos CNPJ base completa download mensal ERP consulta CNPJ autocompletar BrasilAPI | 14 | [padrón](padron-rnc/README.md), sección 4 («Otros países hacen lo mismo»); [análisis](business-network/03-analisis-inicial.md) de Business Network (fila «Brasil y Perú») |
| [13](#búsqueda-13) | 13:45:26 | Alegra República Dominicana autocompletar RNC cliente razón social DGII facturación | 18 | No se cita: no confirmó que Alegra autocomplete el RNC ni la razón social |
| [14](#búsqueda-14) | 13:45:39 | DGII listado de contribuyentes autorizados facturadores electrónicos e-CF descarga listado | 18 | Contexto del [padrón](padron-rnc/README.md), sección 1 («Lo que no trae», punto 3). No se cita ninguna cifra |
| [15](#búsqueda-15) | 13:45:40 | datos.gob.do conjunto de datos RNC contribuyentes licencia datos abiertos República Dominicana | 13 | No se cita: no encontró un conjunto de datos del RNC en datos.gob.do ni su licencia |
| [16](#búsqueda-16) | 13:45:42 | Registro de Proveedores del Estado DGCP datos abiertos RNC proveedores descarga | 19 | [análisis](business-network/03-analisis-inicial.md) de Business Network: el Registro de Proveedores del Estado y su licencia ODbL |
| [17](#búsqueda-17) | 13:45:42 | Código Tributario Ley 11-92 artículo 47 reserva información DGII publicidad RNC razón social estado contribuyente | 16 | [padrón](padron-rnc/README.md), sección 6.6; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md); [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network |
| [18](#búsqueda-18) | 14:26:57 | DGII consulta RNC página web resultado "nombre comercial" "régimen de pagos" "administración local" facturador electrónico | 15 | [padrón](padron-rnc/README.md), sección 1 («Lo que no trae», punto 2) |
| [19](#búsqueda-19) | 14:26:57 | DGII_RNC.TXT columnas formato archivo RNC contribuyentes nombre comercial categoría | 17 | [padrón](padron-rnc/README.md), sección 1: no encontró el formato del TXT, que sale de la documentación de dgii-rnc |
| [20](#búsqueda-20) | 14:26:57 | API consulta RNC DGII República Dominicana MegaPlus campos nombre comercial estado régimen | 19 | [padrón](padron-rnc/README.md), sección 4 (servicios comerciales) |
| [21](#búsqueda-21) | 14:32:24 | DGII Resolución 25-2026 reutilizable datos | 15 | No se cita: los fragmentos no muestran qué permite la resolución |
| [22](#búsqueda-22) | 14:32:24 | DGII "Listados de Contribuyentes Obligados a Implementar Facturación Electrónica" | 19 | [padrón](padron-rnc/README.md), sección 3 (los plazos del NCF en papel) |
| [23](#búsqueda-23) | 14:32:25 | DGII "RNC Registrados" qué son diferencia "RNC Contribuyentes" inscripción | 18 | [padrón](padron-rnc/README.md), sección 1 («Lo que no trae», punto 1); [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md) |

---

## Búsqueda 1

**Consulta:** `DGII listado RNC contribuyentes descarga archivo zip actualizado diariamente`

**Hora:** 2026-12-20 13:44:49 UTC · **Enlaces:** 9 · **Dónde se usa:** [padrón](padron-rnc/README.md), secciones 1 (frescura), 6.4 (la advertencia del 403) y 10

**Resumen automático del buscador** (copia literal):

> The DGII publishes its taxpayer list as a ZIP file, but I found no source confirming that it is updated daily.
>
> - **Download link:** A DGII help-forum answer gives the file as https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip. The DGII portal's RNC page has a "Descargar listado de todos los RNC" option.
> - **Update frequency:** A DGII help-forum user says the download needs to be refreshed from time to time, and recently registered taxpayers sometimes are missing from the downloaded list. That suggests periodic refreshes, not a confirmed daily schedule.
> - **Format:** The list is offered as TXT or CSV inside the ZIP, per a third-party consultation site ("Descargar listado de todos los RNC (DGII): TXT CSV").
> - **Automated access:** One open-source PHP library notes that if the DGII responds with HTTP 403, you should download DGII_RNC.zip with a browser and load it manually. So scripted downloads may be blocked.
> - **Non-taxpayer registrants:** The DGII says the ZIP covers taxpayers only. Cédulas and RNCs of people registered without taxpayer status are not in the TXT and are available through a separate page.
>
> To confirm the update schedule, check the DGII's official help center or contact its virtual office (oficinavirtual@dgii.gov.do).

**Enlaces devueltos:**

1. [Listado RNC Contribuyentes](https://ayuda.dgii.gov.do/conversations/discusiones/listado-rnc-contribuyentes/676564256bc4e346ab00b470)
2. [Consultar NFC ➡️ Tutorial paso a paso 1, 2, 3 + DGII](https://blog.alegra.com/consultar-nfc-electronico-dgii)
3. [GitHub - DiomedesDominguez/RNCImporter: Prueba de concepto para importar los RNC directamente desde la DGII · GitHub](https://github.com/DiomedesDominguez/RNCImporter)
4. [nexconnect/dgii-consultas - Packagist.org](https://root.packagist.org/packages/nexconnect/dgii-consultas)
5. [Validar RNC DGII en lote: estado, razón social y régimen · Apify](https://apify.com/opendata-cr/dominican-rnc-validator)
6. [Web Services/EndPoint (API) consultar RNC/Cédula](https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221)
7. [RNC Registrados](https://ayuda.dgii.gov.do/conversations/discusiones/rnc-registrados/683b23e4c6fa945499f53514)
8. [Listado de empresa en Republica Dominicanan](https://ayuda.dgii.gov.do/conversations/discusiones/listado-de-empresa-en-republica-dominicanan/5f3c17cc8cd858ce87ab592f)
9. [Consulta de RNC](https://asesys.com.do/consulta-rnc)

---

## Búsqueda 2

**Consulta:** `api.digital.gob.do rnc API consulta OGTIC`

**Hora:** 2026-12-20 13:44:50 UTC · **Enlaces:** 9 · **Dónde se usa:** [padrón](padron-rnc/README.md), secciones 4, 6.1 y 10; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md); [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network

**Resumen automático del buscador** (copia literal):

> I didn't find any official documentation for an api.digital.gob.do RNC endpoint from OGTIC. The results point to a DGII-era endpoint that is reportedly down, plus third-party alternatives.
>
> - **The api.digital.gob.do endpoint appears inactive.** A DGII help-forum thread lists https://api.digital.gob.do/v1/contributors/%1/info/basic as a user's integration URL. DGII replied that dicha API no se encuentra en funcionamiento actualmente, and the user had been getting Internal Server Error responses.
> - **DGII has no public RNC API.** In another forum answer, DGII said no contamos con una API habilitada para la consulta de los datos básicos del Registro Nacional de Contribuyentes (RNC). It pointed to a daily-updated FTP que incluye un listado en Formato .TXT, and said access routes for an API would be announced later.
> - **Third-party APIs exist.** MegaPlus offers a JSON REST consultation service, with an endpoint at GET https://rnc.megaplus.com.do/api/consulta?rnc=131996035. Dominicana API lists GET/v1/dgii/rnc/{rnc} for RNC lookups. A third site, api-dgii.dominicantechnology.com, documents /api/v1/rnc/{rnc}. These are unofficial, and I didn't verify their reliability or terms.
> - **Dates matter.** The DGII forum posts are from 2023 to 2025, so their status may have changed. The DGII answers are the most authoritative source here, but I couldn't confirm the current state of the OGTIC-hosted endpoint from these results.

**Enlaces devueltos:**

1. [API Consulta RNC\\Cedula](https://ayuda.dgii.gov.do/conversations/discusiones/api-consulta-rnccedula/68a4e3057461a7771d2f7399)
2. [Web Services/EndPoint (API) consultar RNC/Cédula](https://ayuda.dgii.gov.do/conversations/discusiones/web-servicesendpoint-api-consultar-rnccdula/672a548fa8084764ff87d221)
3. [consulta cedula api](https://ayuda.dgii.gov.do/conversations/discusiones/consulta-cedula-api/643e13a62cb1aa58b1b1b54e)
4. [API para verificar RNC](https://ayuda.dgii.gov.do/conversations/discusiones/api-para-verificar-rnc/6581c265c99bc66ce07bed92)
5. [🚀 MegaPlus Lanza la API de Consulta de Datos DGII: MegaPlus API](https://ayuda.dgii.gov.do/conversations/discusiones/megaplus-lanza-la-api-de-consulta-de-datos-dgii-megaplus-api/690d3f8063b13c77ec4cf3e1)
6. [API De Consulta RNC DGII](https://api-dgii.dominicantechnology.com/)
7. [Conector nacional de datos abiertos — Futura IA RD™](https://ailatinafuture.com/futura-rd/conector-nacional)
8. [API DGII RNC / Cédula en Línea](https://rnc.megaplus.com.do/)
9. [Dominicana API — datos públicos dominicanos en JSON](https://dominicanaapi.com/)

---

## Búsqueda 3

**Consulta:** `Odoo República Dominicana módulo consulta RNC DGII autocompletar contribuyentes`

**Hora:** 2026-12-20 13:44:52 UTC · **Enlaces:** 17 · **Dónde se usa:** [análisis](business-network/03-analisis-inicial.md) de Business Network: los sistemas que ya hay en RD y sus fuentes

**Resumen automático del buscador** (copia literal):

> Los resultados no muestran un módulo actual y mantenido de consulta RNC para Odoo que autocomplete contactos con datos de la DGII. Lo más cercano es lo siguiente:
>
> - **rnc_validation (Odoo 9.0):** es el módulo que más se ajusta a la búsqueda. Valida el RNC o la cédula directamente contra la DGII y permite usar ese campo en los formularios de contactos. After pressing the create button, it will validate the fiscal identification through the official DGII's RNC/Cédula web form, after validation it will automatically create the fiscal entity with information gathered from the DGII's website. Al ser de la versión 9.0, probablemente no sea compatible con versiones recientes sin adaptación.
> - **pragmatic_ncf_validate (Odoo 14.0):** consulta al servicio de la DGII mediante web scraping, según su descripción. Realiza la consulta a travez del servicio que brinda la DGII mediante la tecnica de web scraping. Esto lo hace frágil si la DGII cambia su sitio.
> - **l10n_do_itbis_return (Odoo 18.0):** Compute ITBIS by rate, validate NCF and RNC, and build the DGII Formulario IT-1 figures. Valida la estructura del RNC y del NCF, pero los resultados no indican que consulte la base de la DGII para autocompletar datos.
> - **Módulos de facturación electrónica (e-CF):** los de GAE Digital, Nexprint y Grupo LDE para Odoo 17 y 19 se centran en emitir comprobantes, no en consultar contribuyentes. Tampoco aparece en los resultados una función de autocompletado de contactos con datos de la DGII.
>
> Para la versión que uses, conviene revisar el sitio de Odoo Apps buscando "RNC" o "DGII" filtrando por versión, o consultar a un implementador certificado en República Dominicana. Si se quiere desarrollar una solución propia, la DGII ofrece una consulta de RNC en su sitio y en su app móvil, pero los resultados no detallan una API para integrarla.

**Enlaces devueltos:**

1. [Dominican Republic](https://www.odoo.com/documentation/master/applications/finance/fiscal_localizations/dominican_republic.html)
2. [rnc validation](https://apps.odoo.com/apps/modules/9.0/rnc_validation)
3. [l10n do ecf](https://apps.odoo.com/apps/modules/17.0/l10n_do_ecf)
4. [nexprint l10n do ecf](https://apps.odoo.com/apps/modules/17.0/nexprint_l10n_do_ecf)
5. [nexprint l10n do accounting](https://apps.odoo.com/apps/modules/18.0/nexprint_l10n_do_accounting)
6. [nexprint l10n do accounting](https://apps.odoo.com/apps/modules/17.0/nexprint_l10n_do_accounting)
7. [RNC/Cedula Validation RD](https://apps.openerp.com/apps/modules/9.0/rnc_validation)
8. [Documentos para el usuario](https://www.odoo.com/documentation/20.0/es/search.html)
9. [Documentos para el usuario](https://www.odoo.com/documentation/20.0/es/developer/reference/upgrades.html)
10. [l10n do ncf lde](https://apps.odoo.com/apps/modules/19.0/l10n_do_ncf_lde)
11. [GRUPO MRD SRL](https://finex.odoo.com/en/website/info)
12. [Ir al contenido](https://www.odoo.com/es/partners/infinity-services-14144664)
13. [l10n do itbis return](https://apps.odoo.com/apps/modules/18.0/l10n_do_itbis_return)
14. [pragmatic ncf validate](https://apps.odoo.com/apps/modules/14.0/pragmatic_ncf_validate)
15. [partner autocomplete](https://www.odoo.com/documentation/user/13.0/es/crm/optimize/partner_autocomplete.html)
16. [App Movil](https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/App-Movil.pdf)
17. [Documentación para los usuarios](https://www.odoo.com/documentation/20.0/es_419/developer/reference/upgrades.html)

---

## Búsqueda 4

**Consulta:** `Ley 172-13 protección datos personales República Dominicana fuentes de acceso público bases de datos crediticias excepciones`

**Hora:** 2026-12-20 13:44:54 UTC · **Enlaces:** 9 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 6.6; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md); [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network

**Resumen automático del buscador** (copia literal):

> Los resultados confirman el marco general de la Ley 172-13, aunque no detallan en profundidad las excepciones específicas de los burós de crédito.
>
> - **Excepción por fuentes públicas:** El artículo 27 permite tratar y ceder datos sin consentimiento cuando provienen de fuentes de acceso público, o cuando se recaban para funciones del Estado o por obligación legal (No será necesario el consentimiento para el tratamiento y la cesión de datos cuando: 1. Se obtengan de fuentes de acceso público. 2. Se recaben para el ejercicio de funciones propias de los poderes del Estado o en virtud de una obligación legal.)
>
> - **Qué se considera fuente pública:** El artículo 45 define como fuentes de acceso público los repertorios telefónicos y las listas de profesionales con datos limitados, además de boletines oficiales y medios de comunicación (Tienen la consideración de fuentes de acceso público los repertorios telefónicos en los términos previstos por su normativa específica y las listas de personas pertenecientes a grupos de profesionales que contengan únicamente los datos de nombre, título, profesión, actividad, grado académico, dirección e indicación de su pertenencia al grupo. Asimismo, tienen el carácter de fuentes de acceso público, boletines oficiales y los medios de comunicación.). Una nueva edición de una fuente pública conserva ese carácter (Las fuentes de acceso al público que se editen en forma de libro u otro soporte físico o en formato electrónico no pierden el carácter de fuente accesible con la nueva edición que se publique.).
>
> - **Límite para datos adicionales:** Según el artículo 44, incluir datos adicionales en estas fuentes requiere el consentimiento del interesado, revocable en cualquier momento (ver La inclusión de datos adicionales por las entidades responsables del mantenimiento de dichas fuentes requerirá el consentimiento del interesado, que podrá ser revocado en cualquier momento.).
>
> - **Burós de crédito:** La ley regula expresamente la información crediticia. Los titulares pueden pedir a la Sociedad de Información Crediticia su historial o reporte de crédito (Los titulares de datos tendrán el derecho de solicitar a la Sociedad de Información Crediticia (SIC) su historial crediticio o reporte de crédito.). Además, existen prohibiciones sobre qué informaciones pueden incluirse en reportes de crédito (Incluir en los reportes de crédito cualquiera de las informaciones prohibidas, según el texto anotado de ADESS), pero las fuentes consultadas no detallan esas prohibiciones.
>
> - **Excepciones a derechos de acceso y rectificación:** El artículo 26 permite a los responsables de bancos de datos oficiales negar acceso, rectificación o supresión mediante resolución judicial, por razones de seguridad nacional, orden público o derechos de terceros (Mediante resolución judicial los responsables o usuarios de bancos de datos oficiales pueden denegar el acceso, rectificación o la supresión en función de la protección de la seguridad nacional, del orden y la seguridad pública, o de la protección de los derechos e intereses de terceros.). Ese artículo se refiere a bancos oficiales, no a los burós privados.
>
> **Limitación:** Las fuentes son textos de la ley y resúmenes jurídicos. No encontré análisis que confirme si la excepción de fuentes públicas aplica a los burós de crédito, ni la lista completa de informaciones prohibidas en reportes crediticios. Para eso conviene revisar el texto íntegro de la ley, sus artículos sobre Sociedades de Información Crediticia y la jurisprudencia o criterios de la Superintendencia de Bancos.

**Enlaces devueltos:**

1. [Ley 172-13, sobre Protección de Datos de Carácter Personal, de 13 de diciembre de 2013 - Diccionario panshipánico del español jurídico - RAE](https://dpej.rae.es/eli/do/l/2013/12/13/172)
2. [(PDF) Ley 172-13 sobre protección de datos personales de la República Dominicana (Ley anotada)](https://www.researchgate.net/publication/368638012_Ley_172-13_sobre_proteccion_de_datos_personales_de_la_Republica_Dominicana_Ley_anotada)
3. [-44- \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_](https://migracion.gob.do/wp-content/uploads/2019/10/Ley-172-13-sobre-proteccion-de-datos-personales-de-fecha-13-de-diciembre-de-2013.pdf)
4. [Gobernacionlaaltagracia](https://gobernacionlaaltagracia.gob.do/transparencia/wp-content/uploads/2024/05/Ley-172-13.pdf)
5. [One](https://www.one.gob.do/media/u5ohmfyp/ley-172-13.pdf)
6. [Ley No. 172-13 que tiene por objeto la protección integral de los datos](https://old.ogtic.gob.do/wp-content/uploads/2025/02/Ley172-13-sobre-proteccion-de-Datos-Personales.pdf)
7. [-44- Angela Pozo](https://odac.gob.do/transparencia/index.php/marco-legal-de-transparencia/leyes?download=46%3Aley-172-13)
8. [Ley 172-2013 sobre protección de datos personales — Sanchez & Salegna](https://www.sys.do/es/legislacion/data-personal)
9. [-44- \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_](https://transparencia.adess.gob.do/storage/documents/bab5c54bb195/Ley%20172-13%20sobre%20Protecci%C3%B3n%20de%20Datos%20Personales,%20de%20fecha%2013%20de%20diciembre%20de%202013..pdf)

---

## Búsqueda 5

**Consulta:** `SAP Business Network supplier profile verification Discovery buyers find suppliers ANID tax ID D-U-N-S`

**Hora:** 2026-12-20 13:45:13 UTC · **Enlaces:** 19 · **Dónde se usa:** [análisis](business-network/03-analisis-inicial.md) de Business Network: la competencia; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)

**Resumen automático del buscador** (copia literal):

> I ran one search. The results cover supplier discoverability, identifiers, and tax verification, but none of them describes a single end-to-end "profile verification" process for Discovery.
>
> - **Discoverability:** A known KBA describes a supplier who can't be found by DUNS or ANID when the "do not expose my company in search results" option is checked, even when buyers search with those identifiers. Buyers searching from their account to set up a trading relationship could not find the supplier, even after trying ANID or DUNS number. That setting is the first thing to check if a supplier is missing from search.
> - **Identifiers:** SAP's privacy statement lists the company data SBN holds, including DUNS-number, tax ID number, company bank data and ANID. It also notes that depending on the visibility choices selected by you or your company, your username(s), phone number(s), and email addresses and other profile information may be visible to other users of SBN.
> - **Tax ID verification:** A KBA on tax enforcement says if the Tax ID or VAT ID information is missing, the account will be suspended. The Tax ID/VAT ID should be entered as mandatory information both in the Company Profile and in Additional Entities.
> - **Buyer lookup:** One FAQ explains that buyers can find a supplier's ANID and administrator contact by opening the supplier's extended profile from the buyer account. Another KBA covers the case where a trading partner doesn't have the ANID the buyer expects.
> - **Legacy D-U-N-S data:** SAP has deprecated the D-U-N-S integration in the Marketing tab of the supplier profile. That integration had let buyers confidently choose new suppliers based on their credit risk scores.
> - **Third-party checks:** A partner app, PartnerVerifAI, checks D-U-N-S, tax ID, and foreign-asset screening during supplier onboarding. This is a partner add-on, not core SBN verification.
>
> The results don't clearly say whether SBN itself runs an automated "verified" badge on supplier profiles. Discovery is described as a matchmaking solution that connects you with reliable, diverse, qualified, and sustainability-driven suppliers, but the sources don't explain how verification works there. The SAP support pages for the specific KBAs would be the next place to confirm.

**Enlaces devueltos:**

1. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3172768)
2. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3756852)
3. [Centralize supplier onboarding with robust validation and enhanced third-party integration](https://www.sap.com/sk/products/technology-platform/partners/s3g-integrators-inc-dba-kyyte-partnerverifai.html)
4. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3514630)
5. [SAP Business Network for Procurement](https://www.sap.com/cz/products/business-network/procurement.html)
6. [Centralize supplier onboarding with robust validation and enhanced third-party integration](https://www.sap.com/canada-fr/products/technology-platform/partners/s3g-integrators-inc-dba-kyyte-partnerverifai.html)
7. [SAP Business Network for Procurement](https://www.sap.com/products/business-network/procurement.html)
8. [What is SAP Business Network Discovery?](https://www.sap.com/india/products/business-network/find-suppliers.html)
9. [What is SAP Business Network Discovery?](https://www.sap.com/mena/products/business-network/find-suppliers.html)
10. [SAP Business Network for Procurement](https://www.sap.com/canada/products/business-network/procurement.html)
11. [Find qualified suppliers faster with SAP Business Network Discovery](https://www.sap.com/documents/2026/06/f6bf5930-597f-0010-bca6-c68f7e60039b.html)
12. [SAP Business Network Discovery](https://www.sap.com/uk/products/business-network/find-suppliers.html)
13. [Javascript must be enabled for the correct page display](https://www.sap.com/documents/2025/01/aebcaf6f-f17e-0010-bca6-c68f7e60039b.html)
14. [sap business network privacy statement english v5 2024](https://assets.cdn.sap.com/agreements/sap-business-network/nps/sap-business-network-privacy-statement-english-v5-2024.pdf)
15. [SAP Business Network Discovery](https://www.sap.com/products/business-network/find-suppliers.html)
16. [FAQ KB0399684](https://support.ariba.com/item/view/KB0399684)
17. [support.ariba.com](https://support.ariba.com/item/view/213065)
18. [KBA KB0393714](https://support.ariba.com/item/view/KB0393714)
19. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3756207)

---

## Búsqueda 6

**Consulta:** `BILL network businesses find vendors pay each other verified network members`

**Hora:** 2026-12-20 13:45:13 UTC · **Enlaces:** 19 · **Dónde se usa:** [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)

**Resumen automático del buscador** (copia literal):

> The BILL Network is a directory of businesses that pay and get paid electronically through BILL, and the search results describe three main ways to find and connect with counterparties.
>
> - **Finding businesses:** Users can search by business name, adding a zip code if results are too broad. Each Bill.com account has its own unique payment network id, which will need to be obtained from the business to be connected with. Some companies set their profiles to private, in which case you'd need their Payment Network ID to connect. If you're unable to find your customer/vendor using the search, they may have their profile visibility set to private. Contact your customer/vendor and provide them your Payment Network ID to connect.
> - **Verified national vendors:** This is a separate directory of large billers such as telecom, utility, bank, and retail companies. These organizations are not required to accept an invite before they are CONNECTED in the BILL Network to be paid electronically. Searching requires an account number, and sometimes a zip code, to connect.
> - **Automatic matching:** BILL compares your vendor list against its verified business pool. BILL compares your vendors and customers with a pool of verified businesses already using Bill.com, and lets you know when a potential match is found. That 2017 figure is old, so the current pool size is likely larger.
>
> On the payment side, vendors on the BILL Network are verified, and vendors don't need to provide written authorization or documents for ACH payments. Connected vendors also manage their own bank details, and paying vendors over the network protects you from business email compromise, the leading cause of payments fraud. BILL's marketing claims over 5 million members pay and get paid through the BILL network. Treat that as a company-reported figure, since the results don't include an independent count.

**Enlaces devueltos:**

1. [Leverage the BILL network for your business payments](https://bill.com/product/network-payments)
2. [BILL network](https://developer.bill.com/docs/bill-network)
3. [BILL Network](https://developer.bill.com/docs/bill-network-get-started)
4. [BILL Network](https://developer.bill.com/docs/understanding-the-bill-network)
5. [BILL network](https://developer.bill.com/docs/network-operations)
6. [BILL Network](https://developer.bill.com/v2/docs/network-operations)
7. [network rules](https://bill.com/legal/network-rules)
8. [support.wf.bill.com](https://support.wf.bill.com/hc/en-us/articles/360043338611)
9. [Private and Connected Vendors with BILL](https://webfiles-sc1.blackbaud.com/files/support/helpfiles/fe/content/fe-payment-assistant-bill-network.html)
10. [360007380631 Search for a business in the BILL Network](https://vendorpayhelp.bill.com/hc/en-us/articles/360007380631-Search-for-a-business-in-the-BILL-Network)
11. [Set up and manage the network](https://vendorpayhelp.bill.com/hc/en-us/articles/360007363971)
12. [Set up and manage the network](https://cashflow360.bill.com/hc/en-us/articles/360001465191)
13. [now pay instantly billcom paypal](https://www.bill.com/blog/now-pay-instantly-billcom-paypal/)
14. [Vendor Setup and Management for Payment Automation](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_0604082046.html)
15. [support.bill.com](https://support.bill.com/hc/en-us/articles/204379055)
16. [developer.bill.com](https://developer.bill.com/reference/search)
17. [BILL terminology](https://developer.bill.com/docs/bill-terminology)
18. [203293639 Connection Recommendations](https://support.bill.com/hc/en-us/articles/203293639-Connection-Recommendations)
19. [Connect with a vendor in the BILL Network](https://developer.bill.com/docs/connecting-with-a-bill-network-vendor)

---

## Búsqueda 7

**Consulta:** `Coupa Supplier Portal free suppliers Coupa Verify tax ID validation business network`

**Hora:** 2026-12-20 13:45:14 UTC · **Enlaces:** 19 · **Dónde se usa:** [análisis](business-network/03-analisis-inicial.md) de Business Network: la competencia, incluida la guía de UPS; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)

**Resumen automático del buscador** (copia literal):

> The search supports the free-portal part of your question, but it doesn't describe any "Coupa Verify" tax ID validation feature. The closest match is "Coupa Verified," a paid tier.
>
> **Free portal:** Coupa's own docs say creating an account in the Coupa Supplier Portal is completely free and allows suppliers to interact with buyers all over the world. A help page adds that a free, standard CSP account allows unlimited customer connections and transactions.
>
> **Paid tier:** Coupa Verified is an optional, premium subscription for suppliers using the Coupa Supplier Portal (CSP) that boosts your visibility, credibility and trust with buyers. The docs say that Verified suppliers benefit from higher search rankings. A separate paid tier, Coupa Advanced, adds features such as a REST API, and can be tried free for 30 days.
>
> **Tax ID requirements:** Tax registration is mandatory, not optional. Coupa states that working with the Coupa Supplier Portal (CSP) requires tax registration. The Tax ID format depends on country. For the US, the docs describe TIN (companies), EIN (individuals - preferred), and say not to provide an SSN. Suppliers without a Tax ID can select the I do not have a Tax ID checkbox and provide a reason.
>
> **Customer-side caution:** UPS's supplier training guide, which is Coupa-sourced, says that UPS does not recommend paying for Coupa verification. It also notes that suppliers can create and update their profiles using Coupa's free services.
>
> **Gap:** I found no source describing automated Tax ID validation (for example, checking a number against government records) in the Coupa Supplier Portal. Coupa's supplier page mentions built-in validation checks for invoices, but it doesn't say whether those include Tax ID verification. If you need that detail, check Coupa's documentation or contact supplier@coupa.com.

**Enlaces devueltos:**

1. [Supplier Network Business Offerings](https://supplier.coupa.com/verified/verified-faqs/)
2. [Supplier Network Frequently Asked Questions](https://www.coupa.com/supplier/faq/)
3. [Supplier Network Frequently Asked Questions](https://www.coupa.com/?p=79248)
4. [Coupa Verified](https://docs.coupa.com/en/supplier-documentation/for-suppliers/getting-started-with-the-coupa-supplier-portal/get-started-with-the-csp/programs-for-you/coupa-verified)
5. [FAQ Aug25 Final.docx](https://supplier.coupa.com/app/uploads/2025/08/FAQ_Aug25_Final.docx.pdf)
6. [UPS CSP%20Getting%20Started%20Supplier%20Training%20Guide R37s.11.2023a](https://about.ups.com/content/dam/upsstories/assets/supplier-documents/training/united-states/UPS-CSP%20Getting%20Started%20Supplier%20Training%20Guide-R37s.11.2023a.pdf)
7. [• Last edited on: 22 August 2025](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/get-started-with-the-csp/programs-for-you/coupa-verified)
8. [Programs for You](https://docs.coupa.com/en/supplier-documentation/coupa-for-suppliers/announcements-and-general-information/programs-for-you)
9. [www.atlassian.com](https://www.atlassian.com/company/contact/suppliers/register)
10. [Coupa for Suppliers Glossary](https://docs.coupa.com/en/supplier-documentation/coupa-for-suppliers/coupa-for-suppliers-glossary)
11. [Coupa Suppliers](https://www.coupa.com/supplier)
12. [Additional Coupa Supplier Portal Help Resources](https://docs.coupa.com/en/supplier-documentation/coupa-for-suppliers/the-coupa-supplier-portal-or-csp/additional-coupa-supplier-portal-help-resources)
13. [• Published on: 02 August 2024](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/set-up-the-csp/financial-setup/tax-registration)
14. [Coupa Supplier Portal Registration and Login](https://docs.coupa.com/supplier-documentation/coupa-for-suppliers/the-coupa-supplier-portal-or-csp/coupa-supplier-portal-registration-and-login)
15. [programs for you](https://compass.coupa.com/en-us/products/product-documentation/supplier-resources/for-suppliers/coupa-supplier-portal/get-started-with-the-csp/programs-for-you)
16. [How to become Verified?](https://docs.coupa.com/en/supplier-documentation/for-suppliers/getting-started-with-the-coupa-supplier-portal/get-started-with-the-csp/programs-for-you/coupa-verified/how-to-become-verified)
17. [coupa training portal](https://www.cbre.com/about-us/suppliers/coupa-training-portal)
18. [Precision Matching on the Coupa Supplier Portal](https://docs.coupa.com/en/supplier-documentation/coupa-for-suppliers/the-coupa-supplier-portal-or-csp/features-and-processes-in-the-coupa-supplier-portal/sourcing/precision-matching-on-the-coupa-supplier-portal)
19. [Tax Registration](https://docs.coupa.com/en/supplier-documentation/for-suppliers/getting-started-with-the-coupa-supplier-portal/set-up-the-csp/financial-setup/tax-registration)

---

## Búsqueda 8

**Consulta:** `Peppol Directory SMP SML participant lookup how it works business card visibility`

**Hora:** 2026-12-20 13:45:15 UTC · **Enlaces:** 18 · **Dónde se usa:** [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)

**Resumen automático del buscador** (copia literal):

> Here's a summary of the results. The sources are mostly technical docs, third-party tools, and a few vendor pages, so the details below are cross-checked where possible.
>
> **Two-step lookup.** Resolving a Peppol participant involves the SML and the SMP. One source describes the identifier being resolved through DNS in the production SML, and the participant's SMP then being queried through DNS. A separate Odoo module describes resolving the SML DNS name from the identifier and then querying the participant's ServiceGroup at the SMP. The module resolves the SML DNS name, queries the participant's SMP ServiceGroup, and records whether the participant is registered.
>
> **What the Directory adds.** The Directory is a separate index. It holds the business card, which is the Directory's representation of a participant's published data. A Business Card is the PEPPOL Directory representation of a participant's data to be published. A public business card can show details such as the registered name and country, according to one third-party tool's description.
>
> **Business card visibility depends on the SMP and the Access Point.** Publication is voluntary. The OpenPeppol docs state that currently the publication of Peppol participant information in an SMP happens on a voluntary basis. One third-party tool says that the Peppol Directory only lists participants whose Access Point publishes a "business card". A company can technically be reachable on Peppol without appearing in the Directory. The SMP provider's guidance also says each service group may have zero or one business card, and the card is linked to the participant ID.
>
> **Directory indexing.** The Directory's indexer reads from the SML and then queries each SMP directly for the service metadata and any business cards. The Directory itself holds no card unless an SMP has published one.
>
> **Not-found does not mean unreachable.** A missing Directory entry does not prove a participant can't receive documents. Lookups should check the SML/SMP, not rely only on the Directory. The official OpenPeppol Peppol Lookup Service is designed to verify whether a Peppol participant is currently published on the Network.
>
> **Sources:** OpenPeppol Directory SMP provider guidance (2016), the Peppol EDN Directory spec (v1.1.1), the Peppol Directory REST API docs, and the Peppol Lookup Service page. Two third-party tools (Apify and Odoo) also describe the lookup flow. I did not verify those tools' claims against the official specs.

**Enlaces devueltos:**

1. [PEPPOL EDN Directory 1.1 2018 07 17](https://docs.peppol.eu/edelivery/directory/PEPPOL-EDN-Directory-1.1-2018-07-17.pdf)
2. [PEPPOL EDN Directory 1.1.1 2020 10 15](https://directory.PEPPOL.eu/files/PEPPOL-EDN-Directory-1.1.1-2020-10-15.pdf)
3. [OpenPEPPOL Directory for SMP providers 2016 12 05](https://directory.PEPPOL.eu/files/OpenPEPPOL%20Directory%20for%20SMP%20providers%202016-12-05.pdf)
4. [Peppol Participant Lookup – Reachability Monitor](https://apify.com/lwsdjfls/peppol-participant-monitor)
5. [phoss directory](https://github.com/phax/phoss-directory)
6. [basware singapore e invoice industry workshop jul 2018](https://imda.gov.sg/-/media/imda/files/industry-development/infrastructure/technology/nationwide-e-invoicing-framework/basware-singapore-e-invoice-industry-workshop-jul-2018.pdf)
7. [ICT Transport SML Service Specification 101](https://docs.peppol.eu/edelivery/sml/ICT-Transport-SML_Service_Specification-101.pdf)
8. [menuitem docs introduction](https://directory.peppol.eu/public/locale-en_US/menuitem-docs-introduction)
9. [peppol commons](https://github.com/phax/peppol-commons)
10. [identifying australian businesses on the peppol network](https://www.ato.gov.au/businesses-and-organisations/einvoicing/about-peppol/identifying-australian-businesses-on-the-peppol-network)
11. [Peppol Directory Lookup — company records and document types avatar](https://apify.com/fetchlab/peppol-lookup)
12. [REST API documentation](https://directory.peppol.eu/public/menuitem-docs-rest-api)
13. [openpeppol.atlassian.net](https://openpeppol.atlassian.net/wiki/download/attachments/90505299/PEPPOL+Directory+Vienna+Meeting+09.05.17.pdf?version=1)
14. [peppol smp directory sync](https://apps.odoo.com/apps/modules/19.0/peppol_smp_directory_sync)
15. [ICT Transport SMP Service Specification 110](https://docs.peppol.eu/edelivery/smp/ICT-Transport-SMP_Service_Specification-110.pdf)
16. [Peppol Lookup Service](https://peppol.org/tools-support/peppol-lookup-service/)
17. [11.45 12.30%20PEPPOL%20Directory](https://openpeppol.github.io/documentation/General%20Assembly/GA2016/11.45-12.30%20PEPPOL%20Directory.pdf)
18. [Peppol Lookup Service is now available](https://peppol.org/peppol-lookup-service-is-now-available/)

---

## Búsqueda 9

**Consulta:** `Xero to Xero invoices network send bills directly between Xero organisations how it works`

**Hora:** 2026-12-20 13:45:24 UTC · **Enlaces:** 16 · **Dónde se usa:** [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)

**Resumen automático del buscador** (copia literal):

> The results describe a Xero-to-Xero feature built around a per-organisation network key, though most of the sources are user forum posts and a third-party help page rather than official Xero documentation.
>
> **How it works:** Each Xero organisation has a unique and private Xero Network Key. A customer or supplier shares their key with you, and you add it to their contact record before sending. Organisations holding your key cannot log in to or view your organisation's data. Once the link is set up, an approved sales invoice appears as a draft bill in the customer's Xero, and a bill sent to a supplier appears there as a draft sales invoice ().
>
> **Recent changes:** Users reported that the send option was dropped from the New Invoicing screen, which replaced Classic Invoicing. Xero said it is currently not possible to send an invoice via the Xero to Xero network key directly from new invoicing. The workaround was to send from the Awaiting Payments list (). One forum post, dated July 2026, says the feature is now live to all organisations including Singapore. I could not confirm that against an official Xero page, so treat it as unverified.
>
> **Caveats:** Users also reported that repeating invoices did not reliably send through the network (), and that e-invoicing via Peppol can take hours to reach a recipient's draft bills (). For current steps, check Xero's own help centre, since the feature has changed more than once.

**Enlaces devueltos:**

1. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/939198/suggestions/47768777?page=3)
2. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=3)
3. [how can i send invoices from xero to another xero](https://support.standardledger.co/knowledge/how-can-i-send-invoices-from-xero-to-another-xero)
4. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network)
5. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/939198-for-small-businesses/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=4)
6. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/939198-for-small-businesses/suggestions/47768777-xero-to-xero?page=1)
7. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/939198-for-small-businesses/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=3)
8. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/939198/suggestions/47768777?page=4)
9. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=2)
10. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=4)
11. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/939198/suggestions/47768777)
12. [xero integration](https://zoho.com/uk/billing/help/integrations/xero-integration.html)
13. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=5)
14. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=8)
15. [New invoicing - Option to use Xero Network](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47768777-new-invoicing-option-to-use-xero-network?page=7)
16. [Get 90% off your plan for your first 3 months\*](https://www.xero.com/ph/accountant-bookkeeper-guides/what-is-e-invoicing/)

---

## Búsqueda 10

**Consulta:** `QuickBooks Business Network Intuit connect businesses find vendors customers network launch`

**Hora:** 2026-12-20 13:45:24 UTC · **Enlaces:** 19 · **Dónde se usa:** [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network; [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)

**Resumen automático del buscador** (copia literal):

> The search turned up consistent information on what the QuickBooks Business Network is and how it works, though the sources give only partial detail on its launch timing.
>
> **What it is:** The network is a directory that lets QuickBooks Online users find and connect with their customers and vendors. It is a secure platform that connects your business directly with customers and vendors to streamline invoicing and bill payments. Once connected, you can send invoices and receive bills directly in QuickBooks, and only once you have connected with your customers or vendors in the network, can you send invoices or receive bills directly in QuickBooks.
>
> **How connecting works:** You search for a business by company name and send an invitation. After you send or accept a QuickBooks Business Network invitation, your customer-facing contact information is shown to your customers or vendors. Businesses can also keep their contact details current, since any future updates customers or vendors make to their customer-facing contact information will automatically update across their network connections.
>
> **Launch and availability:** The service was first introduced as a new offering for QuickBooks Online customers; a March 2022 QuickBooks blog post describes it that way. Intuit expanded availability of the Intuit QuickBooks Business Network to millions of small and mid-market businesses in the U.S. on January 17, 2023. Note that the sources differ on the exact timeline, and the 2023 date refers to the expansion rather than the original launch.
>
> **Limits:**
> - Accounts payable automation is not available for Easy Start customers, per Accounts Payable automation is not available for Easy Start customers.
> - You can only view and connect with members in your geography, according to You may only view and connect with other QuickBooks Business Network members located in your geography.
> - Business information is provided by QuickBooks Online customers and is not independently verified or endorsed by Intuit.
> - Using the network for spam or marketing is prohibited under Intuit's terms of service.

**Enlaces devueltos:**

1. [SUMMER SAVINGS](https://quickbooks.intuit.com/r/quickbooks-online/quickbooks-business-network/)
2. [SUMMER SAVINGS](https://quickbooks.intuit.com/r/press-releases/business-network-automate-payments/)
3. [Everything you need to know about the QuickBooks Business Network](https://quickbooks.intuit.com/ca/resources/news/quickbooks-business-network/)
4. [Intuit QuickBooks Business Network to Accelerate and Automate B2B Payments for Millions of U.S. Businesses](https://investors.intuit.com/news-events/press-releases/detail/86/intuit-quickbooks-business-network-to-accelerate-and-automate-b2b-payments-for-millions-of-u-s-businesses)
5. [Connect with contacts in the QuickBooks Business Network](https://quickbooks.intuit.com/learn-support/en-us/help-article/business-profile/connect-contacts-quickbooks-business-network/L2rORanT7_US_en_US)
6. [Learn about the QuickBooks Business Network](https://quickbooks.intuit.com/learn-support/en-us/help-article/vendor-management/learn-quickbooks-business-network/L8RZ42iRj_US_en_US)
7. [Learn about the QuickBooks Business Network](https://quickbooks.intuit.com/learn-support/en-ca/supplier-management/learn-about-the-quickbooks-business-network/01/1100958)
8. [2023 01 17 Intuit QuickBooks Business Network to Accelerate 86](https://investors.intuit.com/_assets/_f5ca1cedc35cda23061eaaf967db371f/intuit/news/2023-01-17_Intuit_QuickBooks_Business_Network_to_Accelerate_86.pdf)
9. [Understand how the QuickBooks Business Network works](https://quickbooks.intuit.com/learn-support/en-ca/supplier-management/learn-about-the-quickbooks-business-network/00/1100958)
10. [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-ca/help-article/supplier-management/learn-quickbooks-business-network/L8RZ42iRj_CA_en_CA)
11. [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-us/help-article/business-profile/manage-connections-visibility-quickbooks-business/L220rRy7D_US_en_US)
12. [Intuit Inc Expands Availability of the Intuit Quickbooks Business Network to Millions of Small and 42756605](https://marketscreener.com/quote/stock/INTUIT-INC-23277275/news/Intuit-Inc-Expands-Availability-of-the-Intuit-Quickbooks-Business-Network-to-Millions-of-Small-and-42756605)
13. [www.businesswire.com](https://www.businesswire.com/news/home/20230117005140/en)
14. [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-ca/help-article/business-profile/manage-connections-visibility-quickbooks-business/L220rRy7D_CA_en_CA)
15. [Intuit expands QuickBooks Business Network](https://www.accountingtoday.com/news/intuit-expands-quickbooks-business-network-to-millions)
16. [QuickBooks Blog](https://quickbooks.intuit.com/r/quickbooks-online/whats-new-in-quickbooks-online-march-2022)
17. [Intuit (INTU) Ups Quickbooks Business Network's Availability](https://www.nasdaq.com/articles/intuit-intu-ups-quickbooks-business-networks-availability)
18. [QuickBooks Business Network: A Quick Overview](https://www.dancingnumbers.com/quickbooks-business-network/)
19. [www.cpapracticeadvisor.com](https://www.cpapracticeadvisor.com/?p=48932)

---

## Búsqueda 11

**Consulta:** `SUNAT padrón reducido RUC descarga diaria uso sistemas facturación consulta RUC local`

**Hora:** 2026-12-20 13:45:25 UTC · **Enlaces:** 18 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 4 («Otros países hacen lo mismo»); [análisis](business-network/03-analisis-inicial.md) de Business Network (fila «Brasil y Perú»)

**Resumen automático del buscador** (copia literal):

> Los resultados cubren el contenido del padrón reducido, pero no dicen nada sobre la frecuencia de descarga diaria ni sobre las condiciones de uso para sistemas de facturación, así que esos puntos quedan sin confirmar.
>
> - **Qué es:** SUNAT lo describe como el padrón del RUC con información reducida. Es el Padrón del Registro Único de Contribuyentes, pero con información reducida.
> - **Contenido:** incluye un listado general de RUC con campos como nombre o razón social, estado del contribuyente, condición de domicilio, ubigeo y domicilio fiscal (Nombre o Razón Social, Estado del contribuyente, Condición de domicilio, Ubigeo, Domicilio fiscal), y un listado aparte de direcciones de locales anexos por RUC.
> - **Descarga:** SUNAT indica el enlace de descarga en su portal de orientación (http://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html). Un repositorio de GitHub señala que el archivo tiene más de 11 millones de registros, aunque es un proyecto de terceros y no una fuente oficial.
> - **Uso práctico:** un ejemplo en GitHub muestra que el archivo descomprimido es un TXT de gran tamaño, y que consultar un RUC directamente en ese archivo resulta lento. Los usuarios comentan que cargarlo en una base de datos SQL es más eficiente. Es una observación de usuarios, no una recomendación oficial.
> - **Consulta alternativa:** para verificar un RUC puntual, SUNAT remite a la opción "Consulta de RUC" de su portal.
>
> Para confirmar la frecuencia de actualización del padrón y las condiciones de uso en sistemas de facturación, habría que revisar la página oficial del padrón reducido en orientacion.sunat.gob.pe o la normativa vigente de SUNAT.

**Enlaces devueltos:**

1. [Padrón reducido del RUC - Para descarga](https://orientacion.sunat.gob.pe/padron-reducido-del-ruc-para-descarga-0)
2. [Padrón reducido del RUC - Para descarga](https://orientacion.sunat.gob.pe/node/685)
3. [Padrón reducido del RUC - Para descarga](https://orientacion.sunat.gob.pe/node/810)
4. [Padrón reducido del RUC - Para descarga](https://orientacion.sunat.gob.pe/padron-reducido-del-ruc-para-descarga)
5. [01. Padrón reducido del RUC - SEE SOL](https://orientacion.sunat.gob.pe/node/616)
6. [sunat padron ruc](https://github.com/jorgechavez6816/sunat_padron_ruc)
7. [Pasar al contenido principal](https://orientacion.sunat.gob.pe/padron-reducido-del-ruc)
8. [Pasar al contenido principal](https://orientacion.sunat.gob.pe/padron-reducido-del-ruc-see-sol)
9. [Pasar al contenido principal](https://orientacion.sunat.gob.pe/node/2085)
10. [Last active](https://gist.github.com/giansalex/7f98a378265902672324469ccbc67b46)
11. [SUPERINTENDENCIA NACIONAL DE ADUANAS Y DE ADMINISTRACIÓN TRIBUTARIA](https://www.sunat.gob.pe/padronesnotificaciones/notificaciones/BajaOficio/noHabido/lima/2026/enero/lima-n.html)
12. [orientacion.sunat.gob.pe](https://orientacion.sunat.gob.pe/sites/default/files/inline-files/Ficha%20RUC.pdf)
13. [Pasar al contenido principal](https://orientacion.sunat.gob.pe/3226-10-descarga-del-pvs)
14. [sunat.gob.pe](https://www.sunat.gob.pe/legislacion/superin/2004/210-2004.pdf)
15. [Obtener ficha RUC electrónica](https://www.gob.pe/7475)
16. [aviso ti 031125](https://www.sunat.gob.pe/mensajes/noviembre/2025/aviso-ti-031125.html)
17. [Pasar al contenido principal](https://orientacion.sunat.gob.pe/pdt-descarga-empresas-0)
18. [ficha ruc](https://orientacion.sunat.gob.pe/sites/default/files/inline-files/ficha_ruc.pdf)

---

## Búsqueda 12

**Consulta:** `Receita Federal dados abertos CNPJ base completa download mensal ERP consulta CNPJ autocompletar BrasilAPI`

**Hora:** 2026-12-20 13:45:25 UTC · **Enlaces:** 14 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 4 («Otros países hacen lo mismo»); [análisis](business-network/03-analisis-inicial.md) de Business Network (fila «Brasil y Perú»)

**Resumen automático del buscador** (copia literal):

> Não encontrei nos resultados nada sobre autocompletar em ERP nem sobre a BrasilAPI, então o resumo cobre só a parte da base de dados.
>
> - **Repositório oficial:** A Receita Federal publica os dados abertos do CNPJ no Repositório de Dados Abertos da RFB, e a página foi atualizada pela última vez em agosto de 2025 segundo o próprio portal (Repositório de recursos (arquivos) dos conjuntos de dados abertos da RFB para download).
> - **Frequência:** Os arquivos são mensais. Um repositório no GitHub indica que os dados passaram a ser disponibilizados mês a mês no diretório dados_abertos_cnpj do site dadosabertos.rfb.gov.br. Outra fonte aponta que os dados são disponibilizados mensalmente também no dados.gov.br.
> - **Formato:** Desde 2021 o layout mudou. Um projeto em Python observa que a partir de março de 2021, a Receita Federal mudou completamente a forma de disponibilizar os dados públicos do CNPJ, o que quebrou ferramentas antigas. Os arquivos são CSV compactados, e o layout oficial está em PDF.
> - **Ferramentas de conversão:** Há scripts open source que baixam os zips e os convertem para SQLite, PostgreSQL ou MySQL. Um deles diz que é recomendável utilizar um gerenciador de downloads, pois o siste da receita cai com muita frequência e é lento, o que vale considerar para a automação mensal.
> - **API oficial:** O Conecta gov.br (SERPRO/RFB) oferece consulta de CNPJ por API, mas o acesso é restrito a órgãos públicos federais e estaduais, o que pode não servir para um ERP privado.
>
> Para a parte de BrasilAPI e autocompletar, seria preciso uma nova busca.

**Enlaces devueltos:**

1. [agora os dados da receita estao disponiveis mês a mês acessando https://dadosabertos.rfb.gov.br/CNPJ/dados\_abertos\_cnpj/](https://github.com/jonathands/dados-abertos-receita-cnpj)
2. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/dados?b_start%3Aint=120)
3. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/dados?b_start%3Aint=30)
4. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/dados-abertos/creditos-ativos)
5. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/dados?b_start%3Aint=0)
6. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/dados-abertos/receitadata)
7. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/dados)
8. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/programas-e-atividades/painel-receita)
9. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj/codigos-cnpj.zip/view)
10. [rfb cnpj](https://github.com/faio/rfb-cnpj)
11. [Ir para o Conteúdo 1 Ir para a Página Inicial 2 Ir para o menu de Navegação 3 Ir para a Busca 4 Ir para o Mapa do site 5](https://www.gov.br/receitafederal/dados?b_start%3Aint=300)
12. [Cadastros de Empresas / APIS em Destaque](https://www.gov.br/conecta/catalogo/apis/consulta-cnpj)
13. [CNPJ full](https://github.com/fabioserpa/CNPJ-full)
14. [cnpj sqlite](https://github.com/rictom/cnpj-sqlite)

---

## Búsqueda 13

**Consulta:** `Alegra República Dominicana autocompletar RNC cliente razón social DGII facturación`

**Hora:** 2026-12-20 13:45:26 UTC · **Enlaces:** 18 · **Dónde se usa:** No se cita: no confirmó que Alegra autocomplete el RNC ni la razón social

**Resumen automático del buscador** (copia literal):

> The search didn't turn up any source describing an Alegra feature that autocompletes a client's RNC or razón social from DGII data. The results cover Alegra's e-CF compliance and the DGII's RNC rules, so this feature is unconfirmed.
>
> What the results do support:
>
> - **RNC lookup:** Siempre Al Día describes a DGII-style lookup where you enter the full RNC or the exact taxpayer name, and the result shows the official registered name ([index 3-6, 3-7](https://siemprealdia.co/republica-dominicana/impuestos/que-es-rnc/)). That is a manual lookup guide, not an Alegra integration.
> - **Data accuracy:** Alegra's onboarding guide says the business's fiscal data (RNC, razón social, legal representative) should be checked against the DGII before enabling e-CF ([index 1-4](https://blog.alegra.com/republica-dominicana/onboarding-de-facturacion-electronica-en-rd/)). It also flags outdated razón social or RNC records as a problem to fix first ([index 1-6](https://blog.alegra.com/republica-dominicana/onboarding-de-facturacion-electronica-en-rd/)).
> - **Legal framework:** Law 32-23 governs e-CF invoicing, and Decree 587-24 is its operational regulation ([index 9-4](https://blog.alegra.com/republica-dominicana/sistemas-de-facturacion/)). Alegra's own marketing says it is DGII-certified for e-CF issuance ([index 16-1](https://blog.alegra.com/republica-dominicana/como-consultar-un-comprobante-fiscal/)).
> - **Invoice requirements:** Mandatory invoice fields include the issuer's RNC and razón social ([index 4-6, 4-7](https://blog.alegra.com/republica-dominicana/tipos-de-facturas-en-republica-dominicana-dgii/)). The results don't mention client-side fields.
>
> To confirm whether Alegra autocompletes client RNC and razón social, check Alegra's official RD help center or product documentation, or test it in a trial account. The DGII's own RNC consultation tool would be the authoritative source for the registered name.

**Enlaces devueltos:**

1. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/onboarding-de-facturacion-electronica-en-rd/)
2. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/contabilidad-inteligente/)
3. [¿Qué es el RNC? Todo sobre el Registro Nacional de Contribuyentes en República Dominicana](https://siemprealdia.co/republica-dominicana/impuestos/que-es-rnc/)
4. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/tipos-de-facturas-en-republica-dominicana-dgii/)
5. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/requisitos-para-factura-electronica/)
6. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/facturacion-electronica-en-republica-dominicana/)
7. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/6%20Guia%20Facturacion%20Electronica.pdf)
8. [¿Cómo automatizar la contabilización de facturas e-CF en República Dominicana?](https://siemprealdia.co/republica-dominicana/contabilidad/automatizar-la-contabilizacion-de-facturas/)
9. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/sistemas-de-facturacion/)
10. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/habilitarse-como-facturador-electronico/)
11. [DOM Guia de facturacion electronica e CF y Ley 32 23 DGII para empresas en RD](https://blog.alegra.com/republica-dominicana/wp-content/uploads/sites/12/2026/04/DOM_Guia-de-facturacion-electronica-e-CF-y-Ley-32-23-DGII-para-empresas-en-RD.pdf)
12. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/gestion-multiempresa-rd/)
13. [¿Cuál es el mejor software para emitir factura electrónica si gestionas múltiples clientes ante la DGII?](https://siemprealdia.co/republica-dominicana/impuestos/software-para-emitir-factura-electronica/)
14. [Captura automática de facturas con IA: ¿Cómo dejar de digitar?](https://siemprealdia.co/republica-dominicana/impuestos/captura-automatica-de-facturas-con-ia-como-dejar-de-digitar/)
15. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/inteligencia-artificial-republica-dominicana/)
16. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/como-consultar-un-comprobante-fiscal/)
17. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/certificados-digitales-gratuitos-dgii/)
18. [IA y la facturación electrónica en República Dominicana: Cómo el contador moderno puede optimizar el e-CF](https://siemprealdia.co/republica-dominicana/impuestos/ia-y-la-facturacion-electronica-en-republica-dominicana/)

---

## Búsqueda 14

**Consulta:** `DGII listado de contribuyentes autorizados facturadores electrónicos e-CF descarga listado`

**Hora:** 2026-12-20 13:45:39 UTC · **Enlaces:** 18 · **Dónde se usa:** Contexto del [padrón](padron-rnc/README.md), sección 1 («Lo que no trae», punto 3). No se cita ninguna cifra

**Resumen automático del buscador** (copia literal):

> El buscador no devolvió un enlace directo de descarga del listado completo de facturadores autorizados. Lo que sí encontré apunta a varias páginas oficiales de la DGII:
>
> - **Listado de contribuyentes y cronogramas:** La DGII tiene una página de listados de contribuyentes obligados a implementar facturación electrónica, con el cronograma de Grandes Contribuyentes Nacionales.
> - **Proveedores y emisores autorizados:** Una guía de la DGII para contribuyentes menciona un apartado sobre dónde puedo consultar el listado de Proveedores de Servicios de Facturación Electrónica y Emisores Autorizados. Es probable que la descarga esté ahí, pero no pude verificar la ruta exacta.
> - **Cifras recientes:** Una nota de la DGII indica que se encuentran autorizados más de 80 mil contribuyentes como emisores electrónicos y que hay un total de 190 proveedores autorizados. La fecha de esa nota no aparece en el resultado.
> - **Fuente antigua:** Un artículo de El Día señala que la lista de proveedores autorizados se encuentra disponible en el portal web DGII, pero es anterior y su cifra de proveedores ya no es la actual.
>
> Recomiendo entrar a dgii.gov.do, buscar la sección de Facturación Electrónica y revisar el apartado de listados de proveedores y emisores autorizados. Si necesitas el archivo exacto, conviene confirmar el enlace directamente en el portal, porque no lo pude verificar en los resultados.

**Enlaces devueltos:**

1. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2024/11-24.pdf)
2. [Guia Basica Proveedor de Servicios de Facturacion Electronica](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/Guia-Basica-Proveedor-de-Servicios-de-Facturacion-Electronica.pdf)
3. [TRA Facturacion Aut. Utilizar Facturador Gratuito](https://dgii.gov.do/servicios/Documents/Facturacion/TRA-Facturacion-Aut.-Utilizar-Facturador-Gratuito.pdf)
4. [dgii.gov.do](https://dgii.gov.do/servicios/Catlogos%20completos/Facturacion.pdf)
5. [Solicitud Usuario Administrador de e CF](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Instructivos%20sobre%20Facturaci%C3%B3n%20Electr%C3%B3nica/Solicitud%20Usuario%20Administrador%20de%20e-CF.pdf)
6. [Instructivo Facturador Gratuito de FE](https://www.dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Facturador%20Gratuito/Instructivo-Facturador-Gratuito-de-FE.pdf)
7. [TRA Facturacion Emisor Electronico](https://dgii.gov.do/servicios/Documents/Facturacion/TRA-Facturacion-Emisor-Electronico.pdf)
8. [DGII logra la recepción de más de 2,000 millones de Comprobantes Fiscales Electrónicos](https://dgii.gov.do/noticias/Paginas/DGII-logra-recepcion-mas-2000-millones-Comprobantes-Fiscales-Electronicos.aspx)
9. [Listados de Contribuyentes Obligados a Implementar Facturación Electrónica](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Listados-contribuyentes-obligados-implementar-facturacion-electronica.aspx)
10. [Instructivo Facturador Gratuito de FE](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Instructivos%20sobre%20Facturaci%C3%B3n%20Electr%C3%B3nica/Instructivo-Facturador-Gratuito-de-FE.pdf)
11. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/6%20Guia%20Facturacion%20Electronica.pdf)
12. [Proceso Certificacion para ser Proveedor de Servicios eCF](https://www.dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Documentaciones%20Proceso%20de%20Certificaci%C3%B3n%20FE/Proceso%20Certificacion%20para%20ser%20Proveedor%20de%20Servicios%20eCF.pdf)
13. [Preguntas Técnicas e CF](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Preguntas%20frecuentes/T%C3%A9cnicas/Preguntas%20T%C3%A9cnicas%20e-CF.pdf)
14. [Preguntas Frecuentes Concurso Pide Factura Electr%C3%B3nica Gana](https://www.dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Concurso%20FE/Preguntas-Frecuentes-Concurso-Pide-Factura-Electr%C3%B3nica-Gana.pdf)
15. [DGII otorgará plazo factura electrónica](https://eldia.com.do/dgii-otorgara-plazo-factura-electronica/)
16. [Preguntas frecuentes Nuevos Contribuyentes](https://dgii.gov.do/contribuyentesRegistrados/personaFisica/Documents/Preguntas-frecuentes-Nuevos-Contribuyentes.pdf)
17. [Descripcion tecnica de facturacion electronica](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Descripcion-tecnica-de-facturacion-electronica.pdf)
18. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/FacturacionElectronicaRD.pdf)

---

## Búsqueda 15

**Consulta:** `datos.gob.do conjunto de datos RNC contribuyentes licencia datos abiertos República Dominicana`

**Hora:** 2026-12-20 13:45:40 UTC · **Enlaces:** 13 · **Dónde se usa:** No se cita: no encontró un conjunto de datos del RNC en datos.gob.do ni su licencia

**Resumen automático del buscador** (copia literal):

> No result confirmed that datos.gob.do publishes an RNC taxpayer dataset or under what license. The search turned up only indirect material.
>
> - **Portal and DGII presence:** datos.gob.do is described as the official open data portal of the Dominican government, where public bodies publish datasets in open formats. Datos.gob.do es el portal oficial de datos abiertos del gobierno de la República Dominicana. The DGII (tax authority) has a profile there.
> - **DGII datasets:** The DGII open data page lists statistical datasets on tax collection, withholding on salaries, and the vehicle fleet. No RNC or taxpayer-registry dataset appeared in the snippets.
> - **What the RNC is:** DGII issues a permanent identifier per registrant. Impuestos Internos asigna dos tipos de RNC: RNC de Contribuyentes y RNC de Registrados.
> - **Access requests:** A DGII access-to-information log shows approved requests for taxpayer lists, such as holders of a liquor-related license. These are one-off responses, not an open dataset.
> - **License terms:** I found nothing on the license attached to any RNC data. Check the dataset page on datos.gob.do directly, or the DGII open data page, for the exact license and whether a registry extract exists.

**Enlaces devueltos:**

1. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/datosAbiertos)
2. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/datosAbiertos/Paginas/default.aspx)
3. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/otrosCasosUrgencia/Paginas/ProveedorUnico2025.aspx)
4. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/otrosCasosUrgencia/Paginas/BienesServicios2023.aspx)
5. [PLANILLA DE CONSULTA SOLICITUDES DE INFORMACION JULIO SEPTIEMBRE 2025](https://dgii.gov.do/transparencia/Oai/planillaConsulta/Documents/2025/PLANILLA%20DE%20CONSULTA%20SOLICITUDES%20DE%20INFORMACION%20JULIO-SEPTIEMBRE%202025.pdf)
6. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/licitacionPublica/Paginas/LPN-2024.aspx)
7. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/otrosCasosUrgencia/Paginas/ProveedorUnico2020.aspx)
8. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/licitacionPublica/Paginas/LPN-2019.aspx)
9. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/licitacionPublica/Paginas/LPN-2022.aspx)
10. [Revista del Registro Nacional de Contribuyentes (1)](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Revista%20del%20Registro%20Nacional%20de%20Contribuyentes%20%281%29.pdf)
11. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/licitacionPublica/Paginas/LPN-2020.aspx)
12. [Revista del Registro Nacional de Contribuyentes](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Revista%20del%20Registro%20Nacional%20de%20Contribuyentes.pdf)
13. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/otrosCasosUrgencia/Paginas/ProveedorUnico2022.aspx)

---

## Búsqueda 16

**Consulta:** `Registro de Proveedores del Estado DGCP datos abiertos RNC proveedores descarga`

**Hora:** 2026-12-20 13:45:42 UTC · **Enlaces:** 19 · **Dónde se usa:** [análisis](business-network/03-analisis-inicial.md) de Business Network: el Registro de Proveedores del Estado y su licencia ODbL

**Resumen automático del buscador** (copia literal):

> The search found the DGCP open data portal and related RPE documentation, but no page that confirms a direct RPE download file.
>
> - **Portal and license:** The Open Contracting Partnership's listing for the Dominican DGCP points to an API at dgcp.gob.do/datos-abiertos/api/, with the data reportedly refreshed monthly and released under the ODbL license (Último recibido: Jan 19, 2026 (updated monthly)).
> - **Update frequency conflicts:** A Google Docs guide describes the data as updated quarterly, extracted from the transactional portal and the state supplier registry, and converted to OCDS 1.1 (Nuestros datos son actualizados de manera trimestral). The same guide lists an RPE dataset and a women-owned-business catalog among the portal's datasets (Registro de Proveedores del Estado). Check the portal for the current schedule.
> - **Bulk downloads:** That guide points to dgcp.gob.do/tablas/ for bulk downloads, including an annual ZIP of OCDS data as CSV tables. It is unclear whether the RPE supplier list itself is in that bulk set or only the procurement data.
> - **RNC field:** The RPE records include the taxpayer RNC. A DGCP draft resolution says the registry lists the number and date of registration, the last update, the business name, and the Registro Nacional de Contribuyente (RNC) number or identity document. This suggests the RNC is a key identifier for matching suppliers.
> - **Recent change:** DGCP issued a new RPE regulation, Reglamento núm. DGCP-SNCP-01-2026. It may affect how supplier data is structured or published, so check it if you rely on field definitions.
>
> Next step: open dgcp.gob.do/datos-abiertos/ and dgcp.gob.do/tablas/ to confirm whether an RPE file with RNC is downloadable and in what format.

**Enlaces devueltos:**

1. [Доминиканская Республика: Dirección General de Contrataciones Públicas (DGCP)](https://data.open-contracting.org/ru/publication/22)
2. [borrador requisitos registro de proveedor del estado](https://www.dgcp.gob.do/transparencia/documentos/borrador-requisitos-registro-de-proveedor-del-estado.pdf)
3. [docs.google.com](https://docs.google.com/document/d/1bbZqatPHqE8Xh72AymoxMRZmpiRxo_VxWgXpbY0dmmc/export?format=pdf)
4. [Formulario act](https://www.dgcp.gob.do/wp-content/uploads/servicios/Formulario-act.pdf)
5. [Formulario Solicitud2](https://www.dgcp.gob.do/wp-content/uploads/servicios/Formulario-Solicitud2.pdf)
6. [Propuesta de Resolucion sobre el Registro de Proveedores del Estado RPE Consulta Publica](https://www.dgcp.gob.do/transparencia/documentos/Propuesta-de-Resolucion-sobre-el-Registro-de-Proveedores-del-Estado-RPE-Consulta-Publica.pdf)
7. [instructivo para la actualizacion de rpe en linea](https://www.dgcp.gob.do/wp-content/uploads/2022/04/instructivo-para-la-actualizacion-de-rpe-en-linea.pdf)
8. [Res. num PNP 04 2022 RPE](https://www.dgcp.gob.do/transparencia/documentos/base_legal_institucional/Res.%20num%20PNP-04-2022%20RPE.pdf)
9. [Datos Abiertos](https://www.gub.uy/agencia-reguladora-compras-estatales/datos-y-estadisticas/datos-abiertos)
10. [Resolución Núm. PNP-xx-2022 sobre Requisitos de Inscripción en el Registro de Proveedores](https://consultaspublicas.dgcp.gob.do/wp-content/uploads/2022/04/borrador_resolucion_rpe_vf-1.pdf)
11. [Dirección del Registro Nacional de Proveedores (RNP)](https://www.gob.pe/9917)
12. [inscripcion actualizacion en el registro de proveedores](https://www.dgcp.gob.do/wp-content/uploads/servicios/inscripcion-actualizacion-en-el-registro-de-proveedores.pdf)
13. [campusvirtual.dgcp.gob.do](https://campusvirtual.dgcp.gob.do/mod/resource/view.php?id=8810)
14. [manual tecnico proveedores](https://dgcp.gob.do/wp-content/uploads/page/manual-tecnico-proveedores.pdf)
15. [Cuadro Comentarios Consulta Pública Resolución Sobre RPE OAI 15.8.2023...](https://www.dgcp.gob.do/transparencia/documentos/Cuadro%20Comentarios%20Consulta%20P%C3%BAblica%20Resoluci%C3%B3n%20Sobre%20RPE%20-%20OAI%2015.8.2023....pdf)
16. [Formulario vinculacion](https://www.dgcp.gob.do/wp-content/uploads/servicios/Formulario-vinculacion.pdf)
17. [diariolibre.com](https://diariolibre.com/economia/negocios/2025/05/15/actualizan-constancia-de-proveedores-del-estado/3113622)
18. [Resolución nº 08-2023 de Dirección General de Contrataciones Públicas, 01-07-2024](https://do.vlex.com/vid/resolucion-n-08-2023-1038377347)
19. [DGCP emite reglamento del Registro de Proveedores del Estado para simplificar trámites y fortalecer la transparencia](https://presidencia.gob.do/noticias/dgcp-emite-reglamento-del-registro-de-proveedores-del-estado-para-simplificar-tramites-y)

---

## Búsqueda 17

**Consulta:** `Código Tributario Ley 11-92 artículo 47 reserva información DGII publicidad RNC razón social estado contribuyente`

**Hora:** 2026-12-20 13:45:42 UTC · **Enlaces:** 16 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 6.6; [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md); [cambios](business-network/02-cambios-y-justificacion.md) y [análisis](business-network/03-analisis-inicial.md) de Business Network

**Resumen automático del buscador** (copia literal):

> La búsqueda confirma que el artículo 47 del Código Tributario (Ley 11-92) establece un deber de reserva, pero no encontré el texto que diga si el RNC, la razón social o el estado del contribuyente son públicos.
>
> - **Deber de reserva:** Una guía de la DGII sobre excepciones y limitaciones de la Ley 200-04 indica que el artículo 47 impone a la DGII un deber de reserva sobre las declaraciones e informaciones tributarias, con excepciones limitadas. Entre ellas están las solicitudes de un contribuyente sobre impuestos pagados por otros que operan en su mismo mercado, y las órdenes judiciales (Este Deber de Reserva tiene solamente las siguientes excepciones).
> - **Base normativa:** Una resolución de la DGII de 2026 recuerda que el Código Tributario establece en sus artículos 47 y 56 el deber de reserva (el Código Tributario (Ley 11-92) establece en sus artículos 47 y 56 el deber de reserva). Una nota de la misma DGII indica que el artículo 47 fue modificado por la Ley 147-00 (índice 6-6 y 6-7).
> - **Acceso a la información:** Una guía de la DGII sobre el derecho de acceso a la información pública trata los requisitos formales de las solicitudes conforme a la Ley 200-04, pero no aborda los datos del RNC.
>
> No encontré fuentes sobre si la consulta pública del RNC (razón social, estado, actividad) está permitida por la DGII ni sobre cómo se conjuga con el artículo 47. Para responder eso haría falta el texto íntegro del artículo 47 tal como quedó tras la Ley 147-00, o una resolución de la DGII sobre consultas del RNC.

**Enlaces devueltos:**

1. [GUIAEXCEPCIONESYLIMITACIONESLEY200 04](https://dgii.gov.do/transparencia/Oai/Documents/GUIAEXCEPCIONESYLIMITACIONESLEY200-04.pdf)
2. [Resolucion 25 2026 Reutilizable](https://dgii.gov.do/transparencia/marcoLegal/Documents/Reglamentos%20y%20Resoluciones/Resolucion-25-2026-Reutilizable.pdf)
3. [dgii.gov.do](https://dgii.gov.do/legislacion/codigoTributario/Cdigo%20Tributario/Titulo1.pdf)
4. [INDICE DE INFORMACIONES DISPONIBLES ENERO 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20ENERO%202026.pdf)
5. [dgii.gov.do](https://dgii.gov.do/servicios/Catlogos%20completos/OtrasSolicitudes.pdf)
6. [14 GuiaLibreAccesoInformacionPublica](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/Otros/Documents/14-GuiaLibreAccesoInformacionPublica.pdf)
7. [INDICE DE INFORMACION DISPONIBLES FEBRERO](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2022/INDICE%20DE%20INFORMACION%20DISPONIBLES%20-FEBRERO.pdf)
8. [INDICE DE INFORMACIONES DISPONIBLES NOVIEMBRE 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20NOVIEMBRE%202026.pdf)
9. [INDICE DE INFORMACIONES DISPONIBLES MAYO 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20MAYO%202026.pdf)
10. [INDICE DE INFORMACIONES DISPONIBLES JUNIO 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20JUNIO%202026.pdf)
11. [ley227 06](https://dgii.gov.do/sobreNosotros/leyesOrganicas/Documents/ley227-06.pdf)
12. [Proyecto de Ley que modifica el Titulo I del Codigo Tributario](https://dgii.gov.do/publicacionesOficiales/Otras%20Publicaciones/2022/Proyecto_de_Ley_que_modifica_el_Titulo_I_del_Codigo_Tributario.pdf)
13. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/revistaContribuye/1Contribuye/RevistaContribuyeEd1.pdf)
14. [dgii.gov.do](https://dgii.gov.do/transparencia/marcoLegal/Documents/Reglamentos%20y%20Resoluciones/47-2025.pdf)
15. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/baseLegal/Paginas/default.aspx)
16. [226 06 autonomia dga](https://www.aduanas.gob.do/media/wbwhmiuk/226-06_autonomia_dga.pdf)

---

## Búsqueda 18

**Consulta:** `DGII consulta RNC página web resultado "nombre comercial" "régimen de pagos" "administración local" facturador electrónico`

**Hora:** 2026-12-20 14:26:57 UTC · **Enlaces:** 15 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 1 («Lo que no trae», punto 2)

**Resumen automático del buscador** (copia literal):

> Los resultados confirman que la consulta RNC de la DGII muestra los campos que buscabas, aunque ninguno habla específicamente de la condición de facturador electrónico.
>
> - **Campos del resultado:** Según la guía de la DGII, la consulta sirve para nombre comercial, categoría, régimen de pago, estado, actividad económica y administración local. Se puede buscar por "RNC/Cédula" o "Nombre/Razón Social".
> - **Tipo de consulta:** Un medio especializado indica que la búsqueda de contribuyentes registrados solicita el RNC o cédula y muestra datos como nombre, estado, tipo, RNC/cédula y actividad. Esta fuente no es la DGII, así que conviene verificarla en el portal oficial.
> - **Régimen de pago:** Una fuente de terceros explica que el campo muestra Régimen Ordinario o el Régimen Simplificado de Tributación (RST), que aplica a contribuyentes menores. Es una referencia secundaria.
> - **Búsqueda alternativa:** Si la búsqueda por nombre no devuelve resultados, la propia DGII indica que está disponible un Listado de todos los RNC.
> - **Costo:** La DGII establece que la consulta del RNC es un servicio gratuito y la respuesta se obtiene inmediatamente a través de la plataforma.
>
> No encontré información en estos resultados sobre cómo verificar si un contribuyente es facturador electrónico. Para eso habría que buscar en el portal de la DGII o en sus avisos sobre facturación electrónica.

**Enlaces devueltos:**

1. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20contribuyente.pdf)
2. [Consultar RNC: cómo buscar una empresa o persona en la DGII](https://revistamercado.do/money-invest/daily-news/consulta-rnc-2026-como-verificar-en-la-dgii-si-una-empresa-o-persona-esta-registrada/)
3. [dgii.gov.do](https://dgii.gov.do/servicios/Catlogos%20completos/RNC.pdf)
4. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Instructivo%20Solicitud%20de%20RNC%20de%20Sociedades%20Comerciales%20a%20trav%C3%A9s%20de%20la%20Oficina%20Virtual.pdf)
5. [Paso a paso consulta RNC Registrados](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20Registrados.pdf)
6. [Saltar al contenido principal](https://lookuptax.com/docs/es/como-verificar/verificacion-rnc-republica-dominicana)
7. [Impuestos, Qué debo saber MIPYMES](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/Otros/Documents/Impuestos,%20Qu%C3%A9%20debo%20saber%20MIPYMES.pdf)
8. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/otros/Documents/ComoIniciarunNegocio.pdf)
9. [Como formalizar tu negocio](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Como-formalizar-tu-negocio.pdf)
10. [11 Instructivo Consulta Actividades Económicas](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/11-Instructivo%20Consulta%20Actividades%20Econ%C3%B3micas.pdf)
11. [Actualizacion modificacion registro](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Actualizacion-modificacion-registro.pdf)
12. [mejoramiento procesos registro mercantil](https://webarchive.library.unt.edu/eot2008/20081109053455/http:/www.usaid.gov/dr/docs/resources/estudios_apoyo_cafta_rd/mejoramiento_procesos_registro_mercantil.pdf)
13. [www.dgii.gov.do](https://www.dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2021/23-21.pdf)
14. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Instructivo%20modificaci%C3%B3n%20RNC%20por%20la%20OFV.pdf)
15. [dgii.gov.do](https://dgii.gov.do/servicios/catlogos%20completos/certificaciones.pdf)

---

## Búsqueda 19

**Consulta:** `DGII_RNC.TXT columnas formato archivo RNC contribuyentes nombre comercial categoría`

**Hora:** 2026-12-20 14:26:57 UTC · **Enlaces:** 17 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 1: no encontró el formato del TXT, que sale de la documentación de dgii-rnc

**Resumen automático del buscador** (copia literal):

> La búsqueda no encontró la especificación de columnas de **DGII_RNC.TXT**. Los resultados sólo tratan el RNC en general y la consulta en línea.
>
> - **Qué es el RNC:** Es el Registro Nacional de Contribuyentes que asigna una secuencia numérica única y permanente de identificación al momento de su inscripción.
> - **Tipos de RNC:** Impuestos Internos asigna dos tipos de números de RNC: Registrados y Contribuyentes.
> - **Campos de la consulta web:** Una guía de la DGII para la consulta de "RNC Contribuyentes" muestra campos como nombre comercial y categoría, junto con régimen de pago, estado, actividad económica y administración local en la sección "RNC Contribuyentes" podrá consultar aquellas personas físicas o jurídicas que realizan una o. Esto describe la consulta en pantalla, no el orden ni la longitud de las columnas del TXT.
>
> Para el formato exacto del archivo, conviene buscar en la Biblioteca Virtual de la DGII el listado de "Catálogos" o "Datos abiertos RNC", o revisar directamente la página de descargas de dgii.gov.do. Si quieres, puedo hacer una búsqueda más específica sobre esos catálogos.

**Enlaces devueltos:**

1. [Conoce el RNC](https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Conoce-el-RNC.pdf)
2. [Activar el modo de accesibilidad](https://dgii.gov.do/herramientas/formularios/formatoEnvioDatos)
3. [dgii.gov.do](https://dgii.gov.do/servicios/Catlogos%20completos/RNC.pdf)
4. [TRA RNC Incorporacion RNC Pers Fisicas](https://dgii.gov.do/servicios/Documents/RNC/TRA-RNC-Incorporacion-RNC-Pers-Fisicas.pdf)
5. [TRA Inscripcion RNC Registrados](https://dgii.gov.do/servicios/Documents/RNC/TRA-Inscripcion-RNC-Registrados.pdf)
6. [Activar el modo de accesibilidad](https://www.dgii.gov.do/herramientas/formularios/formatoEnvioDatos/Paginas/default.aspx)
7. [9 Instructivo Herramienta de Pre validacion de Envio de Datos](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/formatoEnvioDatos/Documents/9-Instructivo-Herramienta-de-Pre-validacion-de-Envio-de-Datos.pdf)
8. [Revista del Registro Nacional de Contribuyentes](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Revista%20del%20Registro%20Nacional%20de%20Contribuyentes.pdf)
9. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20contribuyente.pdf)
10. [Revista del Registro Nacional de Contribuyentes (1)](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Revista%20del%20Registro%20Nacional%20de%20Contribuyentes%20%281%29.pdf)
11. [www.dgii.gov.do](https://www.dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2021/23-21.pdf)
12. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/otros/Documents/ComoIniciarunNegocio.pdf)
13. [Guia 2 (RNC)](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/GuiasContribuyente/Registro%20y%20Modificacion%20RNC/Guia%202%20-%20%28RNC%29.pdf)
14. [norma06 14](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/norma06-14.pdf)
15. [Norma07 18](https://www.dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma07-18.pdf)
16. [4 LlenadoyEnvioFormato606](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/formatoEnvioDatos/Documents/4-LlenadoyEnvioFormato606.pdf)
17. [Registro al RNC](https://dgii.gov.do/cicloContribuyente/registroRNC/)

---

## Búsqueda 20

**Consulta:** `API consulta RNC DGII República Dominicana MegaPlus campos nombre comercial estado régimen`

**Hora:** 2026-12-20 14:26:57 UTC · **Enlaces:** 19 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 4 (servicios comerciales)

**Resumen automático del buscador** (copia literal):

> The search didn't turn up any official DGII API or documentation for MegaPlus. What it did find falls into three groups.
>
> **Official DGII lookups:** The DGII's online RNC consultation has two parts. One covers taxpayers (RNC Contribuyentes) and the other covers registered entities (RNC Registrados). The registered-entity lookup asks for the RNC or cédula and shows data such as name, status, type, and activity. The DGII says the RNC lookup is free and returns results immediately through the platform. The DGII also says that when searching by RNC or cédula, the number must be entered without dashes. The results don't mention trade name or tax regime fields for the official lookup, so those would need confirming on the portal.
>
> **Third-party wrappers (unofficial):** Several community tools scrape or wrap the DGII site. One is a .NET library, ConsultasDgii, which runs RNC, cédula, NCF and e-NCF queries against the DGII website. Another is a PHP package for checking the status of a taxpayer's RNC in the Dominican Republic. A commercial Apify actor returns the legal name, the trade name, and the RNC or cédula. A sample record from a different Apify actor includes fields for name, trade name, a regime field (shown as "regimen_pagos"), and status. The sample is labeled as an example, so the field names aren't confirmed. Since these are unofficial, their reliability and terms of use are unverified.
>
> **Bulk data:** The DGII publishes a downloadable RNC dataset. A Python package, dgii-rnc, pulls from the DGII's RNC zip file and works with Polars and Selenium.
>
> **Gaps:** Nothing in these results mentions MegaPlus, and I found no official documentation for an API with the trade name or regime fields you asked about. If you need an official integration, check the DGII portal directly or contact the DGII.

**Enlaces devueltos:**

1. [github.com](https://github.com/wrobirson/ConsultasDgii)
2. [ronaldmirabal / consultas-dgii-rnc](https://packagist.org/packages/ronaldmirabal/consultas-dgii-rnc)
3. [Dominican RNC / Tax ID Lookup 🇩🇴 (DGII)](https://apify.com/edmartinez/dominican-rnc-lookup)
4. [dgii rnc](https://pypi.org/project/dgii-rnc)
5. [República Dominicana · RNC](https://lookuptax.com/validate/dominican-republic/rnc)
6. [Descripcion tecnica de facturacion electronica](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Descripcion-tecnica-de-facturacion-electronica.pdf)
7. [Dominican Republic Rnc Cedula Lookup](https://apify.com/databridge-api/dominican-republic-rnc-cedula-lookup?fpr=data)
8. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/Paginas/Relacion-consultas-publicas.aspx)
9. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/proyectosProgramas/proyectoBID-MH-DGII/consultorias/Paginas/empresasConsultoras.aspx)
10. [Consultar RNC: cómo buscar una empresa o persona en la DGII](https://revistamercado.do/money-invest/daily-news/consulta-rnc-2026-como-verificar-en-la-dgii-si-una-empresa-o-persona-esta-registrada/)
11. [Activar el modo de accesibilidad](https://dgii.gov.do/herramientas/consultas/Paginas/Recursos-Reconsideracion.aspx)
12. [7/30/2026 2:46:32 PM](https://dgii.gov.do/OFV/RegistroNacionalContribuyentes/Solicitudes/Consulta/ConsultaSeguimiento.aspx)
13. [Descripcion Tecnica Servicios DGII](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Descripcion%20Tecnica%20Servicios%20DGII.pdf)
14. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/proyectosProgramas/proyectoBidDgii/consultorias/Paginas/Empresas-Consultoras.aspx)
15. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/proyectosProgramas/proyectoBidDgii/consultorias/Paginas/Consultor%C3%ADas-Individuales.aspx)
16. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/otrosCasosUrgencia/Paginas/BienesServicios2023.aspx)
17. [Memoria Institucional 2023](https://dgii.gov.do/transparencia/planEstrategico/memoriasInstitucionales/Documents/Memoria%20Institucional%202023.pdf)
18. [Activar el modo de accesibilidad](https://www.dgii.gov.do/legislacion/prevencionLavado/enlacesInteres)
19. [Paso a paso consulta RNC Registrados](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20Registrados.pdf)

---

## Búsqueda 21

**Consulta:** `DGII Resolución 25-2026 reutilizable datos`

**Hora:** 2026-12-20 14:32:24 UTC · **Enlaces:** 15 · **Dónde se usa:** No se cita: los fragmentos no muestran qué permite la resolución

**Resumen automático del buscador** (copia literal):

> The search turned up the resolution itself, but only in fragments, so I can't confirm its reuse provisions.
>
> - **The document:** The DGII PDF for Resolución 25-2026 is indexed as "Reutilizable" on dgii.gov.do. It cites Ley 200-04 on free access to public information (articles 2, 8, 49, and related articles 3 and 10).
> - **Apparent purpose:** The excerpt suggests the resolution concerns organizing the agency's records. It mentions indexing and classifying the institution's information and improving document management so that information can be consulted quickly (se requiere indizar y clasificar toda la información de la Institución). It also refers to classification by department or unit.
> - **Gaps:** The snippets don't show the operative articles, so I can't say what "reutilizable" permits, such as whether data may be reused, under what license, or in what formats. The full PDF (about 25 pages) on dgii.gov.do would need to be read directly.
> - **Related results:** The search also returned other DGII "Reutilizable" resolutions (47-2026 and 29-2026), which concern transparency and anticorruption decrees rather than 25-2026. The DGII open-data page (datos.gob.do) lists datasets such as tax collection and vehicle fleet statistics, which may be relevant if the user is looking for actual reusable datasets.

**Enlaces devueltos:**

1. [Resolucion 25 2026 Reutilizable](https://dgii.gov.do/transparencia/marcoLegal/Documents/Reglamentos%20y%20Resoluciones/Resolucion-25-2026-Reutilizable.pdf)
2. [Resolucion47 2026 (Reutilizable)](https://dgii.gov.do/transparencia/marcoLegal/Documents/Reglamentos%20y%20Resoluciones/Resolucion47-2026-%28Reutilizable%29.pdf)
3. [Resolucion29 2026 Reutilizable](https://dgii.gov.do/transparencia/marcoLegal/Documents/Reglamentos%20y%20Resoluciones/Resolucion29-2026-Reutilizable.pdf)
4. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/Oai/informacionClasificada)
5. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/datosAbiertos)
6. [Memoria Institucional 2025](https://dgii.gov.do/transparencia/planEstrategico/memoriasInstitucionales/Documents/Memoria%20Institucional%202025.pdf)
7. [INDICE DE INFORMACIONES DISPONIBLES OCTUBRE 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20OCTUBRE%202026.pdf)
8. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/Oai/informacionClasificada/Paginas/default.aspx)
9. [INDICE DE INFORMACIONES DISPONIBLES JUNIO 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20JUNIO%202026.pdf)
10. [INDICE DE INFORMACIONES DISPONIBLES NOVIEMBRE 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20NOVIEMBRE%202026.pdf)
11. [INDICE DE INFORMACIONES DISPONIBLES ENERO 2026](https://dgii.gov.do/transparencia/Oai/indiceDocumentosEntrega/Documents/2026/INDICE%20DE%20INFORMACIONES%20DISPONIBLES%20-%20ENERO%202026.pdf)
12. [PLANILLA DE CONSULTA SOLICITUDES DE INFORMACION ABRIL JUNIO 2026](https://dgii.gov.do/transparencia/Oai/planillaConsulta/Documents/2026/PLANILLA%20DE%20CONSULTA%20SOLICITUDES%20DE%20INFORMACION%20ABRIL-JUNIO%202026.pdf)
13. [Resolución Nº 18-2026 de Dirección General de Impuestos Internos, 2026](https://do.vlex.com/vid/resolucion-n-18-2026-1103620243)
14. [Activar el modo de accesibilidad](https://dgii.gov.do/transparencia/comprasContrataciones/comprasMenores/Paginas/CM-2026.aspx)
15. [Resolución Nº DDG-AR1-2026-00005 de Dirección General de Impuestos Internos, 2026](https://do.vlex.com/vid/resolucion-n-ddg-ar1-1127809046)

---

## Búsqueda 22

**Consulta:** `DGII "Listados de Contribuyentes Obligados a Implementar Facturación Electrónica"`

**Hora:** 2026-12-20 14:32:24 UTC · **Enlaces:** 19 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 3 (los plazos del NCF en papel)

**Resumen automático del buscador** (copia literal):

> The DGII portal has a set of pages for these lists, but the search didn't return the full names or RNCs on them.
>
> - **Structure:** The main DGII page covers the implementation calendar under Law 32-23. Contribuyentes obligados a emitir Comprobantes Fiscales Electrónicos (e-CF) deben acogerse al plazo establecido en el calendario de implementación, conforme a su clasificación al momento de la entrada en vigencia de la Ley núm. 32-23.
> - **Large national taxpayers:** A DGII update from June 2024 reported that de los 633 Grandes Contribuyentes Nacionales obligados a implementar el Sistema de Facturación Electrónica, un total de 401 obtuvieron la autorización within the deadline, with 213 still in certification.
> - **Large local and medium taxpayers:** A separate DGII list page was Actualizado: 14/07/2026. A 2024 DGII notice reported that 13,086 contribuyentes clasificados como Grandes Locales y Medianos were in the next group.
> - **Deadlines:** The DGII reminded that el próximo 15 de noviembre de 2026 vence la prórroga otorgada a los pequeños, micro y no clasificados para implementar la Facturación Electrónica. Since today is December 20, 2026, that date has passed according to these sources. A later Presidencia article says nuevos plazos de Facturación Electrónica para colmados, pymes y otros sectores serán anunciados en el primer trimestre de 2027, so I'd check for any updated deadline.
> - **Adoption figures:** Reported totals vary by date: 100,000 contribuyentes ya son emisores electrónicos in one release, and a later one says la incorporación a la Facturación Electrónica ya suma 175,000 contribuyentes.
>
> Sources: the DGII list page (dgii.gov.do), DGII news releases, and Presidencia.gob.do reprints. The 2024 figures are older, so the current list may differ.

**Enlaces devueltos:**

1. [Listados de Contribuyentes Obligados a Implementar Facturación Electrónica](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Listados-contribuyentes-obligados-implementar-facturacion-electronica.aspx)
2. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2024/11-24.pdf)
3. [100 mil contribuyentes ya son emisores electrónicos](https://dgii.gov.do/noticias/Paginas/-100-mil-contribuyentes-ya-son-emisoreselectronicos.aspx)
4. [Grandes Contribuyentes adoptan en plazo la Ley de Facturación Electrónica](https://dgii.gov.do/noticias/Paginas/Grandes-Contribuyentes-adoptan-plazo-Ley-Facturacion-Electronica.aspx)
5. [DGII alcanza los 100,000 contribuyentes con facturación electrónica](https://presidencia.gob.do/noticias/dgii-alcanza-los-100000-contribuyentes-con-facturacion-electronica)
6. [republica dominicana se publica el listado grandes contribuyentes locales y medianos a emitir e cf](https://sovos.com/es/cambios-regulatorios/iva/republica-dominicana-se-publica-el-listado-grandes-contribuyentes-locales-y-medianos-a-emitir-e-cf/)
7. [Activar el modo de accesibilidad](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Implemantacion-FE-listado-grandes-contribuyentes-locales.aspx)
8. [DGII reitera emisión facturas electrónicas de tipo “E” para Grandes Locales y Medianos contribuyentes desde noviembre](https://dgii.gov.do/noticias/Paginas/DGII-reitera-emision-facturas-electronicas-tipo-E.aspx)
9. [www.dgii.gov.do](https://www.dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2023/16-23.pdf)
10. [• Sobre elDinero](https://eldinero.com.do/?p=267740)
11. [Nuevos plazos Facturacion Electronica colmados pymes otros sectores](https://www.dgii.gov.do/noticias/Paginas/Nuevos-plazos-Facturacion-Electronica-colmados-pymes-otros-sectores.aspx)
12. [ws945695e.dgii.gov.do](https://ws945695e.dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2023/07-23.pdf)
13. [nuevos plazos de facturacion electronica para colmados pymes y otros sectores seran](https://www.presidencia.gob.do/noticias/nuevos-plazos-de-facturacion-electronica-para-colmados-pymes-y-otros-sectores-seran)
14. [Arranca conteo para inicio de emisión de factura electrónica](https://www.elcaribe.com.do/panorama/dinero/arranca-conteo-para-inicio-de-emision-de-factura-electronica/)
15. [DGII informa emisión exclusiva de facturas electrónicas para Grandes Locales y Medianos contribuyentes desde noviembre](https://dgii.gov.do/noticias/Paginas/DGII-informa-emision-exclusiva-de-facturas-electronicas-para-Grandes-Locales-y-Medianos-contribuyentes-desde-noviembre.aspx)
16. [DGII logra la recepción de más de 2,000 millones de Comprobantes Fiscales Electrónicos](https://dgii.gov.do/noticias/Paginas/DGII-logra-recepcion-mas-2000-millones-Comprobantes-Fiscales-Electronicos.aspx)
17. [Guía No. 6 Facturación Electrónica](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/GuiasContribuyente/Comprobantes%20Fiscales%20y%20Facturacin/Gu%C3%ADa%20No.%206%20Facturaci%C3%B3n%20Electr%C3%B3nica.pdf)
18. [DGII informa emisión exclusiva de facturas electrónicas para Grandes Locales y Medianos Contribuyentes desde noviembre](https://presidencia.gob.do/noticias/dgii-informa-emision-exclusiva-de-facturas-electronicas-para-grandes-locales-y-medianos)
19. [DGII logra la recepción de más de 2,000 millones de Comprobantes Fiscales Electrónicos](https://presidencia.gob.do/noticias/dgii-logra-la-recepcion-de-mas-de-2000-millones-de-comprobantes-fiscales-electronicos)

---

## Búsqueda 23

**Consulta:** `DGII "RNC Registrados" qué son diferencia "RNC Contribuyentes" inscripción`

**Hora:** 2026-12-20 14:32:25 UTC · **Enlaces:** 18 · **Dónde se usa:** [padrón](padron-rnc/README.md), sección 1 («Lo que no trae», punto 1); [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md)

**Resumen automático del buscador** (copia literal):

> Según la DGII, existen dos tipos de RNC, y la diferencia principal está en si la persona tiene obligaciones tributarias periódicas.
>
> - **RNC de Contribuyentes:** Los contribuyentes son todas las personas o empresas que realizan actividades económicas que generan obligaciones tributarias dentro del territorio dominicano. Por ejemplo, es imprescindible para operar como negocio o ejercer una profesión liberal, y para solicitar comprobantes fiscales.
> - **RNC de Registrados:** se otorgan para la realización de algún trámite, ciertas operaciones, poder efectuar la declaración y/o el pago de un impuesto o tasa de forma ocasional. Quien quiera inscribirse para registrar un vehículo o inmuebles, tener participación en empresas, ser asalariado o empleado, realizar una sucesión u otras ocupaciones debe llenar el formulario de inscripción al RNC de Registrados. Además, los Registrados pueden estar incorporados al RNC para realizar determinados trámites sin desarrollar necesariamente una actividad económica con obligaciones tributarias periódicas.
>
> **Consulta:** la DGII tiene búsquedas separadas. Para los contribuyentes se puede buscar por RNC/cédula o por nombre/razón social. Para los registrados existe una consulta específica que solicita el RNC o cédula y muestra datos como nombre, estado, tipo, RNC/cédula y actividad. Por eso, si no encuentra un número en una consulta, conviene revisar la otra, porque puede pertenecer a la otra categoría.
>
> **Inscripción:** el formulario para Registrados es el Formulario de Declaración Jurada para la Inscripción y Actualización de Datos de Registrados (RR-01), y también se puede hacer desde cualquier lugar y dispositivo móvil mediante la App DGII. No encontré en esta búsqueda los pasos específicos de inscripción para Contribuyentes, así que conviene consultar la sección de Registro RNC del sitio oficial de la DGII (dgii.gov.do) para ese trámite.

**Enlaces devueltos:**

1. [Revista del Registro Nacional de Contribuyentes (1)](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Revista%20del%20Registro%20Nacional%20de%20Contribuyentes%20%281%29.pdf)
2. [TRA Inscripcion RNC Registrados](https://dgii.gov.do/servicios/Documents/RNC/TRA-Inscripcion-RNC-Registrados.pdf)
3. [Revista del Registro Nacional de Contribuyentes](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Revista%20del%20Registro%20Nacional%20de%20Contribuyentes.pdf)
4. [Paso a paso consulta RNC Registrados](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/rnc/Documents/Paso%20a%20paso%20consulta%20RNC%20Registrados.pdf)
5. [Registro al RNC](https://dgii.gov.do/cicloContribuyente/registroRNC/Paginas/default.aspx)
6. [Registro al RNC](https://dgii.gov.do/cicloContribuyente/registroRNC/)
7. [Guia 2 (RNC)](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/GuiasContribuyente/Registro%20y%20Modificacion%20RNC/Guia%202%20-%20%28RNC%29.pdf)
8. [Conoce el RNC](https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Conoce-el-RNC.pdf)
9. [Instructivo inscripcion RNC Registrado APP DGII](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/otros/Documents/Instructivo%20inscripcion%20RNC%20Registrado%20APP%20DGII.pdf)
10. [dgii.gov.do](https://dgii.gov.do/servicios/Catlogos%20completos/RNC.pdf)
11. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/otros/Documents/ComoIniciarunNegocio.pdf)
12. [Instructivo Inscripcion Registrados al RNC](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/otros/Documents/Instructivo%20Inscripcion%20Registrados%20al%20RNC.pdf)
13. [Consultar RNC: cómo buscar una empresa o persona en la DGII](https://revistamercado.do/money-invest/daily-news/consulta-rnc-2026-como-verificar-en-la-dgii-si-una-empresa-o-persona-esta-registrada/)
14. [Preguntas frecuentes Nuevos Contribuyentes](https://dgii.gov.do/contribuyentesRegistrados/personaFisica/Documents/Preguntas-frecuentes-Nuevos-Contribuyentes.pdf)
15. [Glosario Tributario Contable Nuevos Contribuyentes](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/glosarioTributario/Documents/Glosario-Tributario-Contable-Nuevos-Contribuyentes.pdf)
16. [Activar el modo de accesibilidad](https://dgii.gov.do/herramientas/consultas/Paginas/rnc-Registrados.aspx)
17. [Activar el modo de accesibilidad](https://dgii.gov.do/contribuyentesRegistrados)
18. [Boletin Territorial 2018](https://www.dgii.gov.do/publicacionesOficiales/estudios/Documents/2018/Boletin-Territorial-2018.pdf)
