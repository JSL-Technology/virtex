# Verificación de vigencia de lo implementado (12/12/2026)

Para cada regla que el código aplica se indica dónde está y la evidencia que la respalda. La
evidencia **primaria** es un documento oficial archivado en `docs/fiscal/do-republica-dominicana/`
(ruta y artículo) o una página oficial (DGII, TSS). La **secundaria** (firmas de asesoría, prensa)
solo se usa donde no se obtuvo la oficial, y así se indica.

Estados:
- **Vigente**: coincide con la norma en vigor el 12/12/2026.
- **Vigente con fecha**: es correcta hoy pero cambia en una fecha conocida.
- **No verificado**: no se encontró evidencia primaria.

Rutas abreviadas:
- `fiscal/` = `docs/fiscal/do-republica-dominicana/`
- `do/` = `apps/backend/api/src/app/markets/do/`

## Ley 30-26 (promulgada el 18/06/2026)

Texto: `fiscal/09-normativa-complementaria/Ley30-26_oficial.pdf`, copia firmada del Congreso. Su
extracción está en `Ley30-26_oficial.txt`.

| Regla | Código | Evidencia | Estado |
|---|---|---|---|
| ISR de sociedades: 27 %; 30 % en 2026–2028 con ingresos ≥ RD$1,000 millones | `do/returns/income-tax-advances.ts` (`corporateIncomeTaxRate`), IR-2 casilla 12 | Ley 30-26 art. 15 (CT art. 297 y párrafo II) | Vigente con fecha: la tasa transitoria termina con el período 2028 |
| Anticipos: tasa efectiva ≤ 1.5 % paga 1.5 % de los ingresos en 12 cuotas; > 1.5 % paga la doceava parte; pequeñas 50/30/20 % en los meses 6/9/12; micro y sector agropecuario exentos; desde el período 2027 | `do/returns/income-tax-advances.ts` (`advanceSchedule`, `REFORM_YEAR = 2027`) | Ley 30-26 art. 23 (CT art. 314, párrafos II, III, VII y IX: «entrarán en vigor a partir del periodo fiscal 2027») | Vigente con fecha |
| Recargo por mora: 3 % por mes o fracción, tope 100 % | Avisos de IT-1, IR-17, IR-3 e IR-2 (no se calcula) | Ley 30-26 art. 7 (CT art. 252) | Vigente |
| Interés indemnizatorio: tasa activa promedio + 30 pb; la DGII publica cada año la tasa mensual | Avisos de IT-1, IR-17, IR-3 e IR-2: «1.10 % en 2026», corregido en este commit | Ley 30-26 art. 6 (CT art. 27). El 1.10 % sale de `fiscal/12-declaraciones/Instructivo-Llenado-IT-1-2020.pdf` (DEC-04, 21/07/2026) | Vigente con fecha: los textos ya no presentan el 1.10 % como fijo; en enero de 2027 hay que revisar la tasa publicada por la DGII |
| Escala ISR de asalariados desde 2027: exento RD$480,000; 15 %; 20 %; 25 %; 27 % | Migración `1789950000000-DominicanIncomeTaxScale2027.ts` | Ley 30-26 (CT art. 296), en `Ley30-26_oficial.txt` | Vigente con fecha: desde el 1/1/2027 |
| Pagos al exterior: regalías (305-1) y licencias de software, publicidad en línea y datos (305-2) al 15 %; la compra de software no está sujeta | Retención por concepto (609), IR-17 casillas 22 y 23 | Ley 30-26 (CT art. 305) | Vigente |
| Remesas al exterior > RD$1,000 millones al 30 %, por pago | `do/returns/withholdings-ir17.ts` (`LARGE_REMITTANCE`), IR-17 casilla 24 | Plantilla oficial IR-17 2026 (`fiscal/12-declaraciones/`, DEC-05) y respuesta de la DGII en su [Centro de Ayuda](https://ayuda.dgii.gov.do/conversations/discusiones/retencin-30-a-remesas-al-exterior-que-excedan-el-1000-millones-segn-la-casilla-24-del-ir17/6a67b703f8ac4db6a271cfcf) | Vigente con fecha: hasta 2028 |
| Retención de ISR a personas físicas por servicios: 10 % hasta el 30/06/2026; 15 % desde el 01/07/2026 | Regímenes de retención DO | Ley 30-26 y plantilla IR-17 2026 («Desde julio 2026 en adelante») | Vigente |
| Exención del impuesto a los activos para el sector agropecuario | IR-2, hoja Activo | Ley 30-26 art. 32 | Vigente |
| Depreciación acelerada (CT art. 287 e IX) | Categorías `DO-2-ACC` y `DO-3-ACC`, no se crean solas; aviso en el IR-2 | Ley 30-26 art. 24. La DGII aún no publica la lista de bienes (nota REF-02) | Vigente; su aplicación depende de una norma de la DGII aún no publicada |

## Retenciones de ITBIS

| Regla | Código | Evidencia | Estado |
|---|---|---|---|
| No se retiene ITBIS bajo la NG 02-05 cuando el proveedor es persona jurídica, emisor electrónico autorizado, y factura con e-CF; las demás retenciones siguen | `do/taxes.ts` (`NG_02_2026`, desde el 2026-09-16, solo en los regímenes 02-05), `markets/queries/taxes.ts` (`waived`: solo beneficiario sociedad y documento electrónico) | `fiscal/09-normativa-complementaria/NormaGeneral02-26_retenciones-ITBIS-emisores.pdf`, artículo único y párrafo, dada el 16/09/2026; copia oficial en [dgii.gov.do](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/Norma02-26.pdf) | Vigente: no se halló norma que la modifique ([KPMG](https://kpmg.com/do/es/tendencias/flashes-fiscales/flash-fiscal-republica-dominicana-dgii-emite-norma-general-que-excluye-de-determinadas-retenciones-delitbis-a-emisores-electronicos.html)) |
| Retenciones por tipo de servicio entre sociedades (30 % / 100 %) | `do/taxes.ts` | NG 02-05, 07-09 y 13-07; NG 01-11 (ISFL); NG 08-04 (tarjetas), todas archivadas en `09-normativa-complementaria/` | Vigente; la propia NG 02-2026 cita las tres primeras como vigentes |

## Facturación electrónica

| Regla | Código | Evidencia | Estado |
|---|---|---|---|
| XSD de los e-CF 31–47, ACECF, ANECF, ARECF, RFCE y Semilla v1.0. Los e-CF 33 y 34 son la revisión del 01/04/2026 | `einvoicing/regimes/do/`; prueba `ecf-xsd-conformance.spec.ts`: 37/37 contra los XSD archivados, ejecutada hoy | `fiscal/05-xsd/`, con hash en `SHA256SUMS.txt` y fechas en `INDICE-CONTROL-DOCUMENTAL.csv` (XSD-19 a XSD-33), descargados de la [documentación e-CF de la DGII](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx) | Vigente |
| Contingencia: hasta 72 h con leyenda por conectividad; serie B solo con contingencia declarada, máximo 15 días; e-CF de reemplazo en 30 días, enviado solo a la DGII | `FiscalContingencyService`; caja sin conexión (`pos-offline-numbers.service.ts`) | `fiscal/02-instructivos/Instructivo de Contingencia de FE.pdf` (INS-10, 15/10/2026); Decreto 587-24 arts. 40–43 (`07-marco-legal/Decreto587-24.pdf`). Ese PDF no tiene capa de texto: los artículos se citan a través del instructivo | Vigente |
| Obligatoriedad: grandes y medianos solo e-CF desde el 1/11/2026; pequeños y micro desde el 15/11/2026 | Emisión E32/E31 en la caja cuando hay rango e-NCF; serie B solo en contingencia | Secundaria: [Gestiono](https://www.gestiono.app/blog/facturacion-electronica-e-cf-rd-2026) (Avisos 14-26 y 06-26). Los avisos oficiales no se archivaron | Fechas **no verificadas** con fuente primaria; el código no depende de ellas, porque decide por el rango autorizado |

## Formatos de envío y declaraciones

| Regla | Código | Evidencia | Estado |
|---|---|---|---|
| 606, 607, 608, 609 y 623 | `do/returns/` | Herramientas oficiales en `fiscal/10-formatos-envio/core/`, marcadas «Vigente» en el índice; la [página de formatos de la DGII](https://www.dgii.gov.do/herramientas/formularios/formatoEnvioDatos/Paginas/default.aspx) da el 606 modificado el 28/10/2025 | Vigente. Para el 609 no hay instructivo oficial actualizado a la Ley 30-26: el código usa la herramienta de 2018 con los conceptos de la ley |
| IT-1, numeración de la edición 2020 | `do/returns/itbis-it1.ts` | DEC-04, edición actualizada del 21/07/2026 | Vigente |
| IR-17, casillas 1–37 | `do/returns/withholdings-ir17.ts` | DEC-05 («IR-17-2026 Desde Julio 2026 en adelante») | Vigente; para períodos anteriores a julio de 2026 el código lo advierte |
| IR-2 2026, con anexos y hoja Activo | `do/returns/income-tax-ir2.ts` | DEC-08 y DEC-08a (01/09/2026). La casilla 25 de la plantilla conserva el texto del recargo anterior (10 % y 4 %), y el borrador lo advierte | Vigente |
| IR-3: la Oficina Virtual lo arma con la nómina de la TSS; el producto concilia | `do/returns/payroll-ir3.ts` | DEC-06 (22/07/2026) y DEC-07 (v3.1) | Vigente |

## Seguridad social (TSS)

| Regla | Código | Evidencia | Estado |
|---|---|---|---|
| Salario mínimo cotizable RD$23,223 desde el 1/2/2026; topes SFS 10× (232,230), AFP 20× (464,460), SRL 4× (92,892) | Migración `1789390000000-DominicanMinimumContributoryWage2026.ts` | [TSS, nuevos topes de cotización](https://tss.gob.do/tss-informa-nuevos-topes-de-cotizacion-del-regimen-contributivo-del-sdss/) (Resolución 01-2025); nota REF-01 | Vigente |
| AFP 2.87 % / 7.10 %; SFS 3.04 % / 7.09 % | `1789003000000-PayrollModule.ts` | Ley 87-01 y TSS; secundaria: [hacecuentas](https://hacecuentas.com/do/trabajo/tss-aportes-y-coberturas) | Vigente |
| SRL a cargo del empleador, sembrado en 1.10 % | Misma migración; la base legal dice «tasa según la clasificación de la empresa. Verificar con contador local» (`1789490000000`) | Ley 87-01 art. 196 | Vigente como valor común. Depende del riesgo de cada empresa y se edita en los parámetros de nómina. La tabla exacta por clase **no se verificó** con fuente primaria |
| Archivos de Autodeterminación y Novedades | `do/` SUIR | SS-01 (instructivo v2.0) y SS-02 (plantillas oficiales de octubre de 2026, cuyas macros fijan el formato) | Vigente |

## Qué revisar en cada fecha

- **Enero de 2027**:
  - Tasa mensual de interés indemnizatorio que publique la DGII (CT art. 27).
  - Ajuste anual de montos que la Ley 30-26 indexa desde 2027.
  - Entran en vigor la escala ISR 2027 y el régimen de anticipos.
- **Al publicarse**: la norma de la DGII con la lista de bienes de depreciación acelerada.
- **Período 2029**: termina la tasa transitoria del 30 % (ISR de sociedades e IR-17 casilla 24).

## Fuentes secundarias consultadas

- [Siempre al Día: recargos e interés indemnizatorio](https://siemprealdia.co/republica-dominicana/impuestos/recargos-por-mora-e-interes-indemnizatorio-dgii/)
- [Siempre al Día: calendario de implementación de la Ley 30-26](https://siemprealdia.co/republica-dominicana/impuestos/calendario-de-implementacion-de-la-ley-30-26/)
- [Siempre al Día: formato 609 y Ley 30-26](https://siemprealdia.co/republica-dominicana/impuestos/formato-609-de-pagos-al-exterior/)
- [Deloitte: cambios de la Ley 30-26](https://www.deloitte.com/latam/es/services/tax/perspectives/do-3jul26-ley-tributaria-cambios-isr-itbis-fiscalidad.html)
- [Orbitax: aclaración del Aviso 10-26](https://orbitax.com/news/country/article/Dominican-Republic-Clarifies-I-62448)
- [Orbitax: IR-17 2026](https://orbitax.com/news/country/article/Dominican-Republic-Tax-Authori-62704)
- [AAFF Consulting: guía de cierre fiscal 2026](https://aaffconsulting.com/guias/guia-cierre-fiscal-2026.pdf)
- [Acento: topes de la TSS](https://acento.com.do/economia/tss-anuncia-nuevos-montos-para-el-salario-minimo-nacional-y-topes-de-cotizacion-9478959.html)
- [Infografía oficial de la DGII sobre la NG 02-26](https://www.dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Infografia%20Norma%2002-26.pdf)
