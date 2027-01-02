# Documentación oficial de la NF-e — Brasil (SEFAZ / Portal Nacional da NF-e)

**Expediente descargado del Portal Nacional da Nota Fiscal Eletrônica** (`www.nfe.fazenda.gov.br`),
mantenido por el ENCAT y la Receita Federal.

- **Fecha de descarga:** 02/01/2027.
- **Enlace de cada archivo:** `https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=<id>`,
  con el `<id>` de la tabla. El portal sirve todos sus archivos por ese único punto, y el `<id>` es el
  que la página del portal da en el enlace de cada uno.
- **Registro de control:** `INDICE-CONTROL-DOCUMENTAL.csv` da de cada documento su URL, sus fechas y
  su SHA-256. `npm run verify:fiscal-sources` comprueba que cada fila nombra un archivo con ese hash.
- **Integridad:** los hashes están en `SHA256SUMS.txt` y en el índice global (`../SHA256SUMS.txt`,
  `../INDICE-GLOBAL.csv`), generados con `npm run fiscal-sources:index` (F-61). `02-xsd/PL_010i_v1.03/`
  es el contenido del ZIP tal como se publicó, sin cambios: cada archivo es idéntico byte a byte a su
  entrada en el ZIP.

| Archivo | Qué es | Publicado | `<id>` |
|---|---|---|---|
| `02-xsd/PL_010i_v1.03.zip` | Schemas XML NF-e, Pacote de Liberação nº 010i v1.03 (NT 2025.002 v1.60 y NT 2026.011 v1.00) | 21/12/2026 | `2ZYbFrRFKL8=` |
| `02-xsd/PL_010i_v1.03/` | Su contenido: `NFe/` (leiaute 4.00: `nfe_v4.00.xsd`, `leiauteNFe_v4.00.xsd`, `tiposBasico_v4.00.xsd`, `DFeTiposBasicos_v1.00.xsd`, `xmldsig-core-schema_v1.01.xsd`) y `Evento/` (eventos de la Reforma Tributária) | 21/12/2026 | — |
| `01-tecnica/MOC-7.0-Anexo-I-Leiaute-e-Regras-de-Validacao.pdf` | MOC versión 7.0, Anexo I: leiaute y reglas de validación de la NF-e y la NFC-e | 11/2020 | `J%20I%20v4eN00E=` |
| `01-tecnica/NT-2025.002-RTC-v1.62.pdf` | Nota Técnica 2025.002 v1.62, Reforma Tributária do Consumo (IBS, CBS, IS): grupos, campos, reglas y cronograma | 24/12/2026 | `jSbrC2dPO8M=` |
| `04-tabelas/Tabela-CFOP-2026-09-04.xlsx` | Tabla de CFOP con sus indicadores (`indNFe`, `indDevol`, `indRetor`, `indAnula`, `indRemes`, `indComb`, `indExcIBSCBS`) y su vigencia | 04/09/2026 | `74KmX8poGpM=` |
| `04-tabelas/Tabela-Meios-de-Pagamento-2026-03-06.xlsx` | Tabla de meios de pagamento (`tPag`) con su vigencia | 06/03/2026 | `uekMIW1ydFM=` |

El `<id>` del Anexo I lleva espacios en la página del portal (`J I v4eN00E=`). Se escriben como
`%20` en la URL.

## Qué usa el producto

- **El esquema.** `NfeSchemaValidatorService` (`apps/backend/api/src/app/einvoicing/regimes/br/nfe-schema-validator.service.ts`)
  valida una NF-e firmada contra `02-xsd/PL_010i_v1.03/NFe/nfe_v4.00.xsd`. La firma forma parte del
  esquema, así que se valida el documento ya firmado. El bundle lleva una copia de la carpeta `NFe/`
  (`nfe-xsd`, `webpack.config.js`), porque cada archivo incluye o importa a los demás por su nombre.
- **La firma.** El esquema fija la firma de la NF-e: RSA-SHA1, digest SHA-1, C14N, exactamente dos
  transformaciones y solo el certificado en `KeyInfo` (`xmldsig-core-schema_v1.01.xsd`). El producto
  firma con ese perfil (`XmlSignatureService.signSha1EnvelopedById`).
- **Los estados y municipios del IBGE.** `04-tabelas/IBGE-Localidades-*.json` son las respuestas de la API
  de Localidades del IBGE (filas TAB-03 y TAB-04 del registro), tal como llegaron. `npm run
  market-catalogues:write` genera con ellas `markets/br/profile/ibge-localities.json` (27 UF y 5.571
  municipios), que registra el hash de cada fuente; `npm run verify:market-catalogues` comprueba en CI
  que el catálogo es el que producen. `markets/br/profile/localities.ts` responde desde él: el código
  IBGE de una UF (`cUF`), un municipio por su código (`cMun`, `cMunFG`) con el nombre que le da el IBGE
  (`xMun`), y los municipios de una UF. Las UF del perfil del mercado salen del mismo catálogo.
- **Avance (F-53a).** El bloque `ide` ya cumple el esquema y las reglas B03-10 (`cNF`), B09 (`dhEmi`
  con el desfase real de la empresa) y 561 (AAMM de la clave). Por ahora, la NF-e que produce el
  constructor aún no pasa el esquema: le faltan `pag` y campos de `enderEmit`, de `enderDest`, de
  `prod` y de `ICMSTot`. Se corrige bloque por bloque. Cuando el constructor cumpla, el adaptador validará cada NF-e al firmarla y rechazará la que
  no cumpla. Las reglas del MOC y de la NT se citarán en el código por su identificador (por ejemplo,
  `B03-10` o `W16-10`). Los CFOP y los medios de pago aceptados se generarán a partir de las tablas
  de `04-tabelas/`, y una prueba los comparará con la hoja de cálculo.

## Lo que falta en este expediente

- **Los esquemas de los servicios de la SEFAZ** (`enviNFe_v4.00.xsd`, `retEnviNFe_v4.00.xsd`,
  `consSitNFe_v4.00.xsd`, `consReciNFe_v4.00.xsd`, `procNFe_v4.00.xsd`). Vienen en el paquete base
  PL_009 y no en el PL_010i, que solo trae el leiaute. Los tipos sí están en `leiauteNFe_v4.00.xsd`
  (`TEnviNFe`, `TRetEnviNFe`, `TProtNFe`, `TNfeProc`). Se añaden con el protocolo de la SEFAZ (F-53c).
- **Las tablas de la Reforma Tributária** (Classificação Tributária do IBS e CBS, Alíquotas da CBS y
  otras) se añaden con los tributos tipados (F-53b).
