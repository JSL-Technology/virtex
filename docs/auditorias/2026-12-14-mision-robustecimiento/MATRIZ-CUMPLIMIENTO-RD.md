# Matriz de cumplimiento regulatorio — República Dominicana (H-04)

Fecha: 2026-12-14 · Rama: `claude/eager-keller-hrzy9b` · Alcance: lo que exige la normativa dominicana a un contribuyente que usa Virtex para facturar, comprar, pagar nómina y declarar.

## Cómo leer esta matriz

- **Base legal**: los textos citados están archivados en `docs/fiscal/do-republica-dominicana/` (con `SHA256SUMS.txt` e `INDICE-CONTROL-DOCUMENTAL.csv`). Si una fila no tiene fuente archivada, se dice.
- **Estado**, con las etiquetas de la misión:
  - **implementado**: el código existe;
  - **probado localmente**: tests unitarios o de integración en este repositorio;
  - **integración**: probado contra PostgreSQL o un servicio real local;
  - **TesteCF**: aceptado por el ambiente de pruebas de la DGII;
  - **producción**: en uso real;
  - **pendiente de certificación**;
  - **pendiente de autorización**;
  - **no implementado**.
- **NV** significa *no verificado contra la herramienta oficial de la DGII*. Hoy ningún archivo 606/607/608/609/623 se ha cargado en la herramienta de pre-validación de la DGII: es una macro de Excel que se ejecuta en Windows y no puede correrse en este entorno.
- **Ninguna fila llega a «TesteCF» ni a «producción».** Detalle en `docs/operacion/protocolo-certificacion-ecf.md` y en la evidencia `evidencias/protocolo-testecf/`.

## Resumen

| Área | Filas | Implementado y probado localmente | Parcial | No implementado |
|---|---|---|---|---|
| Comprobantes (e-CF, NCF, notas, anulaciones) | 6 | 5 | 1 | 0 |
| Impuestos (ITBIS, ISC, propina, retenciones, exenciones) | 6 | 5 | 1 | 0 |
| Formatos de envío (606, 607, 608, 609, 623) | 6 | 6 | 0 | 0 |
| Declaraciones juradas | 8 | 6 (borradores) | 1 | 1 |
| Regímenes especiales (RST, percepción) | 3 | 0 | 2 | 1 |
| Seguridad social (TSS) | 1 | 1 | 0 | 0 |

## 1. Comprobantes fiscales

| # | Obligación | Base legal | Vigencia | Quién | Requisito | Funcionalidad en Virtex | Estado | Brecha | Prioridad | Evidencia |
|---|---|---|---|---|---|---|---|---|---|---|
| C-01 | Emitir e-CF (31, 32, 33, 34, 41, 43, 44, 45, 46, 47) firmados en XML | Ley 32-23; Decreto 587-24; NG 01-20 | Calendario escalonado de la Ley 32-23 (grandes contribuyentes primero; el resto en 2026) | Todo contribuyente obligado por el calendario | XSD oficial, firma XAdES con certificado de persona jurídica, TrackId, aprobación comercial | `einvoicing/regimes/do/*`: construcción XML, firma, envío, consulta, RFCE para E32 menores de RD$250 000 | implementado; probado localmente (610 tests de einvoicing; `verify:ecf`); **pendiente de certificación** | Sin aceptación en TesteCF: el certificado de prueba fue rechazado con HTTP 400 «Tipo de certificado no admitido», como se esperaba | P0 | `evidencias/protocolo-testecf/`; `docs/auditorias/2026-12-13-prueba-testecf/INFORME.md` |
| C-02 | No duplicar ni perder un e-CF ante fallos de red | Ley 32-23 (unicidad del e-NCF); NG 01-20 | Vigente | Emisor | Una sola remisión aceptada por e-NCF | H-02: estado `UNKNOWN`, registro de intentos, conciliación antes de reenviar, fencing | implementado; probado localmente; integración (15 escenarios sobre PostgreSQL) | La conciliación manual existe en el detalle de factura pero no en ventas POS | P1 | `fiscal-submission-reconciliation.spec.ts`; `docs/operacion/conciliacion-fiscal-unknown.md` |
| C-03 | Contingencia: emitir cuando la DGII no responde | NG 01-20; Ley 32-23 | Vigente | Emisor | Emitir y transmitir después; conservar la secuencia | Cola de envío con reintentos; el POS sigue vendiendo; P-01 añade idempotencia a la venta | implementado; probado localmente | Sin prueba real de una caída prolongada contra la DGII | P1 | `pos.service.spec.ts`; `idempotency.interceptor.spec.ts` |
| C-04 | Notas de crédito y débito (E33, E34) referidas al comprobante original | NG 01-20; Reglamento 293-11 art. 8; Consultas DGII 18-2024 y 5-2025 | Vigente | Emisor | Referencia al e-NCF modificado; ITBIS no se revierte pasados 30 días | Notas con `InformacionReferencia`; regla de 30 días en el IT-1 | implementado; probado localmente | — | — | `itbis-it1.spec.ts`; `returns.spec.ts` («supplier credit notes») |
| C-05 | Anulación de secuencias no usadas (ANECF) y reporte de anulados | NG 01-20; NG 07-18 (608) | Vigente | Emisor | Rango anulado comunicado; 608 mensual si no se emite 100 % e-CF | `dgii-event-xml.builder.ts` (ANECF); 608 | implementado; probado localmente; **pendiente de certificación** (ANECF) | ANECF no aceptado en TesteCF | P1 | `returns.spec.ts` («608 — comprobantes anulados») |
| C-06 | Validar el NCF recibido de proveedores | NG 07-18 (606) | Vigente | Comprador | Tipo y estructura del NCF | `checkReceivedNcf` | implementado; probado localmente | Sin consulta en línea del estado del NCF en la DGII | P2 | `markets/do/purchases.spec.ts` |

