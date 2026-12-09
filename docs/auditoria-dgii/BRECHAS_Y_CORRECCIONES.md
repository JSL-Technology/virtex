# Brechas y correcciones

**Fecha:** 2026-12-09 · **Commit:** `df1edb40` · Todas las brechas están en estado de resolución **ABIERTA**.

## Metodología de clasificación

- **Impacto (I):** 4 = invalida un comprobante, pierde evidencia fiscal o impide la certificación; 3 = rechazo probable de documentos o exposición de datos sensibles; 2 = degrada la operación o el cumplimiento sin invalidar documentos; 1 = menor.
- **Probabilidad (P):** 4 = ocurre siempre que se ejerce el flujo; 3 = probable; 2 = posible; 1 = rara.
- **Severidad:** I×P ≥ 12 → CRÍTICA; 8–11 → ALTA; 4–7 → MEDIA; ≤ 3 → BAJA. **Regla adicional:** una brecha que por sí sola impide completar la certificación como emisor o la solicitud PSFE es CRÍTICA, sea cual sea su producto.
- **Evidencia:** E2 = código; E3 = ejecución; «pendiente de contraste» = la conclusión depende de un documento oficial que no se pudo descargar (BLQ-01).
- **Esfuerzo:** estimación del equipo auditor en semanas-persona de un ingeniero con experiencia en el código. Es orientativa y no compromete fechas.

## Resumen

| Severidad | Brechas |
| --- | --- |
| CRÍTICA | BR-001, 002, 003, 004, 005, 006, 007, 008, 009, 011, 012 |
| ALTA | BR-010, 013, 014, 015, 016, 017, 018, 019, 020 |
| MEDIA | BR-021, 022, 023, 024, 025, 027 |
| BAJA | BR-026 |

---

## CRÍTICAS

### BR-001 · No existe validación contra los XSD oficiales
- **Evidencia:** E2/E3. No hay ningún `.xsd` en el repositorio (`find . -iname '*.xsd'` no encuentra nada). `tools/verify/ecf-conformance.ts` valida con `EcfValidatorService`, que son las reglas del propio producto. Ninguna dependencia valida XSD.
- **Requisito:** ECF-010…019. **Norma:** Formato e-CF v1.0 y XSD e-CF 31…47 (DOC-14, DOC-19…28).
- **Causa probable:** la estructura se escribió a partir del formato en prosa, sin los esquemas.
- **Consecuencia:** el producto no tiene forma de saber, antes de enviarlo, si un documento es estructuralmente válido. `verify:ecf` informa «conforme al formato de la DGII» sin haberlo comprobado.
- **Tipo de riesgo:** técnico y fiscal. **I 4 × P 4 = 16.**
- **Archivos:** `regimes/do/ecf-xml-builder.service.ts`, `ecf-validator.service.ts`, `tools/verify/ecf-conformance.ts`.
- **Solución:** incorporar los 15 XSD oficiales (BLQ-01); validar cada documento contra su XSD antes de firmarlo (por ejemplo con `libxmljs2` o un servicio `xmllint`); añadir a CI una prueba que valide contra el XSD una muestra de cada tipo y de cada caso condicional.
- **Dependencias:** BLQ-01. **Esfuerzo:** 1–2 s-p. **Aceptación:** XML de muestra de los 10 tipos (más RFCE, ARECF, ACECF y ANECF) validan con `xmllint --schema` en CI, y un XML deliberadamente inválido falla.

