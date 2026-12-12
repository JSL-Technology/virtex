# Seguimiento de la auditoría integral RD (2026-12-10)

Rama: `claude/software-audit-dominican-republic-usb7d0`. Estado de cada hallazgo crítico tras los cambios de código.

La verificación de vigencia de cada regla implementada, con su evidencia, está en [`../VIGENCIA.md`](../VIGENCIA.md).

| Hallazgo | Estado | Commit | Qué se hizo / qué falta |
|---|---|---|---|
| C-01 / C-02 / C-10 | **Resuelto** (C-10 parcial) | `1700756f` | Constructor e-CF conforme al XSD de los 10 tipos, catálogos oficiales y `verify:ecf` honesto. Detalle en [`fase-1/`](fase-1/README.md). |
| CI en rojo | **Corregido en código; resultado remoto sin confirmar** | `48301121` | Timestamp de migración duplicado (impedía `migration:run` y causaba todos los fallos «relation does not exist»), decorador `@InModule`, import mal escrito, tokens de diseño, justificaciones de rutas, advisories (`unzipper`, `tar`, `css-what`) y una supresión de CodeQL sin uso. Localmente: migraciones desde cero, `verify:rls`, `verify:boot`, `verify:upgrade-path` en verde. No se vio una ejecución de Actions sobre esta rama. |
| C-05 ANECF | **Resuelto** | `b65b9df0` | Estructura `ANECF` del XSD (encabezado con total, detalle por tipo con rangos). ACECF y ANECF se validan contra el XSD antes de firmar; `verify:ecf` los firma y valida. |
| C-03 RFCE | **Resuelto** | `3823547f` | E32 por debajo de RD$250 000: resumen RFCE al host `fc.dgii.gov.do` (`recepcionfc`), consulta `consultarfce`, QR `ConsultaTimbreFC` de 4 parámetros. Rutas oficiales de la *Descripción Técnica* para los tres ambientes. El E32 completo se conserva para el envío posterior que exige la norma. |
| C-04 Receptor | **Resuelto**, autenticación opcional incluida | `1e7a83d9` | `POST …/fe/recepcion/api/ecf` devuelve ARECF firmado (motivos 1–4: esquema, firma, duplicado, RNC comprador); `POST …/fe/aprobacioncomercial/api/ecf` recibe ACECF. Tabla `received_fiscal_documents` con RLS. Consulta `GET einvoicing/received`. |
| C-07 Ley 30-26 / NG 02-2026 | **Resuelto** (citas a confirmar con Gaceta Oficial) | `e1e01cec`, `847f8402` | Retención de ISR a personas físicas por servicios: 10 % hasta 30-jun-2026, 15 % desde 1-jul-2026. Retención de ITBIS entre sociedades por tipo de servicio (NG 02-05, 07-09, 13-07: 30 % / 100 %), con la excepción de la NG 02-2026 cuando el proveedor factura con e-CF. |
| C-08 Salario mínimo cotizable | **Falso positivo de la auditoría** | — | La migración `1789390000000` ya tenía RD$23 223 desde 1-feb-2026. Errata en `INFORME.md`. |
| C-06 e-CF en el POS | **Resuelto**, modo sin conexión incluido | `eef589b4`, `88155ecb`, `685560d9`, `9b135cde` | La caja emite E32 cuando hay rango e-NCF vigente (B02 solo sin él), comprueba certificado y transmisión antes de gastar el número, y deja el envío en el outbox con la venta. El ticket imprime título por tipo, e-NCF, QR (≥ 22 mm), código de seguridad y la «Fecha de Firma Digital» tal como se firmó (*Informe Técnico* §18.2.3). **Devoluciones**: total o parcial, de cualquier turno (búsqueda por e-NCF/NCF), con nota de crédito E34 (o B04 en papel) que cita el comprobante, reembolso desde la gaveta del turno abierto, reingreso al inventario al costo del kárdex, asientos propios, 607 y comprobante impreso con firma del cliente. |
| Ley 30-26: escala ISR asalariados 2027 | **Resuelto** (cifras a confirmar con Gaceta / Aviso 10-26) | `44ca2c8a` | Exento RD$480 000; 15/20/25 %; nuevo 27 % sobre RD$4 800 000; desde 1-ene-2027. Prueba que cruza el cambio de año con los datos sembrados. |
| Formato 609 | **Resuelto** | `5ac5a778` | Reescrito con los 13 campos de la herramienta oficial de la DGII (antes 5, ilegibles por la herramienta). Tres datos nuevos en la factura de proveedor del exterior; códigos de país de la propia herramienta; rechazo con los campos que faltan. |
| Formatos 606 / 607 / 608 | **Resuelto** | `7e718a46` | Cotejados con las macros de las herramientas oficiales de la DGII. El tipo de ingreso de la 607 es el mismo que declaró cada e-CF (`TipoIngresos`, 01 si la empresa no indicó otro), para que el reporte nunca contradiga los documentos. |
| Contingencia e-CF | **Resuelto** | `90749014`, `daf4f418` | Por conectividad o indisponibilidad de la DGII (Decreto 587-24, arts. 40.1 y 43) y declarada (arts. 40.2–42): la serie B solo se emite bajo contingencia declarada, con plazo, y cada B queda pendiente de su e-CF de reemplazo. |
| Nota de crédito > 30 días | **Resuelto** (aceptación del E34 tardío a verificar en certificación) | `685560d9` | Fuera de la ventana de 30 días la nota devuelve solo el precio, sin ITBIS (Reglamento 293-11, arts. 8 y 28; Código Tributario, art. 338; DGII, Consultas 18-2024 y 5-2025; la 22-2022, sobre reposición por garantía, solo remite a los arts. 8 y 28 y no fija el plazo), con `IndicadorNotaCredito` = 1. Regla de mercado (`creditNoteTaxRefundWindowDays`), aplicada a facturas y a devoluciones de caja; los demás países devuelven siempre el impuesto. Una nota total tardía no anula la factura: el ITBIS sigue en su saldo. |
| Nota de un B01 por un emisor electrónico | **Resuelto** | `685560d9` | Fuera de contingencia, la nota de crédito o débito de un comprobante de papel sale como E34/E33 (Formato e-CF, nota 79), en vez de quedar bloqueada por exigir un B04/B03 que ya no puede emitir. |
| Aislamiento entre inquilinos | **Corregido** | `685560d9` | Seis claves foráneas añadidas en esta rama (envíos fiscales de la caja y de la contingencia, devoluciones) carecían de la guarda «mismo inquilino»; la migración `SameTenantGuardsTillAndContingency` la instala. |
| Neutralidad por país | **Corregido** | `685560d9` | El controlador del receptor pasa al paquete del régimen DGII; los tipos de documento recibido usan nombres neutros (`FISCAL_DOCUMENT`, `COMMERCIAL_APPROVAL`) con migración; claves de traducción con vocabulario dominicano movidas a su ámbito. `verify:country-neutrality` vuelve a 0. |
| C-09 Certificación DGII | **No se resuelve con código** | — | Ver abajo. |