## 2. Impuestos

| # | Obligación | Base legal | Vigencia | Quién | Requisito | Funcionalidad | Estado | Brecha | Prioridad | Evidencia |
|---|---|---|---|---|---|---|---|---|---|---|
| I-01 | ITBIS 18 %, 16 %, 0 % y exento, por fecha | Código Tributario (Ley 11-92) Título III; Reglamento 293-11 | Vigente | Contribuyente de ITBIS | Tasa del día del hecho generador | Tasas con fecha de vigencia en `markets/do/taxes.ts` | implementado; probado localmente | — | — | specs de `markets/do` (154 tests) |
| I-02 | Exenciones (bienes de la canasta, servicios exentos) | Ley 11-92 arts. 343-344 | Vigente | Contribuyente | Marcar el bien o servicio como exento, sin crédito | Indicador de facturación «exento» en el XML y en los reportes | implementado; probado localmente | La clasificación del catálogo la hace el usuario; no hay lista oficial cargada | P2 | `ecf-xml-builder.service.ts` |
| I-03 | ISC con montos específicos (alcoholes, tabaco) | Ley 11-92 Título IV; aviso CA-101 2026-T4 | Trimestral | Productores e importadores | Monto específico vigente | `taxes/excise*.ts` | implementado; probado localmente | La actualización trimestral es manual | P2 | `excise.spec.ts` |
| I-04 | Propina legal del 10 % | Código de Trabajo art. 228 | Vigente | Hoteles, bares y restaurantes | Separada del precio; casilla 16 del 607 | Cargo legal en la factura | implementado; probado localmente | — | — | `returns.spec.ts` («reports the legal service charge in box 16») |
| I-05 | Retenciones de ITBIS e ISR (a personas físicas, al Estado, tarjetas, construcción) | NG 02-05, 07-09, 08-04, 07-07, 01-11, 02-26; Ley 30-26 | Vigentes (NG 02-26 y Ley 30-26 desde su publicación) | Agentes de retención | Retener a la tasa del día del documento | Tabla de retenciones por fecha en `markets/do/taxes.ts` | implementado; probado localmente | La tasa transitoria del 30 % sobre pagos al exterior está marcada «verificar con contabilidad» | P1 | `withholdings-ir17.spec.ts` |
| I-06 | Anticipos del ISR con las reglas de la Ley 30-26 | Ley 11-92 art. 314 modificado por la Ley 30-26 | Desde la Ley 30-26 | Personas jurídicas | Cuotas según la nueva base | `income-tax-advances.ts` | implementado; probado localmente; parcial | Sin validación de un contador sobre casos reales | P1 | `income-tax-advances.spec.ts` (8 tests) |

## 3. Formatos de envío (archivos TXT)

Las especificaciones oficiales están en `10-formatos-envio/core/` (instructivos PDF y plantillas Excel con macro). Los tests verifican el diseño de registro: número y orden de casillas, cabecera `formato|RNC|AAAAMM|registros`, fechas `AAAAMMDD`, montos con dos decimales y sin separador de miles, CRLF sin salto final, y las validaciones de la herramienta de la DGII que rechazan una línea.