### BR-002 · No hay Resumen de Factura de Consumo (RFCE) y el enrutamiento del E32 ignora el umbral
- **Evidencia:** E2. `grep -r RFCE` no encuentra ningún constructor. `dgii-transport.service.ts` envía **todo** E32, sea cual sea su monto, a `receptionConsumo`, y le envía el e-CF completo firmado. El validador sí conoce el umbral de 250 000 (`CONSUMO_BUYER_THRESHOLD`), pero solo para exigir el RNC del comprador.
- **Requisito:** ECF-032, ECF-033. **Norma:** Formato RFCE v1.0 (DOC-18, DOC-29); Informe Técnico (DOC-01) — pendiente de contraste.
- **Consecuencia (hipótesis a confirmar):** según el conocimiento previo del equipo auditor, una factura de consumo por debajo del umbral se reporta con un RFCE (otro XML, con el código de seguridad del e-CF) al servicio de factura de consumo, y una por encima se envía completa al servicio de recepción ordinario. Si es así, **ningún E32 llega bien:** los pequeños llevan el XML equivocado y los grandes van al servicio equivocado.
- **Tipo de riesgo:** fiscal y comercial (el comercio minorista es el segmento del POS). **I 4 × P 4 = 16.**
- **Archivos:** `dgii-transport.service.ts`, `dgii.adapter.ts`, nuevo `rfce-xml-builder`.
- **Solución:** constructor RFCE según DOC-18 y XSD; enrutamiento por tipo **y** por monto; el e-CF completo se firma y se conserva siempre; prueba de los dos lados del umbral.
- **Dependencias:** BR-001, BR-013. **Esfuerzo:** 1,5–2,5 s-p. **Aceptación:** un E32 de 1 000 DOP genera un RFCE que valida con su XSD y va a recepción FC; uno de 300 000 DOP va a recepción ordinaria; ambos aceptados en TesteCF.

### BR-003 · El emisor no expone los servicios web que la DGII exige a un emisor electrónico
- **Evidencia:** E2. No hay controlador ni ruta de recepción de e-CF de terceros, de recepción de aprobaciones comerciales ni de autenticación (semilla) para quien envía. Los controladores existentes (`einvoicing`, `einvoicing/regime`) son API internas del inquilino.
- **Requisito:** ECF-040…043. **Norma:** «Descripción Técnica Servicios Emisores Electrónicos» (DOC-03) — pendiente de contraste.
- **Consecuencia (hipótesis a confirmar):** en el intercambio entre contribuyentes, el emisor envía el e-CF al **receptor electrónico** a la URL que este publicó en el directorio de la DGII, y el receptor responde con un acuse de recibo y luego con la aprobación comercial. Sin estos servicios, los clientes del ERP no pueden recibir e-CF de sus proveedores por la vía oficial, y el proceso de certificación del emisor (DOC-13), que según el conocimiento del equipo auditor incluye registrar y probar esas URL, no se puede completar.
- **Arquitectura SaaS:** un PSFE expone estos servicios por cada contribuyente. Hay que resolver el enrutamiento por inquilino (URL por RNC), la autenticación del remitente y el aislamiento.
- **Tipo de riesgo:** regulatorio y comercial. **I 4 × P 4 = 16.**
- **Solución:** módulo de recepción multiinquilino: autenticación por semilla firmada del remitente, recepción de e-CF (validación XSD, verificación de firma y de RNC receptor, duplicados), emisión del ARECF (BR-004) y recepción del ACECF; publicación por RNC; límites de tamaño y de tasa; registro inmutable.
- **Dependencias:** BR-001, BR-004, BR-018. **Esfuerzo:** 4–6 s-p. **Aceptación:** los escenarios de recepción del proceso de certificación (DOC-13) superados en CerteCF.

### BR-004 · No hay acuse de recibo (ARECF)
- **Evidencia:** E2. Ningún constructor, ruta ni tabla de acuses; `grep ARECF` no encuentra nada en el código.
- **Requisito:** ECF-044. **Norma:** Formato Acuse de Recibo v1.0 (DOC-15, DOC-30).
- **I 4 × P 4 = 16.** **Esfuerzo:** 1 s-p (dentro de BR-003). **Aceptación:** ARECF que valida con su XSD, firmado y enviado en la recepción; prueba en CerteCF.