## C-06: lo que falta

- ~~Modo sin conexión de la caja~~ **Resuelto** (`9b135cde`). Con el turno abierto, cada terminal
  reserva 20 comprobantes serie B (tabla `pos_offline_numbers`, con RLS). Sin red, la caja vende con
  ellos y guarda la venta en IndexedDB, y al volver la conexión la envía con la misma clave de
  idempotencia. El servidor comprueba que el número estaba reservado por esa terminal, sin usar ni
  vencer; que la hora está dentro del turno y no adelantada; y que la serie B está permitida en esa
  fecha (contingencia, Decreto 587-24 arts. 40–43). La venta queda fechada en el momento real, y la
  caja no acepta crédito fiscal (RNC del comprador) sin conexión.
- ~~Comprador con RNC en caja (E31)~~ **Resuelto**: la caja captura nombre e identificación fiscal del
  comprador cuando el mercado ofrece comprobante de crédito fiscal (`buyerTaxIdAccepted`), valida el
  dígito verificador (RNC/cédula), emite E31 (o B01 en contingencia/sin rango electrónico) y rechaza la
  venta si no puede: no entrega un consumo a quien pidió crédito fiscal. La venta guarda
  `customer_tax_id` (CHECK: no hay identificación sin nombre), el ticket imprime «RNC Comprador» y el 607
  la lleva como línea propia con el RNC, sin importar el monto.