| # | Formato | Base legal | Plazo | Funcionalidad | Estado | Brecha | Evidencia |
|---|---|---|---|---|---|---|---|
| F-606 | Compras de bienes y servicios | NG 07-18, 05-19 | Día 15 del mes siguiente | `purchases-606.ts`: 23 columnas; retenciones; compras a crédito; notas de proveedor; autofacturas de gastos menores y del exterior | implementado; probado localmente; NV | No cargado en la pre-validación DGII | `returns.spec.ts` («606 — compras») |
| F-607 | Ventas | NG 07-18, 05-19; NG 10-18 | Día 15 | `sales-607.ts`: 23 casillas; facturas de consumo menores de RD$250 000 al resumen | implementado; probado localmente; NV | Igual | `returns.spec.ts` («607 — ventas», «607-FC») |
| F-607/608 dispensa | Dispensa a quien emite 100 % e-CF | NG 01-20; aviso DGII | — | `electronic-issuer-dispensation.ts` | implementado; probado localmente | — | `returns.spec.ts` (F-08) |
| F-608 | Comprobantes anulados | NG 07-18 | Día 15 | `annulled-608.ts` | implementado; probado localmente; NV | Igual | `returns.spec.ts` («608») |
| F-609 | Pagos al exterior | NG 07-18 | Día 15 | `foreign-609.ts` con la tabla de países de la DGII | implementado; probado localmente; NV | Igual | `returns.spec.ts` («609») |
| F-623 | Retenciones del Estado (posicional, anual) | Guía técnica de retenciones del Estado 2026 | Anual | `state-withholdings-623.ts` | implementado; probado localmente; NV | Igual | `state-withholdings-623.spec.ts` (8 tests) |

## 4. Declaraciones juradas

Virtex no presenta declaraciones: prepara **borradores casilla a casilla** que la persona digita en la Oficina Virtual. Ninguna integración con la Oficina Virtual existe ni se pretende.

| # | Declaración | Base legal | Quién | Funcionalidad | Estado | Brecha | Prioridad | Evidencia |
|---|---|---|---|---|---|---|---|---|
| D-01 | IT-1 y Anexo A (ITBIS mensual) | Ley 11-92; instructivo IT-1 2020 (edición de julio 2026) | Contribuyente de ITBIS | Borrador; lista las casillas que el producto no puede derivar | implementado (borrador); probado localmente | Casillas manuales: 8, 15, 28, 29, 31, 32, 61; Anexo 10, 27, 28, 30, 34-46 | P1 | `itbis-it1.spec.ts` (21 tests) |
| D-02 | IR-17 (otras retenciones) | Ley 11-92; formulario IR-17 desde julio 2026 | Agente de retención | Borrador | implementado (borrador); probado localmente | — | — | `withholdings-ir17.spec.ts` |
| D-03 | IR-3 (retenciones de asalariados) | Instructivo IR-3 2026 | Empleador | Borrador para conciliar con el que genera la SUIR | implementado (borrador); probado localmente | — | — | `payroll-ir3.spec.ts` |
| D-04 | IR-2 (renta de sociedades) y activos | Ley 11-92; formulario IR-2 2026 | Personas jurídicas | Borrador | implementado (borrador); probado localmente; parcial | Ajustes fiscales y anexos complejos a mano | P1 | `income-tax-ir2.spec.ts` |
| D-05 | Anticipos | art. 314 | Personas jurídicas | Calendario y montos | implementado; probado localmente | Ver I-06 | P1 | `income-tax-advances.spec.ts` |
| D-06 | **IR-1** (renta de personas físicas) | Ley 11-92 arts. 296 y 299; plantilla IR-1 Versión 2018 y su instructivo (DEC-09, DEC-09a, DEC-09b, aportados el 14/12/2026) | Personas físicas con negocio (RNC = cédula) | Borrador casilla a casilla con la aritmética de la propia plantilla: exención de RD$416,220 solo sin costos ni gastos, dos escalas para la casilla 11, Anexo A de retenciones y anticipos 50/30/20 | implementado (borrador); probado localmente | Cubre los ejercicios 2017 a 2026. Desde 2027 rige la escala de la Ley 30-26 (art. 10), y el borrador se niega hasta que la DGII publique la plantilla correspondiente. No modela los Anexos RD y RG, el patrimonio del Anexo A ni los recargos. La versión 2018 se considera vigente porque no se encontró otra, pero no se pudo confirmar en línea (dgii.gov.do responde 403 a este entorno). | P2 | `income-tax-ir1.spec.ts` (11 tests; 2 mutaciones detectadas) |
| D-07 | **IR-18** | — | — | — | **no implementado** | **No hay fuente oficial archivada.** Esta revisión no puede confirmar el alcance del formulario y no lo describe para no inventarlo. Antes de priorizarlo hay que descargar el formulario y su instructivo de dgii.gov.do. | P3 hasta confirmar | Ninguna |
| D-08 | Declaración informativa sin operaciones (606/607/608 vacíos) | Instructivo 606: «En aquellos casos en que no se tengan operaciones, deberán remitirse los Formatos 606, 607 y 608 de manera informativa» | Todos | Un período vacío produce la cabecera con 0 registros | implementado; probado localmente | La presentación informativa se hace en la Oficina Virtual, no con el archivo | — | `returns.spec.ts` («counts no records when the period is empty») |