### BR-005 · En moneda extranjera los totales se declaran en la moneda de la transacción como si fueran pesos
- **Evidencia:** E2. En `dgii.adapter.ts`, `precioUnitario` es `line.price` y `montoTotal` de `OtraMoneda` es `invoice.total`. En `invoice.entity.ts` las dos están en **moneda de la transacción** («Document total in transaction currency»). El constructor calcula `Totales` a partir de los precios de línea sin aplicar `exchangeRate`.
- **Consecuencia:** en una factura de 1 000 USD con tasa 60, `Totales/MontoTotal` dice 1180.00 (que se lee como DOP) y `OtraMoneda/MontoTotalOtraMoneda` dice también 1180.00. El ITBIS declarado en pesos queda unas 60 veces por debajo. Es **una declaración fiscal errónea**, no un detalle de formato. (Que los totales principales van en DOP es la regla según el conocimiento previo del equipo auditor; confirmar con DOC-14.)
- **Tipo de riesgo:** fiscal y legal. **I 4 × P 3 = 12** (solo afecta a las facturas en divisa, pero siempre que hay una).
- **Archivos:** `dgii.adapter.ts` (`buildContext`), `ecf-xml-builder.service.ts`.
- **Solución:** convertir a DOP los montos de línea y los totales con la tasa del documento (con el redondeo que fije la DGII) y llevar los montos en divisa a `OtraMoneda` y `OtraMonedaDetalle`; prueba con la factura del ejemplo.
- **Esfuerzo:** 0,5–1 s-p. **Aceptación:** en la factura de prueba en USD, los totales en DOP valen 60 veces los montos en USD con el redondeo oficial, y valida con el XSD.
- **Mitigación inmediata:** bloquear la emisión de e-CF en divisa hasta corregirlo.

### BR-006 · Cada reintento vuelve a construir y a firmar el comprobante
- **Evidencia:** E2. `FiscalSubmissionService.process` llama a `build` y `seal` en **cada** intento (los estados `PENDING`, `ERROR`, `NOT_CONFIGURED` y `CONTINGENCY` son reintentables) y sobrescribe `payload`, `documentKey` y `verificationUrl`. `FechaHoraFirma` se fija al construir (`dayFirstTimestamp`).
- **Consecuencia:** en contingencia, el cliente recibe una representación impresa con un código de seguridad y un QR, y horas después la DGII recibe un documento firmado de nuevo, con **otra** firma, otro código y otra fecha de firma. El QR impreso no resolverá. Además se pierde el XML que se entregó primero: la evidencia queda sobrescrita.
- **Norma:** Instructivo de Contingencia (DOC-10, 15/10/2026) e Informe Técnico (DOC-01) — pendiente de contraste.
- **Tipo de riesgo:** fiscal y de integridad de la evidencia. **I 4 × P 3 = 12.**
- **Solución:** sellar una sola vez, en la emisión, y retransmitir exactamente los mismos bytes; solo se reconstruye si la DGII rechazó el documento, y entonces con un nuevo e-NCF o el procedimiento que fije la DGII. Historial inmutable de versiones (BR-022).
- **Esfuerzo:** 0,5–1 s-p. **Aceptación:** prueba en la que un envío en contingencia se reintenta tres veces y transmite los mismos bytes (mismo SHA-256) que se imprimieron.

### BR-007 · Borrar un inquilino borra en cascada sus comprobantes fiscales
- **Evidencia:** E2/E3. Las claves foráneas `invoices`, `fiscal_submissions`, `fiscal_document_events`, `fiscal_document_ranges` y `signing_certificates` → `organizations` son `ON DELETE CASCADE` (consulta a `pg_constraint`). La migración `1788700600000-TenantDeletionFinance` hizo posible borrar inquilinos a propósito. No hay ninguna regla de retención.
- **Norma:** obligación de conservar (Ley 11-92, art. 50, que según el conocimiento previo del equipo auditor fija diez años; normas de e-CF) — **por confirmar con asesoría jurídica**.
- **Consecuencia:** dar de baja a un cliente destruye el XML firmado, las respuestas de la DGII y los registros que el contribuyente y su proveedor deben conservar.
- **Tipo de riesgo:** legal y fiscal. **I 4 × P 3 = 12.**
- **Solución:** retención legal: archivo inmutable (almacenamiento con bloqueo de objetos) de XML, respuestas y acuses fuera del ciclo de vida del inquilino; borrado bloqueado mientras no venza el plazo; exportación entregada al contribuyente en la baja.
- **Esfuerzo:** 1,5–2,5 s-p. **Aceptación:** un intento de borrar un inquilino con comprobantes dentro del plazo se rechaza, y el archivo sobrevive a un borrado forzado en la base.

### BR-008 · Ningún contribuyente certificado; ninguna prueba contra la DGII
- **Evidencia:** ausencia de E6/E8. No hay registros de TesteCF ni de CerteCF, ni constancias de la DGII. El propio `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` (G3) lo reconoce.
- **Requisito:** EMI-010, PSFE-030. **I 4 × P 4 = 16.**
- **Solución:** cerrar BR-001 a BR-006 y BR-010 a BR-014; certificar primero a la propia empresa como emisor (DOC-13) y después a los pilotos (DOC-12).
- **Dependencias:** las anteriores y BLQ-02. **Aceptación:** constancia oficial de la DGII.

