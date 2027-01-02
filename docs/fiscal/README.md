# Documentación fiscal oficial multi-país — expediente para el SaaS

Documentación técnica y legal **oficial** de facturación electrónica / fiscalidad, descargada desde las fuentes gubernamentales de cada país, para desarrollar y certificar el SaaS.

- **Fecha de descarga:** 09/12/2026
- **Países:** los soportados/referenciados por el código (`localization/drivers`, catálogos y builders).
- Cada país tiene su propio `README`/índice interno, carpeta de esquemas y una guía de contexto en `0x-referencia/00-como-funciona-*.md`.
- **Integridad:** cada país tiene su `SHA256SUMS.txt`, con rutas relativas a su carpeta. La raíz tiene el global (`SHA256SUMS.txt`, comprobable con `sha256sum -c`) y `INDICE-GLOBAL.csv`. Los tres se generan a partir de los archivos con `npm run fiscal-sources:index`. `npm run verify:fiscal-sources` (también en CI) falla si un índice no coincide con el árbol. También falla si una fila del registro de control de un país (`INDICE-CONTROL-DOCUMENTAL.csv`) nombra un archivo que no existe o con otro hash. Ese registro se mantiene a mano, porque dice de dónde salió cada documento (F-61).

## Países y modelo de cada uno

| País | Carpeta | Autoridad | Modelo técnico | Identificador / clave |
|---|---|---|---|---|
| 🇩🇴 República Dominicana | `do-republica-dominicana/` | **DGII** | e-CF, **XSD nacionales**, validación async (TrackID) | e-NCF (serie E) |
| 🇨🇴 Colombia | `co-colombia/` | **DIAN** | **UBL 2.1** + validación **previa** | CUFE/CUDE (hash) |
| 🇪🇨 Ecuador | `ec-ecuador/` | **SRI** | XML propio, esquema **offline** | Clave de acceso (49) |
| 🇵🇪 Perú | `pe-peru/` | **SUNAT** | **UBL 2.1** + CDR (o vía OSE) | numeración + CDR |
| 🇲🇽 México | `mx-mexico/` | **SAT** | **CFDI 4.0** (Anexo 20), timbrado por **PAC** | UUID (Timbre Fiscal) |
| 🇨🇱 Chile | `cl-chile/` | **SII** | **DTE** XML propio, folios **CAF** | folio + TED |
| 🇦🇷 Argentina | `ar-argentina/` | **ARCA** (ex-AFIP) | **Web service** (sin XML fiscal), CAE | CAE |
| 🇧🇷 Brasil | `br-brasil/` | **SEFAZ** de cada estado (Portal Nacional da NF-e) | **NF-e 4.00**, XML propio, autorización síncrona o por lote | Chave de acesso (44) + protocolo |
| 🇵🇦 Panamá | `pa-panama/` | **DGI** | **SFEP** XML, validación por **PAC** | CUFE |
| 🇺🇸 Estados Unidos | `us-estados-unidos/` | **IRS** + estados | **Sin e-invoice obligatorio**; sales tax estatal | EIN/SSN |

## Patrones comunes a implementar en el SaaS
- **Estándar del XML:** UBL 2.1 (CO, PE) vs formato propio nacional (DO, EC, CL, PA, MX-CFDI, BR-NF-e). AR es solo web service. US no tiene.
- **Punto de validación:** previa síncrona (CO), offline/async (EC, DO), por intermediario obligatorio **PAC** (MX, PA), web service directo (AR), OSE opcional (PE), folios CAF (CL).
- **Firma:** XAdES-EPES (CO), XAdES-BES (EC), XML-DSig enveloped (PE, CL, DO), XML-DSig enveloped RSA-SHA1 sobre `infNFe` con solo el certificado en `KeyInfo`, como lo fija el esquema (BR), CSD+PAC (MX).
- **Identificador único:** hash (CO-CUFE, PA-CUFE), UUID del PAC (MX), clave de acceso (EC, BR), CAE (AR), e-NCF (DO), folio+CAF (CL).
- **Representación impresa:** siempre con **QR** (menos AR que lo exige por RG 4892; CL usa PDF417).

## Estado de cada expediente

| País | Esquemas | Legal | Guías | Nota |
|---|---|---|---|---|
| DO | 15 XSD e-CF | 24 instrumentos + complementaria | completas | **El más completo** (103 docs + formatos 606/607/608/609). Ver su `README.md` |
| CO | Caja Herramientas v1.9 (23 XSD + 36 .gc + 7 .sch) | Res. 042/2020, 165/2023, circular | WS, RADIAN, ABECÉ | completo |
| EC | 16 XSD (6 tipos) | ~20 resoluciones + leyes | guías emisión/autorización | Ficha Técnica **v2.34** (jul-2026) |
| PE | UBL 2.1 OASIS (3 maindoc + 11 common) | — | 4 guías XML + manual programador | + **catálogos SUNAT Anexo 8** (RS 117/318-2017) ✅ |
| MX | CFDI 4.0 + Pagos 2.0 + Nómina 1.2 + **Carta Porte 3.1** | Anexo 20 (estándar) | guía de llenado, FAQ, matriz errores, instructivo CCP | catálogos .xls 04/12/2026 |
| CL | 4 XSD DTE | instructivo técnico | — | boleta/consumo folios: descargar aparte si se usa |
| AR | (web service, sin XSD) | — | 3 manuales del desarrollador | WSAA + WSFEv1 |
| BR | **PL_010i v1.03** (leiaute NF-e 4.00 + eventos, 26 XSD) | — | MOC 7.0 Anexo I (reglas de validación), NT 2025.002 v1.62 (reforma) | Tablas de CFOP y de medios de pago. Faltan los esquemas de servicio del PL_009 (F-53c) y las tablas de la reforma (F-53b). Ver su `README.md` |
| PA | **10 XSD reales** (FE + catálogos + eventos) | 2 Gacetas + Resolución 201-0295/2021 | Ficha Técnica PAC **Abril-2025** | XSD desde `Individual.rar`/`Eventos.rar` ✅ |
| US | (no aplica) | — | 6 formularios IRS | no hay e-invoice nacional |

## Pendientes resueltos (2026-12-09)
- ✅ **PE – catálogos de códigos SUNAT**: descargados de `sunat.gob.pe/legislacion` (Anexo 8, RS 117-2017 y 318-2017 + Anexo 1 factura) → `pe-peru/04-catalogos/`. El muro anti-bot era solo de `cpe.sunat.gob.pe`; el sitio legislativo no lo tiene.
- ✅ **PA – archivos .xsd**: eran públicos como `Individual.rar` + `Eventos.rar` en `dgi.mef.gob.pa/_7facturaelectronica/source/` → `pa-panama/02-xsd/` (FE_v1.00, catálogos FE_*, ProtAutoFE, feRecepDGI, evAnulaFE, evManifRecep…). + Ficha Técnica Abril-2025 + Resolución 201-0295/2021.
- ✅ **MX – Carta Porte 3.1**: XSD `CartaPorte31.xsd` + `catCartaPorte31.xsd` + estándar + catálogos .xls + instructivo + matriz de errores → `mx-mexico/02-xsd/complementos/carta-porte/` y `04-guias/carta-porte/`.

## Pendientes remanentes (menores, sector-específicos)
- **CL – boletas electrónicas / consumo de folios**: esquemas adicionales del SII (descargar si se implementa boleta).
- **MX – otros complementos** (Comercio Exterior catComExt, etc.): según giro.
- **US – tablas de sales tax por estado**: dependen de la(s) jurisdicción(es) con nexus.