- Verificar en certificación que la DGII acepta las líneas de un E34 tardío como exentas
  (`IndicadorFacturacion` 4) junto con `IndicadorNotaCredito` 1: la norma dice qué se devuelve, no
  cómo se codifica la línea.

## C-04: autenticación del receptor (servicio opcional)

Implementada según la *Descripción Técnica Emisores Electrónicos* (en `docs/fiscal/do-republica-dominicana/01-tecnica/`):

- `GET …/fe/autenticacion/api/semilla` devuelve un `SemillaModel` (`valor`, `fecha`). La semilla no se almacena: lleva
  32 bytes aleatorios, su instante de emisión y un HMAC ligado al RNC del receptor; vive 5 minutos y se canjea una
  sola vez (reserva atómica en Redis, válida entre réplicas).
- `POST …/fe/autenticacion/api/validacioncertificado` (multipart `xml`) exige una firma XMLDSig válida sobre todo el
  documento y un certificado vigente que encadene a las CA autorizadas configuradas para DO
  (`SIGNING_TRUSTED_CA_BUNDLE_DO`, el mismo almacén con el que se valida el certificado propio). Responde
  `{token, expira, expedido}` en JSON, o `RespuestaAutenticacion` en XML si `Accept` lo pide; fechas
  `yyyy-MM-ddTHH:mm:ssZ`. El token es un JWT HS256 de 1 hora, con clave derivada por HKDF y audiencia el RNC del receptor.
- Recepción y aprobación comercial exigen `Authorization: Bearer` solo si la empresa **declaró** la autenticación
  (`fiscal_regime_settings.inbound_authentication`, desactivada por defecto). Un rechazo responde 401 con
  `WWW-Authenticate` (RFC 6750).
- Las rutas `/fe/…` se aceptan sin distinguir mayúsculas de minúsculas, como exige el estándar («No ser sensibles a
  mayúsculas o minúsculas»).
- Ajustes → Fiscal muestra las URLs que se registran en el portal de la DGII y el interruptor de la declaración.

Pruebas: `dgii-receptor-auth.service.spec.ts`, `dgii-receptor.http.spec.ts` (Fastify real),
`dgii-receptor.integration.spec.ts` (PostgreSQL, XSD y certificados de prueba) y `receptor-services-card.component.spec.ts`.

## IT-1: borrador de la declaración del ITBIS y su Anexo A

El IT-1 no se sube como archivo: se digita en la Oficina Virtual después del 606 y el 607, a más tardar el día 20 del
mes siguiente, y el emisor de e-CF completa a mano las casillas 1 a 8 del Anexo A. El producto genera ahora, como
formato `IT-1` del mercado DO (`markets/do/returns/itbis-it1.ts`), un borrador casilla por casilla con la numeración
y las fórmulas del instructivo IT-1 2020, edición actualizada del 21/07/2026 (archivado en
`docs/fiscal/do-republica-dominicana/12-declaraciones/` junto a los de 2018 y 2019). El 12/12/2026 se cotejó el borrador
contra esa edición: la numeración no cambia; se actualizaron los nombres (RST en lugar de PST en 44-46 y 53-55, tipos
e-CF en las casillas 1 a 8 del Anexo A), el aviso de recargos (3 % + 1.10 %; 10 % + 4 % solo para deudas anteriores a
junio de 2026) y se añadió el aviso de abril para las casillas 56 y 57 (la OFV no las llena; se digitan al 75 % o 100 %):

- **Anexo A, II a V y VIII**: comprobantes por tipo (cantidad y monto), por forma de pago, por tipo de ingreso;
  retenciones sufridas (Estado en la 31, el resto en la 29); notas de crédito de más de 30 días (casillas 9 y 43,
  art. 338 CT; Reglamento 293-11, art. 8; Consultas DGII 18-2024 y 5-2025); compras a regímenes especiales (44).