## 5. Regímenes especiales

| # | Obligación | Base legal | Quién | Funcionalidad | Estado | Brecha | Prioridad |
|---|---|---|---|---|---|---|---|
| R-01 | **RST** para quien vende: el filer está en el Régimen Simplificado | Ley 11-92 art. 290; art. 340 d) modificado por el art. 35 de la Ley 30-26 (el RST se extiende al ITBIS; el procedimiento y los formularios se fijan por reglamento) | Pequeños contribuyentes acogidos | — | **no implementado** | El reglamento que fija el procedimiento, la frecuencia y los formularios del RST para el ITBIS **no está archivado**. Sin él no se puede diseñar el borrador. | P2 |
| R-02 | **RST** para quien compra: compras a proveedores del RST (IT-1 casillas 44-46 y 53-55) | Instructivo IT-1 2020 | Compradores | El borrador del IT-1 nombra las casillas y las deja a mano | parcial (casillas manuales) | El proveedor no se marca como RST, así que no se calculan | P2 |
| R-03 | **Percepción de ITBIS a importadores informales** (art. 354-1, introducido por el art. 34 de la Ley 30-26) | Ley 30-26 art. 34 | La DGA la aplica en aduana a quien importa sin estar inscrito en el RNC como sujeto del ITBIS (párr. I y II) | IT-1 Anexo A casilla 32 «ITBIS percibido» en 0, marcada «no habilitada» | parcial | **Corrección de la auditoría anterior.** La percepción la cobra la DGA a importadores **no inscritos**. Un cliente de Virtex está inscrito, así que no es sujeto de percepción y Virtex no tiene nada que cobrar ni retener. Solo el párrafo IV toca al producto: quien fue importador informal y se inscribe puede acreditar lo percibido en su IT-1 (casilla 32). Ese valor hoy se digita a mano. Las normas conjuntas DGII-DGA del párrafo V no están archivadas. | P3 |

## 6. Seguridad social

| # | Obligación | Base legal | Funcionalidad | Estado | Evidencia |
|---|---|---|---|---|---|
| S-01 | Novedades y archivo SUIR de la TSS | Ley 87-01; documentación en `13-seguridad-social/` | `social-security.ts` (novedades, SUIR) | implementado; probado localmente; NV en la SUIR | `returns.spec.ts` («TSS — seguridad social») |

## 7. Pruebas de formato

Los tests de formato ya existían y cubren lo que la misión pide. Esta revisión los ejecutó:

```
npx jest --config apps/backend/api/jest.config.cts --testPathPatterns 'markets/do'
Test Suites: 11 passed, 11 total
Tests:       154 passed, 154 total
```

Tras añadir el IR-1 (14/12/2026):

```
Test Suites: 12 passed, 12 total
Tests:       165 passed, 165 total
```

| Archivo de test | Tests | Qué fija |
|---|---|---|
| `returns/returns.spec.ts` | 57 | 606, 607, 607-FC, 608, 609, dispensa y TSS: diseño de registro byte a byte, validaciones de rechazo y CRLF |
| `returns/itbis-it1.spec.ts` | 21 | Casillas y fórmulas del IT-1 y del Anexo A; notas de crédito después de 30 días |
| `returns/withholdings-ir17.spec.ts` | 9 | IR-17 |
| `returns/income-tax-advances.spec.ts` | 8 | Anticipos antes y después de la Ley 30-26 |
| `returns/state-withholdings-623.spec.ts` | 8 | 623 posicional |
| `returns/income-tax-ir2.spec.ts` | 6 | IR-2 |
| `returns/income-tax-ir1.spec.ts` | 11 | IR-1: casillas, escalas de la plantilla contrastadas con el art. 296, anticipos, topes y rechazos |
| `returns/payroll-ir3.spec.ts` | 5 | IR-3 |
| `purchases.spec.ts` | 4 | NCF recibido |