### BR-009 · Los requisitos institucionales del PSFE no están evidenciados
- **Evidencia:** no hay E7 en el repositorio: FI-GDF-017, documentación societaria, obligaciones al día, políticas aprobadas (seguridad, continuidad, respaldos, incidentes, soporte, SLA), página institucional, tres contribuyentes certificados.
- **Requisito:** PSFE-001…PSFE-031. **Norma:** Decreto 587-24, DOC-35…37 y DOC-40 — sin descargar.
- **I 4 × P 4 = 16.** **Solución:** ver PLAN_DE_CERTIFICACION.md, fases 3 y 4. **Aceptación:** expediente completo y revisado por asesoría jurídica antes de presentarlo.

### BR-011 · Desviaciones probables del formato e-CF en el XML generado
- **Evidencia:** E3 (TEST-024) más conocimiento previo, **pendiente de contraste** con DOC-14 y los XSD:
  1. `InformacionesAdicionales` lleva `CorreoEmisor`, y el formato no parece prever ese elemento ahí (`CorreoEmisor` ya va en `Emisor`).
  2. Orden en `IdDoc`: `TablaFormasPago` sale antes que `FechaLimitePago` y `TerminoPago`.
  3. `<SubDescuentoPorcentaje/>` vacío: un decimal vacío no valida.
  4. `MontoImpuestoSelectivoConsumoEspecifico` como hijo directo de `Item`, cuando el ISC parece ir en `TablaImpuestoAdicional`/`ImpuestosAdicionales` con su código.
  5. `MontoNoFacturable` se usa para el descuento global, cuando parece significar otra cosa. Hoy no se dispara (el adaptador pasa `descuentoGlobal: 0`), pero el constructor la admite.
  6. El E34 no emite `IndicadorNotaCredito`.
  7. Los campos y la obligatoriedad por tipo (41, 43, 44, 45, 46, 47) no están diferenciados: el mismo constructor sirve a todos, con pocas condiciones.
- **I 3 × P 4 = 12 → CRÍTICA.** Cada desviación provoca el rechazo de todos los documentos del caso afectado.
- **Solución:** reescribir el constructor contra los XSD, con una matriz de obligatoriedad por tipo y pruebas de cada condicional. **Esfuerzo:** 2–4 s-p. **Dependencias:** BR-001.

### BR-012 · La estructura del ANECF parece inventada
- **Evidencia:** E2. `buildSequenceVoid` produce `ANECF/Anulacion/{Version,RNC,…,InformacioneNCF[@Linea]/TipoAnulacion…}`. Según el conocimiento previo del equipo auditor, el formato oficial usa `Encabezado` y `DetalleAnulacion/Anulacion` con `NoLinea` y `TablaRangoSecuenciasAnuladaseNCF`. Pendiente de contraste con DOC-17 y DOC-31.
- **I 3 × P 4 = 12 → CRÍTICA**. **Solución:** reescribir contra el XSD. **Esfuerzo:** 0,5 s-p.

---

## ALTAS

### BR-010 · Un 401 o un 403 de la DGII se registra como rechazo definitivo
- **Evidencia:** E2. `dgii-transport.service.ts`, `sendEcf`: cualquier 4xx salvo 408 y 429 → `estado: 'Rechazado'` → `REJECTED`, que es terminal (`isTerminalStatus`). El token se guarda en caché con su `expira`, pero un token revocado o un reloj desfasado produce un 401.
- **Consecuencia:** un comprobante válido queda marcado como rechazado por la DGII sin que la DGII lo haya juzgado, y nunca se reintenta. **I 3 × P 3 = 9.**
- **Solución:** con 401 o 403, invalidar el token, autenticar de nuevo y reintentar una vez; si persiste, tratarlo como `ERROR` de configuración y no como rechazo. Solo cuentan como rechazo los códigos y mensajes que la DGII documente como tales (DOC-04).
- **Esfuerzo:** 0,5 s-p. **Aceptación:** TEST-030 automatizado.