- **IT-1, II**: el reparto sale de las líneas guardadas, nunca de los totales: exportaciones de bienes y de servicios,
  exentas art. 343, exentas por destino, gravadas por tasa (18 %, 16 %, 9 %, 8 %). Una nota sigue al comprobante
  que modifica; la nota tardía no reduce ninguna tasa.
- **Anexo A, IX**: ITBIS llevado al costo (47), sujeto a proporcionalidad (53), deducible (50/51), coeficiente (54)
  con la fórmula del instructivo, y casilla 56 por columnas.
- **IT-1, III a V y A a C**: liquidación, saldo a favor, retenciones hechas (personas físicas, sociedades 100 % y 30 %,
  comprobantes de compras) con la regla de pago del 606, y comprobación de la casilla 60 contra el ITBIS retenido
  del 606.
- **No calcula** recargos ni intereses: la Ley 30-26 sustituyó el 10 % + 4 % del instructivo por 3 % por mes o
  fracción (tope 100 %) más 1,10 % mensual; lo dice el borrador y remite a la calculadora de la DGII.
- **Rechaza** en lugar de adivinar: comprobantes sin líneas (facturas guardadas sin ellas, tickets antiguos sin tasa),
  tasas que el formulario no tiene y tipos que no son venta. **Avisa** de todo lo que se digita a mano (tarjetas
  Norma 08-04, constructoras, comisionistas, importaciones, saldo anterior, PST, ISFL) y de cada descuadre.

Para ello el dataset de declaraciones (`ReturnSalesRecord`) lleva ahora las líneas de cada comprobante (facturas,
tickets y devoluciones de caja) y la marca de nota de crédito tardía, calculada con la misma regla y las mismas fechas
que al emitirla.

Pruebas: `itbis-it1.spec.ts` (16 casos calculados a mano desde el instructivo), y contra PostgreSQL
`dgii-reports.integration.spec.ts` (nota tardía de factura a 66 días) y `compliance-till-sales.spec.ts` (devolución
de caja a tiempo y tardía).

## 623: retenciones del Estado (resuelto)