Los tests de formato de los archivos de envío no cambiaron; el IR-1 trae los suyos. La brecha que queda no la cierra un test local: es pasar los archivos por la herramienta de pre-validación de la DGII.

## 8. Acciones pendientes, por responsable

| Acción | Responsable | Por qué no se hizo aquí |
|---|---|---|
| Cargar un 606 y un 607 reales en la herramienta de pre-validación de la DGII y archivar el resultado | Contador o usuario con Excel en Windows | Macro de Excel; no ejecutable en este entorno |
| Certificación e-CF en TesteCF con certificado real de persona jurídica | Titular del RNC (ver `protocolo-certificacion-ecf.md`) | Requiere certificado y credenciales del titular |
| Descargar y archivar el formulario IR-18, el reglamento del RST para ITBIS y las normas DGII-DGA del art. 354-1. Confirmar en dgii.gov.do que el IR-1 Versión 2018 sigue siendo la plantilla vigente. | Equipo fiscal | Sin fuente oficial archivada; no se infiere su contenido. El IR-1 y el IR-2 2018 se archivaron el 14/12/2026 (DEC-09, DEC-10). |
| Revisión de un contador de I-05 (tasa del 30 %), I-06 y D-04 | Contador local | Criterio profesional |

## 9. Fuentes aportadas el 14/12/2026 y su vigencia

| Archivo | Resultado de la verificación | Uso |
|---|---|---|
| `IR-1-2018.zip`: formulario IR-1 Versión 2018 e instructivo (PDF de febrero de 2021) | ZIP íntegro. Archivado como DEC-09, DEC-09a y DEC-09b, con SHA-256 y volcado de texto. **Vigente para los ejercicios 2017 a 2026**, por dos razones: su escala, con exención de RD$416,220, es la del art. 296 hasta el ejercicio 2026, y la Ley 30-26 (art. 10) la cambia «a partir del ejercicio fiscal 2027». No se encontró una versión posterior del formulario, pero no se pudo confirmar en dgii.gov.do porque responde 403 a este entorno. | Base del borrador IR-1. La aritmética sale de las fórmulas de la plantilla (celdas V22, AC26 y AC28, y la hoja «Anticipos»). |
| `IR-2-2026_1.zip` | **Idéntico byte a byte** al `IR-2-2026.zip` ya archivado (DEC-08). No se duplicó. | El borrador IR-2 ya lo usa. |
| `IR-2-2018.zip`: formulario IR-2 Versión 2018 e instructivo de marzo de 2022 | Archivado como DEC-10, DEC-10a y DEC-10b. El **formulario está sustituido** por la Versión 2026, así que es histórico. El **instructivo sigue siendo útil para entender las casillas**, pero su «tasa aplicable es de un 27 %» ya no es completa: la Ley 30-26 (art. 15) fija 30 % desde 2026 para ingresos de RD$1,000 millones o más, como ya aplica el borrador IR-2. | Solo referencia. |

**Defecto en la plantilla oficial del IR-1.** El tope de la casilla 7 (gastos educativos) es `AC23*0.25`, una celda vacía, así que la plantilla siempre deja la casilla en 0. El borrador aplica el tope que dicen la etiqueta de la casilla y el instructivo: 10 % de las casillas 5 − 6 y 25 % de la exención contributiva. *Verificar con contador local.*

**Diferencia de centavos con la ley.** La plantilla usa acumulados de 31,216.35, 79,775.15, 93,649.35 y 142,208.15, donde la tabla del art. 296 dice 31,216 y 79,776. El borrador sigue la plantilla, que es lo que se presenta. La diferencia con la ley es menor de RD$1 y está cubierta por un test.

**Confirmación de la escala de 2027.** La escala de la Ley 30-26 que el producto ya tenía en la base de datos (migración `1789950000000`, marcada «por verificar») coincide con el texto oficial archivado de la ley, art. 10: 480,000 / 685,000 / 910,000 / 4,800,000, con acumulados de 30,750 / 75,750 / 1,048,250.