### BR-013 · Los endpoints de la DGII no están verificados y algunos parecen incorrectos
- **Evidencia:** E2 (`dgii-endpoints.ts`, `dgii-transport.service.ts`). Pendiente de contraste con DOC-04. Hipótesis del equipo auditor:
  - recepción de factura de consumo y `ConsultaTimbreFC`: en otro host (`fc.dgii.gov.do`), no en `ecf.dgii.gov.do`;
  - aprobación comercial (`/aprobacioncomercial/api/RecepcionComercial`) y anulación (`/anulacionrangos/api/Anulacion`): rutas dudosas;
  - consulta de trackIds con los parámetros `RNC` y `ENCF`: el servicio podría esperar `RncEmisor` y `ENCF`. Con nombres distintos el parámetro no llega, y la protección contra duplicados de BR-006 falla **en silencio** (el error se traga y se reenvía).
- **I 3 × P 3 = 9.** **Solución:** fijar las rutas y los parámetros desde DOC-04 y probarlos en TesteCF. **Esfuerzo:** 0,5 s-p más pruebas.

### BR-014 · QR y código de seguridad de la factura de consumo sin distinción por umbral
- **Evidencia:** E2. `timbreUrl` usa `timbreConsumo` para **todo** E32 y con los mismos parámetros que el crédito fiscal. Pendiente de contraste con DOC-01 y DOC-02.
- **I 3 × P 3 = 9.** **Esfuerzo:** 0,5 s-p.

### BR-015 · La recepción de e-CF de proveedores es una captura con IA, no una recepción fiscal
- **Evidencia:** E2. `accounts-payable/bill-capture.service.ts` envía el texto del XML del proveedor (hasta 150 000 caracteres) a un modelo de IA (proveedor configurado: Anthropic) para extraer datos. No verifica la firma, no valida contra el XSD, no consulta el estado en la DGII y no emite ARECF.
- **Riesgos:** fiscal (un e-CF falso o anulado entra en las compras y en el 606); protección de datos (transferencia internacional de datos fiscales de terceros: hay que revisarla a la luz de la Ley 172-13, con asesoría jurídica).
- **I 3 × P 3 = 9.** **Solución:** recepción formal (BR-003) más verificación de firma y estado; la IA solo como ayuda para clasificar, después de validar. **Esfuerzo:** incluido en BR-003, más 1 s-p.

### BR-016 · La aprobación comercial solo se envía a la DGII
- **Evidencia:** E2. `DgiiDocumentEventsService` envía el ACECF a la DGII; ninguna parte del código lo envía al emisor. Pendiente de contraste con DOC-03 y DOC-16.
- **I 3 × P 3 = 9.** **Esfuerzo:** 0,5 s-p (con BR-003).

### BR-017 · Un inquilino no puede elegir TesteCF
- **Evidencia:** E2. `DgiiConfigService.environmentFor`: `PRODUCTION` → `Produccion`; cualquier otro valor → `CerteCF`. TesteCF solo se alcanza fijándolo por variable de proceso en desarrollo.
- **Consecuencia:** las pruebas libres de un cliente piloto acaban en CerteCF, donde el proceso de certificación lleva su propio registro.
- **I 2 × P 4 = 8.** **Esfuerzo:** 0,25 s-p.

### BR-018 · Custodia centralizada de certificados (Modelo B) sin análisis regulatorio ni protección por hardware
- **Evidencia:** E2. El servidor guarda el PKCS#12 **y su contraseña**, cada uno cifrado con AES-256-GCM y una clave derivada (scrypt, sal por registro) de una única variable de proceso, `SIGNING_CERT_ENCRYPTION_KEY`. Durante la firma, la clave privada se descifra en la memoria del proceso de la API. No hay HSM, KMS ni rotación de la clave maestra. RLS aísla las filas por inquilino.
- **Norma:** art. 22 del Decreto 587-24 (encargo, §11) — **no leído (BLQ-01); requiere interpretación jurídica.**
- **Consecuencia:** quien obtenga la variable y una copia de la base puede firmar como cualquier contribuyente. Si la norma exige un modelo concreto (custodia por una entidad autorizada por INDOTEL, consentimiento expreso, etc.), el modelo actual podría no ser admisible.
- **I 4 × P 2 = 8 → ALTA.** **Solución:** ver ARQUITECTURA_OBJETIVO.md §3 y DECISIONES_ARQUITECTONICAS.md (ADR-DGII-003). **Esfuerzo:** 2–4 s-p según el modelo elegido.