- Generador posicional idéntico al de la herramienta oficial de la DGII
  (`FormatoenvioRetencionesEstado623.xls` v1.5.1, macro `ExportToTextFile`): cabecera de 50 caracteres
  y líneas de 120, todas terminadas en CRLF. Lo presenta el **proveedor** al que el Estado retuvo el 5 %
  del ISR; la DGII lo lleva al IR-2, casilla 14 ([Comunidad de Ayuda DGII](https://ayuda.dgii.gov.do/conversations/discusiones/retenciones-del-estado/66c0a324dac62338bfc1a7d6)).
- Lee los cobros a clientes registrados como «Gobierno» con ISR retenido, fechados por el cobro (un
  cobro anulado no retuvo nada). Período = mes de la retención, porque la validación de la herramienta
  exige que caiga en el año fiscal declarado.
- Nuevo tipo de declaración **anual** (`periodicity: 'ANNUAL'`, `closingMonths`): se pide por el mes de
  cierre (marzo, junio, septiembre o diciembre) y cubre los doce meses que terminan ahí; la nómina
  también responde por un año (`months`).
- Rechaza lo que la herramienta rechazaría (RNC de la entidad, referencia, tipo distinto de
  transferencia/cheque, banco), citando sus números de columna.
- **Defecto corregido**: la pantalla de declaraciones solo ofrecía las del calendario y las «a
  solicitud»; el IT-1 y las novedades TSS se generaban en el servidor pero no se podían descargar
  desde la interfaz. Ahora toda declaración no rastreada tiene su panel.
- *Verificar con contabilidad*: el «Banco» que pide la herramienta se llena con el banco de la cuenta
  donde se depositó el cobro; el instructivo no dice de qué banco se trata.

## Retención de ISR a pagos al exterior (resuelto)

- La factura de proveedor del exterior lleva un **concepto de retención** (`foreignWithholdingConcept`):
  general, regalías, software/publicidad en línea/datos, fletes, dividendos, intereses o «no sujeto».
  Sin concepto no se retiene nada en automático (la retención al exterior depende del concepto y un
  porcentaje genérico sería una suposición).
- Regímenes por fecha (guía DGII «Retenciones ISR ITBIS», diciembre 2026, archivada en
  `09-normativa-complementaria/`): 27 % general; **30 %** cuando el pago supera RD$1,000 millones entre
  el 1-jul-2026 y el 31-dic-2028 (Ley 30-26, art. 20; IR-17 casilla 24); regalías y servicios digitales
  27 % hasta el 30-jun-2026 y **15 %** desde el 1-jul-2026 (arts. 305-1 y 305-2); fletes 2.7 %
  (27 % sobre el 10 %); dividendos e intereses 10 %.
- El umbral se compara con la base **en moneda de la empresa** (tasa de cambio del día de la factura).
  Al cambiar el concepto en un borrador, la retención se recalcula.

## IR-17 e IR-3 (borradores)

- **IR-17**: desde `0747f2cc`, el borrador sigue casilla por casilla la plantilla oficial versión 2026
  (1–37, DEC-05); lo que sigue describe la primera versión. Borrador mensual por concepto y tasa. Lee las retenciones de ISR a suplidores locales
  pagadas en el período (misma regla que el 606 y el IT-1), clasificadas por el «tipo de retención en
  ISR» del 606, y los pagos al exterior del 609 por su concepto. Señala cada retención cuya tasa no
  coincide con la vigente en su fecha (Ley 30-26 desde el 1-jul-2026) y declara lo retenido. Rechaza
  si una retención no tiene tipo. Solo numera las casillas confirmadas por la DGII (17, 18 y 24): el
  formulario oficial no se pudo obtener (ver `_fuentes`). *Verificar con contador local* la casilla
  de cada otro concepto. No calcula retribuciones complementarias ni recargos/intereses.
- **IR-3**: la DGII lo genera desde la nómina cargada en el SUIR de la TSS; el producto entrega un
  borrador de **conciliación** (totales y detalle por empleado: bruto, base gravada, ISR) desde la
  nómina aprobada, con permiso `payroll:view`.

## e-CF recibido → factura de proveedor (resuelto)

- Pantalla **Compras > Documentos electrónicos recibidos**: los e-CF de proveedores que el receptor
  aceptó (ARECF Estado 0), con su suplidor y la factura ya registrada desde cada uno; por defecto,
  solo los pendientes.
- «Registrar factura» abre el formulario de factura de proveedor lleno **desde el documento firmado**,
  leído campo por campo (sin IA): suplidor, e-NCF, NCF modificado (notas 33/34), fechas, forma de pago
  del 606 (desde `TipoPago`/`FormaPago`; dos formas = mixto 07), líneas, ITBIS, propina legal (código
  001 del Cuadro I), ISC (códigos 006–039) y otros impuestos. Un precio con ITBIS incluido
  (`IndicadorMontoGravado` 1) se lleva a su base. El XML queda como evidencia de la factura.
- Pasa por la misma revisión que un documento capturado: RNC del suplidor, forma del e-NCF,
  aritmética, duplicados (mismo suplidor y número) y asignación de cuentas por historial.
- No se registran como compra: aprobaciones comerciales, e-CF no recibidos, ni los tipos que emite el
  propio comprador (41, 43, 47). La clasificación del 606 (tipo de bienes y servicios, retención) la
  elige la empresa: el documento del proveedor no la dice.
- El lector se prueba contra los e-CF que el propio constructor genera (válidos contra el XSD de la
  DGII); el listado y la sugerencia, contra el esquema migrado de PostgreSQL.

## Ley 30-26: ISR de sociedades, anticipos y depreciación acelerada (resuelto)

Leído del texto publicado de la ley (archivado en `09-normativa-complementaria/Ley30-26_texto-publicado.pdf`;
copia no oficial, verificar contra la Gaceta Oficial):

- **Tasa** (art. 15 → CT art. 297): 27 %; en los períodos 2026, 2027 y 2028, 30 % para quien presente
  ingresos «a partir de» RD$1,000 millones. Función `corporateIncomeTaxRate`, con pruebas en los bordes.
- **Anticipos** (art. 23 → CT art. 314, **en vigor desde el período fiscal 2027**): nuevo borrador
  mensual «Anticipo del ISR». Pide los datos de la declaración anterior (ingresos brutos e impuesto
  liquidado), el tamaño MIPYMES y el mes de cierre fiscal. Microempresas y sector agropecuario exentos;
  pequeñas, 100 % del impuesto en los meses 6/9/12 (50/30/20 %); medianas y grandes, por tasa efectiva
  (≤ 1,5 %: 1,5 % de los ingresos en doce cuotas; > 1,5 %: doceava parte del impuesto). Para 2026 aplica
  el régimen anterior (regla de tasa efectiva para todos) y el borrador lo advierte. No calcula la base
  de comisiones (párrafo I) ni la reducción a solicitud (párrafo VI).
- **Depreciación acelerada** (art. 24 → CT art. 287 e) IX): categorías `DO-2-ACC` (50 %) y `DO-3-ACC`
  (30 %), el doble de la tasa, para maquinaria industrial nueva de los capítulos 84 y 85, con vida útil
  de 5 años o más y que no sean piezas. Se ofrecen pero no se crean solas en cada empresa: solo aplican a
  los bienes que la DGII liste por norma general.
- **IR-2**: borrador anual desde `e4939731`, según la plantilla 2026 (DEC-08). Calcula las casillas A, B y
  1–33 y la hoja Activo desde los saldos del ejercicio sin asientos de cierre. Los ajustes fiscales,
  las pérdidas compensables, los anticipos pagados y los créditos los digita la empresa. Se rechaza si
  el catálogo no está clasificado o no hay movimientos.

## SUIR (autodeterminación TSS): corregido lo que no depende del formato

- **Defecto corregido**: el archivo escribía una línea por volante, así que una nómina quincenal
  declaraba dos veces a cada trabajador. Ahora va un registro por trabajador y período, con salario
  cotizable y aportes sumados de todas las nóminas aprobadas del mes. El borrador del IR-3 aplica la
  misma agrupación.
- Un trabajador sin NSS ni cédula se rechaza nombrándolo, en vez de exportarse en blanco: la TSS
  rechaza el archivo completo.
- **Resuelto después** (`22774427`): con el instructivo y las plantillas oficiales que aportó el
  usuario (SS-01, SS-02), los archivos AM y Novedades salen en el formato de la TSS. Lo que sigue es
  el estado anterior.
- **Pendiente, sin cambios**: el orden y el ancho exactos de los campos del archivo AM (registros E/D/S).
  La especificación oficial no se pudo obtener: el instructivo «Archivos de la TSS» enlazado responde 404,
  la copia en studylib (v2.0, 2010) responde 429, y las demás fuentes son de terceros. Inventar
  posiciones sería peor que el aviso actual. Se completa con el instructivo vigente del SUIR Plus.

## C-09: certificación

Requiere el RNC del contribuyente, su certificado digital real, el portal de certificación de la DGII y el set de
pruebas que la DGII asigna (TesteCF → CerteCF → declaración jurada). Es un proceso administrativo con interacción
humana; el código deja el producto listo para empezarlo, pero ninguna prueba local lo sustituye.

## Otros pendientes detectados

- Confirmar en Gaceta Oficial las citas de la Ley 30-26 (art. 17, escala 2027) y del Decreto 293-11 (régimen ITBIS 100 %).
- Confirmar que CI queda en verde en la próxima ejecución sobre `main` o un PR. Localmente, con el
  entorno del propio `ci.yml` sobre una base nueva, pasan todos los `verify:*` salvo dos que dependen
  del contenedor: `verify:security` (necesita `npm ci --prefix apps/desktop`) y la suite del sandbox
  de extensiones (`isolated-vm` no carga aquí). Ninguno de los dos toca código de esta rama.
- IR-17, IR-3 e IR-2: borradores (ver arriba). Del IT-1 queda lo que se digita a mano (ver «IT-1: borrador» arriba).