### BR-019 · La representación impresa no se genera desde el XML firmado
- **Evidencia:** E2. `invoice-renderer.service.ts` compone el PDF con la entidad `Invoice`, y solo el QR y el código vienen del envío. Si el XML y la entidad difieren (por ejemplo por BR-005, la moneda), el impreso y el comprobante dicen cosas distintas. No se ha contrastado con los modelos ilustrativos (DOC-02).
- **I 3 × P 3 = 9.** **Solución:** componer los datos fiscales del impreso a partir del XML firmado; prueba de igualdad campo a campo. **Esfuerzo:** 1 s-p.

### BR-020 · Contingencia: plazos sin verificar y abandono a las ~24 h
- **Evidencia:** E2. `MAX_CONTINGENCY_ATTEMPTS = 144`, con un intervalo de sondeo; después pasa a `ERROR`. No hay alertas al inquilino ni un informe de documentos pendientes por antigüedad. El Instructivo de Contingencia se actualizó el 15/10/2026 (DOC-10).
- **I 4 × P 2 = 8 → ALTA.** Un documento abandonado en `ERROR` es una obligación fiscal sin cumplir (I = 4), aunque solo ocurre si la caída dura más de un día (P = 2). Si DOC-10 resulta exigir un procedimiento que el producto no tiene, la severidad sube a CRÍTICA por la regla adicional.
- **Esfuerzo:** 1 s-p.

---

## MEDIAS

### BR-021 · Subir un certificado no exige step-up
- **Evidencia:** E2. `POST /einvoicing/certificates` solo exige `SETTINGS_EDIT_COMPANY`, mientras que cambiar las credenciales de transmisión exige `@RequireStepUp(MANAGE_FISCAL_CREDENTIALS)`. Desactivar un certificado tampoco exige step-up. Un atacante con una sesión robada puede sustituir el certificado con el que se firma. **I 3 × P 2 = 6.** **Esfuerzo:** 0,1 s-p.

### BR-022 · Sin integridad verificable ni historial inmutable de lo enviado
- **Evidencia:** E3 (`\d fiscal_submissions`). Una fila por factura, y `payload` y `response` se sobrescriben. No hay hash, ni sellado de tiempo, ni historial de intentos con sus respuestas. **I 3 × P 2 = 6.** **Esfuerzo:** 1 s-p.

### BR-023 · El perfil de firma no se ha contrastado con «Firmado de e-CF»
- **Evidencia:** E2. La referencia lleva dos transformaciones (enveloped y C14N), `FechaHoraFirma` es la hora de construcción y no la de firma, y no se verifica la cadena del certificado del receptor ni su revocación. Pendiente de contraste con DOC-07. **I 3 × P 2 = 6.** **Esfuerzo:** 0,5 s-p.

### BR-024 · La documentación interna sobrestima el estado de e-CF
- **Evidencia:** `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` dice «e-CF / DGII end-to-end» y «enrutamiento al servicio de Factura de Consumo para E32», y la salida de `verify:ecf` dice «conforme al formato de la DGII». Esta auditoría contradice ambas afirmaciones (BR-001, BR-002). **I 2 × P 3 = 6.** **Solución:** corregir esas afirmaciones y enlazar este expediente.

### BR-025 · Infraestructura, respaldos y DR no verificables desde el repositorio
- **Evidencia:** no hay IaC ni Dockerfile de la API. `docs/arquitectura/06-infraestructura-y-operacion.md` fija objetivos (RPO ≤ 5 min, RTO ≤ 60 min, restauración trimestral) **sin evidencia de ejecución**. **I 3 × P 2 = 6.** **Solución:** IaC versionada, ensayo de restauración documentado y monitoreo con alertas.

### BR-027 · Sin consulta del directorio de facturadores electrónicos
- **Evidencia:** E2. No se consulta el servicio de directorio de la DGII para conocer la URL de recepción de un comprador. Sin ella no se puede enviar un e-CF al receptor (BR-003). **I 2 × P 3 = 6.**

## BAJAS

### BR-026 · Cuatro subpruebas de `verify:desktop-policy` fallan en el entorno de la auditoría
- **Evidencia:** E3 (TEST-020). Fuera del alcance e-CF; puede depender del entorno. **Solución:** comprobarlo en CI.
