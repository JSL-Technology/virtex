# Auditoría independiente de Virtex: ¿qué tan listo está para facturar en la República Dominicana?

| Campo | Valor |
|---|---|
| Objeto auditado | `JSL-Technology/virtex`, commit **`0d60aa59`** (HEAD de `main` el 2026-12-12, tras fusionar el PR #199 con la remediación H-01..H-10) |
| Fecha de la auditoría | 2026-12-12 |
| Fecha de corte normativa | 9 de diciembre de 2026 (se anotan hechos posteriores que constan en fuentes oficiales) |
| Enfoque pedido | Preparación **técnica y funcional** para facturar. **Se excluyen los trámites administrativos** (postulación, certificación DGII, declaración jurada, autorización PSFE). Se evalúa solo lo que hay hoy en el código, aunque no se haya probado contra la DGII. |
| Relación con auditorías previas | La re-auditoría del 12-dic (`../2026-12-12-reauditoria-integral-RD/`) calificó `48d9edbd`. Su §23 registra correcciones que **nadie había verificado de forma independiente**. Aquí se trataron como hipótesis y se comprobaron. |
| Naturaleza | Dictamen técnico. **No es una opinión jurídica ni un dictamen fiscal.** Lo normativo debe confirmarlo un contador público autorizado o un abogado tributarista dominicano. |

Estados usados: **IMP-V** implementado y verificado aquí · **IMP-SP** implementado sin verificación externa suficiente · **PARCIAL** · **ERR** con defecto · **NO** inexistente · **NV** no verificable · **[PC]** pendiente de confirmación normativa.

---

## 1. Resumen ejecutivo

### 1.1 La respuesta corta

**Como motor de facturación electrónica, Virtex está muy avanzado:**

- Construye los 10 tipos de e-CF, el RFCE y los eventos ACECF, ANECF y ARECF. Los 23 XML de prueba validan contra los XSD oficiales con un validador independiente.
- Firma con el perfil XMLDSig de la DGII y calcula el código de seguridad y el QR según el Informe Técnico.
- Tiene la autenticación por semilla, el envío, el Track ID, la consulta de estado, el servicio receptor, la contingencia, la serie B controlada, el POS con e-CF y los asientos contables.
- Las 14 verificaciones de extremo a extremo con base de datos real y 1.623 pruebas de los módulos fiscales pasan en este commit.

**Aun así, no está listo para operar la facturación de un cliente real.** Esta auditoría encontró **dos huecos de ciclo de vida que las auditorías anteriores no detectaron**, y ninguno es administrativo:

1. **N-01 (ALTO): no entrega el e-CF al receptor electrónico del comprador.** El Informe Técnico e-CF marca como obligatorio el paso 3 del modelo emisor-receptor: «el emisor electrónico envía el e-CF al receptor electrónico». Virtex solo lo envía a la DGII. No consulta el Directorio de Servicios y no tiene ningún cliente HTTP hacia las URL del comprador. Afecta a toda venta B2B a otro emisor electrónico, que es la mayoría de las ventas de crédito fiscal desde que grandes y medianos están obligados.
2. **N-02 (ALTO): un e-CF rechazado por la DGII queda en un callejón sin salida.** El rechazo es terminal. La factura no se puede anular, porque el mercado DO solo admite nota de crédito y además ya existe un envío. Una nota de crédito sobre un e-CF que la DGII declaró nulo también sería rechazada. No hay flujo de «corregir y reenviar» ni de reemisión. Mientras tanto, la venta sigue en el mayor, en la cuenta por cobrar, en el 607 y en el IT-1.

A eso se suman tres limitaciones de menor gravedad:

- **N-03:** las ventas con ISC se rechazan en el flujo real, aunque el constructor sabe expresarlas.
- **N-04:** el PR #199 se fusionó otra vez sin CI verde.
- **N-05:** el almacén de CA acreditadas no viene con el producto. Sin él, en producción no se puede cargar ningún certificado ni recibir ningún e-CF.

**Grado de preparación técnica para facturar:** alto en núcleo, incompleto en ciclo de vida. Con N-01 y N-02 resueltos, el software quedaría técnicamente en condiciones de entrar a certificación y de operar un piloto.

### 1.2 Respuestas directas a las 15 preguntas

| # | Pregunta | Respuesta | Evidencia |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está? | **Muy desarrollado.** Monolito NestJS con un paquete por mercado; 252 migraciones aplicadas desde cero sin error; el núcleo DO (e-CF, POS, compras, declaraciones, nómina TSS) existe en código. | §5; `evidencias/verificaciones-base-real.txt` |
| 2 | ¿Qué tan completo está? | **Alto en facturación y contabilidad DO. Incompleto en el ciclo de vida del e-CF** (N-01, N-02) y en el ISC (N-03). Faltan IR-1, IR-18 y RST. | §6, §7 |
| 3 | ¿Qué tan robusto y maduro es? | **Robusto en diseño.** Numeración con bloqueo pesimista, *outbox* transaccional, *lease* por réplica, idempotencia por Track ID. **Madurez media:** cero operación real y un CI que se sigue saltando al fusionar. | §12 |
| 4 | ¿Qué tan seguro es? | **Diseño sólido. Las correcciones H-02 y H-03 existen y están probadas** (cadena de CA, vínculo del certificado con el RNC, caché LRU, límite global). **Sin pentest: no se declara «seguro».** | §13 |
| 5 | ¿Puede escalar como SaaS? | **Apto para PYMES por diseño.** Sin pruebas de carga. La firma y el XSD corren en el hilo principal. | §12.4 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Sí en lo esencial:** RNC y cédula, ITBIS 18/16/0/exento, retenciones por fecha según la Ley 30-26 y la NG 02-2026, e-NCF, 606-609 y 623, borradores de IT-1, IR-17, IR-2 e IR-3. | §10 |
| 7 | ¿Cumple las exigencias técnicas actuales de la DGII? | **En estructura, sí** (23/23 XSD). **En el modelo operativo, no del todo:** falta el paso obligatorio emisor→receptor (N-01). La aceptación real es NV. | §7 |
| 8 | ¿Genera los formularios fiscales? | **606, 607, 608, 609 y 623** como archivos con el layout oficial. **IT-1, IR-17, IR-2, IR-3 y anticipos** como borradores para digitar. **No:** IR-1, IR-18, RST. N-02 contamina el 607 y el IT-1. | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **Técnicamente casi sí.** Faltan dos piezas del ciclo de vida (N-01, N-02) y el ISC (N-03). | §7 |
| 10 | ¿Puede operar como emisor electrónico? | **Puede entrar a certificación.** El lado receptor, que la DGII prueba, está implementado. **No debería operar en producción** sin N-01 y N-02. | §8 |
| 11 | ¿Puede operar como PSFE? | **No.** Le faltan la autorización y la operación: KMS/HSM, SLA, DR demostrado, soporte y delegación de roles. | §9 |
| 12 | ¿Está listo para venderse? | **No para venta abierta.** Sí para un **piloto acompañado**, una vez cerrados N-01, N-02 y N-05. | §14 |
| 13 | ¿Qué impide su comercialización? | Técnico: N-01, N-02, N-05, N-03 (según el sector) y la falta de operación de producción (IaC, monitoreo conectado, PITR). Administrativo, fuera de alcance: certificación y contratos. | §18 |
| 14 | ¿Qué corregir primero? | N-01, luego N-02, luego N-05 (procedimiento y plantilla del almacén de CA), luego protección de rama con CI obligatorio y luego N-03. | §19 |
| 15 | ¿Calificación global? | **5,6 / 10** (ponderada; media simple 5,7). | §17, §20 |

### 1.3 Verificación independiente de la remediación declarada (H-01..H-10)

| ID | Declarado | Verificado aquí | Cómo |
|---|---|---|---|
| H-01 deriva de esquema | Corregido | **Sí** | `check:schema-drift` rc=0 sobre las 252 migraciones |
| H-02 firma de terceros | Corregido | **Sí, en código y en pruebas** | `services/signer-identity.ts`: cadena hacia `SIGNING_TRUSTED_CA_BUNDLE_DO` en la `FechaHoraFirma` y titular igual al RNC; suites del receptor en verde. Falla en cerrado sin almacén (ver N-05) |
| H-03 DoS del receptor | Corregido | **Sí, en código** | `certificate-vault.service.ts:184-189` (caché con TTL), `env.validation.ts:367` (`RECEPTOR_GLOBAL_LIMIT_PER_MINUTE` = 600). Sin prueba de carga propia |
| H-04 e-CF recibidos sin verificar | Corregido | **Sí** | `dgii.adapter.ts` `verifyReceived`, `receivedVerdict` (solo acredita ante respuesta positiva); suite de integración en verde |
| H-05 serie B sin contingencia | Corregido | **Sí** | `verify:invoicing`: «un emisor electrónico no emite serie B sin contingencia declarada» ✓ |
| H-06 retenciones del Estado | Corregido [PC] | Código coherente con la §23.2 | `markets/withholding.spec.ts` en verde. La interpretación sigue siendo [PC] |
| H-07 conservación y respaldo | Corregido en código | **Sí** | `tools/db/backup.sh` y `restore-test.sh` ejecutados: 252 migraciones, 194 tablas con RLS, 9 guardas de retención (`evidencias/respaldo-restauracion.txt`) |
| H-08, H-10 | Corregidos | Sí | `verify:markets` ✓; `reproducir.sh` ejecutado ✓ |
| H-09 enumeración | Riesgo aceptado | Coincide | — |

**Conclusión:** la remediación declarada es real. La auditoría anterior no la sobrestimó.

---

## 2. Alcance y limitaciones

**Alcance:**

- Lectura en profundidad de `einvoicing/**` (adaptador DGII, firma, transporte, receptor, numeración, envíos, certificados), de `markets/do/**`, de `compliance/returns/return-dataset.ts` y de la ruta de anulación en `invoices.service.ts`.
- Por muestreo: POS, compras, renderizado e interfaz.
- Ejecución con PostgreSQL 16 y Redis reales (configuración idéntica a `ci.yml`): migraciones, 14 `verify:*`, Jest de 6 módulos, validación XSD con `xmllint` nativo, y respaldo y restauración.
- Cotejo contra los documentos oficiales archivados en `docs/fiscal/do-republica-dominicana/`: Informe Técnico e-CF v1.0, Descripción Técnica de Servicios DGII, Formato e-CF v1.0, Proceso de Certificación e Instructivo de Contingencia.
- Contraste en Internet de los hechos normativos posteriores al 15-nov-2026.

**Limitaciones:**

| Limitación | Efecto |
|---|---|
| No hay transmisión a TesteCF ni a CerteCF (requiere el proceso de certificación, fuera de alcance) | La **aceptación por la DGII es NV**. Validar contra el XSD es condición necesaria, no suficiente. |
| Sin pentest, DAST ni pruebas de carga | Seguridad calificada por diseño y pruebas. Rendimiento: NV. |
| Los TXT 606-609 y 623 no se cargaron en las herramientas de la DGII ni en la OFV | Estructura cotejada con la documentación; aceptación NV. |
| No se ejecutaron las pruebas del frontend web ni la suite completa del backend (se ejecutaron los 6 módulos de facturación y fiscalidad) | Lo demás se apoya en los resultados de la auditoría anterior y en el CI. |
| El CI de `main` en `0d60aa59` seguía **en curso** al cerrar este informe (run `48981071112`) | No se puede afirmar «CI verde» para este commit (N-04). |
| `npm ci --ignore-scripts` | El módulo nativo `isolated-vm`, usado por las extensiones, no se compiló. No afecta a la facturación. |

---

## 3. Metodología

1. **Hipótesis por verificar:** cada «corregido» de la §23 del informe anterior se comprobó en el código y ejecutándolo.
2. **Lectura de la ruta real de emisión**, no de los *fixtures*: `invoices.service` → `FiscalRangeService.drawNext` (bloqueo `FOR UPDATE`) → `FiscalSubmissionService` (*outbox* y *lease*) → `DgiiRegimeAdapter.build/seal/transmit` → reconciliador. Es en esta ruta donde aparecen N-02 y N-03, que las pruebas de conformidad no ven porque llaman al constructor directamente.
3. **Contraste del modelo operativo** con el Informe Técnico (§4 «Modelo Emisor-Receptor», pasos obligatorios 1-3) y con el Proceso de Certificación (pasos 7-12). De ahí sale N-01.
4. Validación XSD con `xmllint` 2.9.14 (`evidencias/xsd-validacion-0d60aa59.txt`).
5. Verificaciones con base real (`evidencias/verificaciones-base-real.txt`) y Jest (`evidencias/jest-modulos-fiscales.txt`).
6. Estado del CI y del historial de fusiones por la API de GitHub.

---

## 4. Marco normativo vigente (corte 9-dic-2026)

El inventario normativo completo de la re-auditoría anterior (§4) se revisó y **sigue siendo correcto**. Aquí se resume lo que condiciona la facturación y lo que cambió.

| Instrumento | Tipo | Requisito relevante | Efecto en el software | ¿Cumple? |
|---|---|---|---|---|
| Ley 32-23 de Facturación Electrónica (16-may-2023) | Ley | e-CF obligatorio con calendario; sanciones (arts. 26-29) | Toda venta en e-CF | Estructura sí; ciclo de vida PARCIAL (N-01, N-02) |
| Decreto 587-24, Reglamento (10-oct-2024) | Reglamento | Contingencia; prórroga única de 6 meses; PSFE | Contingencia, serie B | Sí (H-05 verificado) |
| NG 01-2020 | Norma general | Acuse de recibo y aprobación comercial | Receptor | Sí |
| Ley 126-02, Firma Digital | Ley | Certificados de prestador acreditado | Firma y verificación | Sí, condicionado a N-05 |
| **Informe Técnico e-CF v1.0** (DGII) | Técnica | §4 Modelo Emisor-Receptor: **pasos 1-3 obligatorios** (DGII → Track ID → **envío al receptor electrónico**); §12 tolerancia de ±1 por línea; §13 redondeo *half-up*; §18.2.3 QR y código de seguridad; e-CF rechazado = no válido, hay que emitir uno nuevo | Ciclo de vida | **N-01 NO; N-02 NO**; redondeo, QR y código de seguridad **sí** |
| Descripción Técnica de Servicios DGII (may-2026) | Técnica | Servicios: autenticación, recepción, RFCE, consulta de resultado, Track IDs, estado, aprobación comercial, anulación y **Consulta Directorio** | Transporte | Todos menos **Consulta Directorio** |
| XSD e-CF 31-47, RFCE, ACECF, ANECF, ARECF y Semilla v1.0 | Técnica | Estructura | Constructor | **Sí, 23/23** |
| Instructivo de Contingencia de FE (15-oct-2026) | Técnica | Serie B ≤ 15 días; reemplazo en 30 días | Contingencia | Sí |
| Aviso 14-26 | Aviso | Grandes Locales y Medianos: solo e-CF desde el 1-nov-2026 | Hace urgente N-01 en B2B | — |
| Aviso 06-26 y comunicados DGII de nov-2026 | Aviso y comunicado | Micro, pequeños y no clasificados: prórroga hasta el 15-nov-2026. Después, sin sanciones «por el momento»; **nuevos plazos en el primer trimestre de 2027** (nota DGII del 30-nov-2026). Al corte no hay instrumento publicado [PC] | Urgencia comercial del segmento micro | Informativo |
| Ley 11-92, Ley 253-12, Ley 30-26, NG 02-05 y NG 02-2026 | Ley y norma general | ITBIS, retenciones, ISR | Motor de impuestos | Sí (detalle en §10) |
| Decreto 265-19 (RST) [PC] | Reglamento | Régimen simplificado | — | NO |

**Hecho posterior relevante:** la DGII informó el 30-nov-2026 que anunciará en el primer trimestre de 2027 los plazos definitivos para colmados, micro, pequeños y no clasificados, previa consulta sectorial ([DGII](https://www.dgii.gov.do/noticias/Paginas/Nuevos-plazos-Facturacion-Electronica-colmados-pymes-otros-sectores.aspx); [Presidencia](https://www.presidencia.gob.do/noticias/nuevos-plazos-de-facturacion-electronica-para-colmados-pymes-y-otros-sectores-seran)). No cambia ningún requisito técnico.

---

## 5. Inventario de módulos (relevantes para facturar)

| Módulo | Ruta | Estado |
|---|---|---|
| Facturas, notas de crédito y débito, motor de ITBIS | `invoices/` (`sales-tax.engine.ts`, `invoices.service.ts`) | IMP-V (`verify:invoicing`) |
| Numeración fiscal (rangos B y E) | `einvoicing/services/fiscal-range.service.ts` (`setLock('pessimistic_write')`, *advisory lock* al registrar) | IMP-V (0 e-NCF duplicados) |
| *Outbox* de envíos | `fiscal-submission.service.ts`, `.reconciler.ts` | IMP-SP |
| Adaptador DGII: construir, firmar, transmitir, RFCE, estado, QR | `einvoicing/regimes/do/dgii.adapter.ts` | IMP-V en estructura; NV en aceptación |
| Firma XMLDSig y código de seguridad | `ecf-signer.service.ts` | IMP-V (`verify:ecf`) |
| Validación de negocio previa | `ecf-validator.service.ts` (RNC, fechas, comprador por tipo, umbral de RD$250.000, formas de pago contra el total, tasas vigentes) | IMP-V |
| Validación XSD obligatoria antes de firmar | `dgii-schema-validator.service.ts` | IMP-V |
| Transporte DGII | `dgii-transport.service.ts` (8 servicios) | IMP-SP |
| Receptor público `/fe/*` (semilla, recepción, aprobación comercial; ARECF) | `dgii-receptor*.ts` | IMP-SP; H-02 y H-03 corregidos |
| Eventos: ACECF propio, ANECF | `dgii-document-events.service.ts` | IMP-V en estructura |
| Contingencia y serie B | `fiscal-contingency.service.ts` | IMP-V |
| Certificados (custodia, cadena, caché) | `signing-certificate.service.ts`, `certificate-vault.service.ts`, `certificate-trust.ts` | IMP-SP; N-05 |
| Representación impresa (PDF) y ticket | `invoice-renderer.service.ts`, `invoice-document.hbs`, `apps/pos/.../receipt.ts` | IMP-SP |
| POS con E32/E31, sin conexión, devoluciones con E34 | `pos/` | IMP-SP |
| e-CF recibido → factura de proveedor | `accounts-payable/received-bills*`, `markets/do/purchases/received-ecf.ts` | IMP-SP |
| Formatos y declaraciones | `markets/do/returns/*`, `compliance/returns/*` | IMP-SP / borradores |
| **Entrega del e-CF al receptor electrónico del comprador y Consulta Directorio** | — | **NO (N-01)** |
| **Tratamiento del e-CF rechazado** | — | **NO (N-02)** |

---

## 6. Auditoría funcional (facturación)

| Capacidad | Existe | Falta | Nivel | Riesgo |
|---|---|---|---|---|
| Emitir E31 de contado o a crédito, con descuentos por línea y globales, tasas mixtas y USD | Sí | — | IMP-V | — |
| E32 de consumo (RFCE por debajo de RD$250.000; e-CF completo desde ese monto) | Sí | — | IMP-V en estructura | — |
| E33 y E34 con referencia y código de modificación; `IndicadorNotaCredito` | Sí | — | IMP-V en estructura | — |
| E41, E43, E44, E45, E46 y E47 | Sí (constructor) | Confirmar en certificación los flujos de usuario para cada tipo | IMP-SP | Bajo |
| **ISC** (alcoholes, cigarrillos, telecomunicaciones, seguros, combustibles) | Constructor sí; **flujo real no**: `exciseOf()` rechaza toda línea con ISC (`dgii.adapter.ts`, función `exciseOf`) | Código de la Tabla I en el producto | **PARCIAL** | **N-03** |
| Propina legal | Sí | — | IMP-SP | — |
| Retenciones en el e-CF (ITBIS e ISR) | Sí | — | IMP-SP | — |
| Varias formas de pago (POS) | Sí; el validador exige que sumen el total (±0,05) | — | IMP-V | — |
| Reintentos e idempotencia (adopta el Track ID existente) | Sí | — | IMP-SP | — |
| Contingencia DGII (el documento queda emitido y pendiente de envío) | Sí | — | IMP-SP | — |
| **Entrega al comprador electrónico** | **No** | Directorio, envío y recepción de su ARECF | **NO** | **N-01** |
| **Rechazo DGII → corrección o reemisión** | **No** | Flujo completo | **NO** | **N-02** |
| Entrega al comprador no electrónico (RI en PDF con QR) | Sí | — | IMP-SP | — |
| Anulación de secuencias no usadas (ANECF) | Sí | — | IMP-V en estructura | — |
| Asiento contable automático | Sí | — | IMP-V | — |
| Bloqueo de la emisión sin certificado o sin rango; un intento bloqueado no consume número | Sí | — | IMP-V | — |

---

## 7. Auditoría de facturación electrónica (e-CF)

### 7.1 Conformidad estructural (reproducida en `0d60aa59`)

`xmllint` 2.9.14 contra los XSD oficiales: **23/23 validan** (E31 ×9, E32 ×3, E33, E34, E41, E43, E44, E45, E46, E47 y RFCE ×3). Ver `evidencias/xsd-validacion-0d60aa59.txt`. `verify:ecf` además firma el E31 y valida firmados el ACECF y el ANECF.

**Advertencia sobre el alcance de esta prueba.** Los XML se generan llamando directamente al constructor, saltándose el validador de negocio. Por eso uno de ellos, `31-tasas-mixtas…`, declara `MontoPago` 2058,32 frente a un `MontoTotal` de 1710,00 y aun así **valida contra el XSD**. El validador del producto sí lo rechazaría (`ecf-validator.service.ts:226-236`, `payments_do_not_match_total`). Esto confirma dos cosas:

- El XSD no garantiza la coherencia de negocio.
- El «23/23» mide solo la estructura.

Conviene que el *fixture* pase también por `assertValid`.

### 7.2 Ciclo de vida, requisito por requisito

| Requisito | Fuente | Estado | Evidencia |
|---|---|---|---|
| Firma RSA-SHA256, C14N inclusiva, *enveloped*, `URI=""`, `X509Certificate` | Firmado de e-CF (DGII) | IMP-V | `ecf-signer.service.ts:21-56` |
| Código de seguridad: 6 primeros caracteres del `SignatureValue` | Informe Técnico §18.2.3 | IMP-V | `ecf-signer.service.ts:87-90` |
| QR `ConsultaTimbre` con 7 parámetros en orden; `ConsultaTimbreFC` con 4 por debajo de RD$250.000; `FechaFirma` con `%20` | Informe Técnico §18.2.3 | IMP-V en código | `dgii.adapter.ts` `timbreUrl`. La ruta en minúsculas (`/consultatimbre`) asume que el host no distingue mayúsculas [PC] |
| `FechaHoraFirma` en la hora local del emisor | Implícito (no puede ser posterior a la emisión) | IMP-V | `buildContext`: `dayFirstTimestamp(organizationTimeZone(org))` |
| Redondeo *half-up* a 2 decimales | Informe Técnico §13 | IMP-V | `markets/kit/money.ts:9`, `common/money.ts:162` |
| Tolerancia de cuadre (±1 por línea; global) | Informe Técnico §12 | Cumple por construcción (impuesto por línea, total por suma) | `sales-tax.engine.ts:303-326` |
| Numeración sin duplicados bajo concurrencia | Ley 32-23 | IMP-V | `fiscal-range.service.ts:73-184`; índice único `UQ_invoices_org_fiscal_number` |
| Autenticación por semilla | Descripción Técnica | IMP-SP | `dgii-auth.service.ts` |
| Recepción, Track ID y consulta de resultado | Descripción Técnica | IMP-SP | `dgii-transport.service.ts:71, 179` |
| RFCE en `fc.dgii.gov.do` | Descripción Técnica | IMP-SP | `dgii-endpoints.ts:49` |
| Consulta de Track IDs antes de reenviar | Buena práctica | IMP-SP | `adoptExistingTrackId` |
| Consulta de estado de e-CF recibidos | Descripción Técnica | IMP-SP | `verifyReceived` |
| **Consulta Directorio de Servicios** | Descripción Técnica, pág. 37 | **NO** | Ninguna referencia en `apps/backend` |
| **Envío del e-CF al receptor electrónico** | **Informe Técnico §4, paso 3 (obligatorio)** | **NO** | `dgii-transport.service.ts` no tiene destino distinto de la DGII; ninguna llamada saliente a URL `/fe/recepcion` de terceros |
| Recepción del ARECF del comprador | Informe Técnico §4, paso 4 | **NO** (consecuencia de N-01) | — |
| Recepción de ACECF de clientes (Virtex como emisor) | Informe Técnico §4, paso 5 | IMP-SP | `/fe/aprobacioncomercial` |
| Servicios receptores propios con ARECF | Proceso de Certificación, pasos 9-11 | IMP-SP | `dgii-receptor.service.ts` |
| ACECF propio a la DGII | Informe Técnico §4, paso 6 | IMP-V en estructura | `dgii-document-events.service.ts:153` |
| **Rechazo DGII: nuevo e-CF que sustituya** (y reutilización de la secuencia si `SecuenciaUtilizada=false`) | Informe Técnico §4 («deberá realizar un nuevo e-CF»); Descripción Técnica (campo `secuenciaUtilizada`) | **NO** | `REJECTED` está en `FINAL` (`fiscal-submission.service.ts:51-55`); no hay manejador; `secuenciaUtilizada` no aparece en el código |
| Anulación de un e-CF rechazado | — | **Bloqueada** | `invoices.service.ts` `cancellationBlocker`: `CREDIT_NOTE_ONLY` y envío existente |
| Rechazo comercial del cliente → nota de crédito | Informe Técnico §4 | Manual (con una NC) | IMP-SP |
| Contingencia y serie B | Instructivo de Contingencia | IMP-V | `verify:invoicing` |
| Conservación de 10 años | Informe Técnico; Código Tributario [PC] | IMP-V en código | Migración `FiscalRecordRetention`; restauración probada |

### 7.3 Detalle de N-01: entrega al receptor electrónico

- **Qué dice la norma técnica.** El Informe Técnico e-CF v1.0 describe el Modelo Emisor-Receptor Electrónicos así: (1) se envía a la DGII; (2) la DGII devuelve el Track ID; (3) **«Luego el emisor electrónico envía el e-CF al receptor electrónico»**; (4) el receptor acusa recibo al emisor; (5) puede enviar aprobación o rechazo comercial; (6) notifica a la DGII. La figura marca los pasos 1-3 como **«Pasos obligatorios»**. Las Preguntas Técnicas de la DGII lo repiten: primero a Impuestos Internos y luego al receptor. Las URL del receptor se obtienen del servicio **Consulta Directorio** (`/{ambiente}/consultadirectorio/api/consultas/...`).
- **Qué hace Virtex.** Envía a la DGII y se detiene. Un cliente que es emisor electrónico no recibe el XML en su sistema, no se le pide ARECF y, por tanto, no puede dar aprobación comercial sobre un documento que nunca le llegó.
- **Por qué no lo detectaron las auditorías previas.** La certificación DGII prueba el lado **receptor** del contribuyente (pasos 9-11, en los que la DGII le envía e-CF), y ese lado existe. El envío saliente al comprador es una obligación de operación, no un paso del set de certificación.
- **Severidad: ALTO.** Es un incumplimiento operativo en cada venta B2B a un emisor electrónico. El documento sigue siendo válido ante la DGII y el comprador puede consultarlo en la OFV, de ahí que no sea crítico. [PC: alcance sancionador del incumplimiento del paso 3.]
- **Solución.**
  - Cliente de Consulta Directorio con caché por RNC.
  - Tras la aceptación de la DGII, autenticación por semilla contra el receptor y POST del e-CF a su URL de recepción.
  - Validación y guardado del ARECF con reintentos.
  - Si el comprador no es electrónico, entregar la representación impresa como hoy.
- **Esfuerzo preliminar:** 1 a 2 semanas, reutilizando el transporte y el firmador.

### 7.4 Detalle de N-02: e-CF rechazado

- **Qué dice la DGII.** Un e-CF rechazado «no se considerará válido» y el emisor «deberá realizar un nuevo e-CF» (Informe Técnico, §4). La respuesta de rechazo informa si la secuencia puede reutilizarse (`secuenciaUtilizada`: `false` = puede reutilizarse).
- **Qué hace Virtex.**
  - `REJECTED` es un estado final.
  - La factura sigue `PENDING` o `PAID`, con su e-NCF, su asiento, su saldo por cobrar y su salida de inventario.
  - `return-dataset.ts:117-118` la incluye en los datos de las declaraciones (solo excluye `DRAFT`), así que aparece en el **607** y en el **IT-1** como venta con ITBIS facturado.
  - No puede anularse (`cancellationBlocker`), y una NC E34 que la cite sería rechazada por referirse a un comprobante nulo.
- **Consecuencia.** Ventas e ITBIS sobredeclarados o descuadrados, cuentas por cobrar sobre un documento sin validez fiscal, y un usuario sin salida en la interfaz. La pantalla solo muestra la insignia de «rechazado» (`detail.page.ts:382`).
- **Severidad: ALTO.** En los primeros meses de operación, los rechazos son frecuentes.
- **Solución.**
  1. Manejador del rechazo que reverse el asiento y el inventario, o que deje la factura en un estado `FISCALLY_REJECTED` fuera del 607 y del IT-1.
  2. Acción «corregir y reemitir» que copie la factura, emita un nuevo e-CF (reutilizando la secuencia si `secuenciaUtilizada=false`) y enlace ambos documentos.
  3. Las declaraciones solo deben tomar e-CF aceptados o aceptados condicionales, más los que estén en contingencia y dentro de plazo.
- **Esfuerzo preliminar:** 1 a 2 semanas.

### 7.5 N-03: ISC

`DgiiRegimeAdapter.buildContext` llama a `exciseOf()`, que lanza `excise_line_has_no_dgii_tax_code` ante cualquier ISC mayor que 0. El motor de ventas calcula ISC (`sales-tax.engine.ts:303`) y el 607 lo reporta, pero el producto no guarda el código de la Tabla I. Resultado: **las empresas de sectores con ISC no pueden emitir e-CF desde Virtex.** El rechazo es explícito, no silencioso, lo que es correcto. Hay que añadir el código de impuesto adicional al producto o al impuesto y pasarlo al constructor, que ya lo soporta (`31-con-isc-especifico.xml` valida). Severidad: **MEDIO** (bloqueante solo para esos sectores).

---

## 8. Evaluación como emisor electrónico (sin trámites)

| Capacidad técnica que exige operar como emisor | Estado |
|---|---|
| Generar, validar y firmar los 10 tipos y el RFCE | **Sí** |
| Transmitir, consultar y reconciliar con la DGII | Sí en código; NV |
| Exponer los servicios receptores (recepción, aprobación comercial, autenticación) | **Sí**; lo que la certificación prueba |
| Enviar e-CF a compradores electrónicos | **No (N-01)** |
| Gestionar rechazos | **No (N-02)** |
| Emitir con ISC | **No (N-03)** |
| Contingencia y serie B | Sí |
| Conservación y respaldo | Sí en código; la infraestructura WORM y PITR es del despliegue |
| Cargar un certificado real en producción | **Depende de N-05** |

**Dictamen:** técnicamente apto para **entrar** a certificación hoy. **No apto para operar** con clientes reales hasta cerrar N-01 y N-02, y N-05 en el despliegue.

---

## 9. Evaluación como proveedor de servicios de facturación electrónica (PSFE)

Se excluyen los trámites de autorización (NG 10-21, Decreto 587-24). En capacidad técnica:

| Requisito | Estado |
|---|---|
| Multiinquilino con certificado por inquilino y receptor resuelto por RNC | **Sí** (RLS verificada: `verify:rls`, `verify:tenancy`) |
| Custodia de certificados de terceros | PARCIAL: AES-256-GCM y scrypt con una sola clave de despliegue; sin KMS/HSM ni rotación probada |
| Delegación de roles (Instructivo de Delegaciones) | **NO** |
| Todo lo de §8 (N-01, N-02) | Pendiente |
| Disponibilidad, DR, monitoreo y SLA demostrables | Hay piezas (imágenes, métricas, alertas, respaldo probado). No hay entorno de producción, IaC ni monitoreo conectado |

**Dictamen:** **no apto** como PSFE. La brecha técnica principal es la custodia de certificados con KMS y la operación 24×7.

---

## 10. Auditoría fiscal dominicana

Se verificó por muestreo y con pruebas que el motor de impuestos coincide con lo documentado en la re-auditoría anterior (§10), y la batería `markets` (incluido `withholding.spec.ts`) pasa. Resumen:

| Tratamiento | Estado |
|---|---|
| RNC (9) y cédula (11) con dígito verificador | IMP-V (`verify:fiscal-identity`). El validador del e-CF solo comprueba la longitud; la identidad se valida antes (N-07, bajo) |
| ITBIS 18 / 16 / 0 / exento, con tasas por fecha desde `statutory_tax_rates` | IMP-V |
| NC fuera de 30 días sin ITBIS | IMP-SP |
| Retenciones de ITBIS 30 % / 100 %, NG 02-2026 y del Estado | IMP-SP [PC] |
| ISR: servicios de persona física 10 % → 15 % (Ley 30-26); Estado 5 % | IMP-SP [PC] |
| ISC | PARCIAL (N-03) |
| Pagos al exterior y 609 | IMP-SP |
| Anticipos, IR-2 y activos | IMP-SP (borradores) |
| RST | **NO** |

### 10.3 Formularios

| Formulario | Estado | Observación nueva |
|---|---|---|
| 606 | IMP-SP | — |
| **607** | IMP-SP | **N-02:** incluye e-CF rechazados por la DGII |
| 608 | IMP-SP | `verify:invoicing` ✓ (anulación de un B01 con código) |
| 609, 623 | IMP-SP | — |
| **IT-1** (borrador) | IMP-SP | **N-02:** el ITBIS facturado incluye rechazados |
| IR-17, IR-2, IR-3, anticipos (borradores) | IMP-SP | — |
| TSS AM y Novedades | IMP-SP | — |
| IR-1, IR-18 | **NO** | — |

> Ningún archivo consta como aceptado por la OFV o la TSS. Los borradores requieren revisión de un contador.

---

## 11. Auditoría contable

Se confirman los resultados previos con ejecución propia:

- `verify:ledger` ✓ («UNA EMPRESA NUEVA LLEVA, REORGANIZA Y CIERRA SUS LIBROS»).
- `verify:invoicing` ✓: asiento previsualizado = contabilizado (2360/2360) y costo desde el kárdex.
- `verify:purchasing` ✓ y `verify:collections` ✓.
- `verify:fixed-assets` ✓.

**Debilidad nueva (N-02):** la contabilidad no reacciona al rechazo fiscal. Un documento sin validez queda contabilizado como ingreso y como cuenta por cobrar.

---

## 12. Auditoría técnica

### 12.1 Arquitectura y código

Es una arquitectura de calidad:

- *Outbox* transaccional (`registerPending` dentro de la transacción de emisión) y reclamación atómica `UPDATE … RETURNING` con *lease*, para que dos réplicas nunca transmitan lo mismo.
- Numeración con `pessimistic_write` y *advisory lock*.
- Separación entre núcleo y mercado (`verify:country-neutrality`).
- Comentarios que citan la norma.

**Defecto de diseño:** el modelo de estados del envío se cerró en el «veredicto final» sin modelar qué hace el negocio con cada veredicto (N-02). Además, el adaptador asume un único destinatario, la autoridad (N-01).

### 12.2 Base de datos

- 252 migraciones desde cero ✓.
- `check:schema-drift` ✓ (H-01 corregido).
- RLS en 194 tablas ✓.
- 9 guardas de retención fiscal ✓.
- Respaldo y restauración probados localmente ✓ (`evidencias/respaldo-restauracion.txt`).

### 12.3 Rendimiento y escalabilidad

**NV.** Sin pruebas de carga. La validación XSD (wasm) y la firma corren en el hilo principal. Para volúmenes altos de POS harán falta *workers* dedicados.

### 12.4 DevOps

| Aspecto | Estado |
|---|---|
| Imágenes Docker de API, migración y web; `release.yml` con SBOM, cosign y SLSA | Existen (no construidas aquí) |
| Respaldo y restauración en el CI | Sí |
| Métricas `/api/v1/metrics` y alertas fiscales (`deploy/monitoring/fiscal-alerts.yml`) | Existen; no conectadas a un entorno |
| IaC y CD a un entorno real | **NO** |
| **Disciplina de fusión** | **N-04:** el PR #199 se fusionó con el CI de la rama **en curso** (run `48979475289`). El último CI completo de la rama (`9e72453c`) **falló** y los dos siguientes se cancelaron. El CI de `main` en `0d60aa59` seguía en curso al cierre. Es la **tercera vez** que se observa este patrón (PR #197 y auditoría interna del 7-nov) |

---

## 13. Auditoría de seguridad (superficie de facturación)

| Control | Estado |
|---|---|
| Autenticación de usuarios y CSRF | Fuerte (`verify:auth-contract` ✓) |
| Aislamiento entre inquilinos | Verificado (`verify:rls`, `verify:tenancy`) |
| Autenticidad de e-CF y ACECF recibidos | **Corregido** (H-02): cadena de CA y titular igual al RNC |
| DoS del receptor | **Mitigado** (H-03): carga perezosa, caché LRU con TTL, límite global de 600/min |
| Confianza de certificados | Falla en cerrado sin almacén: correcto, pero ver N-05 |
| Custodia de claves privadas | AES-256-GCM; una sola clave de despliegue; sin KMS |
| Entrada XML (XXE, ReDoS, tamaño) | Validador libxml2 wasm; escaneo lineal; 2 MB |
| Pentest y DAST | **No realizados.** No se declara el sistema seguro |

**N-05 (MEDIO, despliegue):** el repositorio no trae ni documenta la lista de CA acreditadas por INDOTEL que debe contener `SIGNING_TRUSTED_CA_BUNDLE_DO` (solo un ejemplo de ruta en `.env.example:454`). En producción, sin ese archivo:

- `upload()` rechaza todo certificado (`trust_store_not_configured`), así que ningún inquilino puede emitir;
- el receptor rechaza todo e-CF entrante.

El fallo en cerrado es la decisión correcta, pero falta el procedimiento: qué CA incluir, de dónde descargar sus raíces, cómo actualizarlas y una prueba de arranque que impida desplegar sin ellas.

---

## 14. Preparación para el mercado dominicano y comercial

| Categoría | ¿Puede comercializarse? | Condición |
|---|---|---|
| 1. Software de facturación (serie B, contingencia, POS) | **Con limitaciones** | Para no obligados, o para obligados solo en contingencia. Cierre N-02 primero |
| 2. Sistema administrativo | Con limitaciones | — |
| 3. Sistema contable | **Con limitaciones**; es la parte más sólida | Revisión de un contador |
| 4. ERP | No como ERP completo | Varios módulos parciales (auditoría interna del 7-nov) |
| 5. Software de facturación electrónica | **No todavía** | N-01, N-02, N-05 y la certificación de cada cliente (fuera de alcance) |
| 6. Plataforma SaaS empresarial | No | Falta la operación de producción |
| 7. PSFE | No | §9 |

**Afirmaciones legítimas hoy:**

- «Genera los e-CF conforme a los esquemas XSD oficiales de la DGII».
- «Incluye los servicios de receptor electrónico».
- «Contingencia y serie B controladas».
- «Formatos 606-609 y 623».

**Afirmaciones que no deben usarse:**

- «Certificado por la DGII».
- «Proveedor autorizado».
- «Cumple al 100 % con la facturación electrónica».
- «Listo para facturar electrónicamente».

---

## 15. Matriz de cumplimiento normativo (facturación)

| ID | Requisito | Norma o fuente | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|
| NC-01 | Estructura de los e-CF | XSD DGII v1.0 | IMP-V | `xsd-validacion-0d60aa59.txt` | — |
| NC-02 | Firma digital | Ley 126-02; Firmado de e-CF | IMP-V | `ecf-signer.service.ts` | Depende de N-05 |
| NC-03 | Envío a la DGII y Track ID | Ley 32-23; Informe Técnico §4, pasos 1-2 | IMP-SP | `dgii-transport.service.ts` | NV |
| NC-04 | **Envío al receptor electrónico** | **Informe Técnico §4, paso 3** | **NO** | — | N-01 |
| NC-05 | Servicios receptores y ARECF | Informe Técnico; Proceso de Certificación | IMP-SP | `dgii-receptor*.ts` | — |
| NC-06 | Aprobación comercial | NG 01-2020 | IMP-SP | `dgii-document-events.service.ts` | — |
| NC-07 | **Nuevo e-CF ante un rechazo** | **Informe Técnico §4** | **NO** | `fiscal-submission.service.ts:51-55` | N-02 |
| NC-08 | QR, código de seguridad y fecha de firma en la RI | Informe Técnico §18.2.3 | IMP-SP | `dgii.adapter.ts` `timbreUrl` | Ruta en minúsculas [PC] |
| NC-09 | Redondeo y tolerancia | Informe Técnico §12-13 | IMP-V | `money.ts` | — |
| NC-10 | RFCE por debajo de RD$250.000 | Formato RFCE; NG 10-18 | IMP-V en estructura | `dgii.adapter.ts` | — |
| NC-11 | ISC con código de la Tabla I | Informe Técnico §14 | PARCIAL | `exciseOf()` | N-03 |
| NC-12 | Contingencia | Decreto 587-24, arts. 40-43; Instructivo | IMP-V | `verify:invoicing` | — |
| NC-13 | Anulación de secuencias no usadas | Formato ANECF | IMP-V en estructura | `verify:ecf` | — |
| NC-14 | Conservación de 10 años | Informe Técnico; Código Tributario [PC] | IMP-V en código | Migración `FiscalRecordRetention` | WORM en infraestructura |
| NC-15 | 606 y 607 | NG 07-2018 | IMP-SP | `markets/do/returns/*` | N-02 en el 607 |
| NC-16 | Retenciones (Ley 30-26, NG 02-2026) | Leyes y normas citadas | IMP-SP [PC] | `taxes.ts` | Contador |

## 16. Matriz de evidencias (hallazgos de esta auditoría)

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| N-01 | e-CF | Entregar el e-CF al receptor electrónico | NO | `dgii-transport.service.ts` (8 métodos, todos hacia la DGII); `grep consultadirectorio` sin resultados en `apps/backend` | Informe Técnico e-CF v1.0 §4 (pasos 1-3 obligatorios); Descripción Técnica de Servicios, «Consulta Directorio» | Sin directorio ni envío saliente ni ARECF del comprador | ALTO |
| N-02 | e-CF y contabilidad | Tratar el rechazo DGII | NO | `fiscal-submission.service.ts:51-55, 501-502`; `invoices.service.ts` `cancellationBlocker`; `return-dataset.ts:117-118` | Informe Técnico §4; Descripción Técnica (`secuenciaUtilizada`) | Callejón sin salida; contamina el 607 y el IT-1 | ALTO |
| N-03 | e-CF | ISC | PARCIAL | `dgii.adapter.ts` `exciseOf`; `sales-tax.engine.ts:303` | Informe Técnico §14 | Sectores con ISC no facturan | MEDIO |
| N-04 | DevOps | Fusión con CI verde | ERR | Runs `48979475289` (en curso al fusionar), `48977243449` (fallido) y `48981071112` | Buena práctica | Regresiones sin detectar | MEDIO |
| N-05 | Seguridad y despliegue | Almacén de CA acreditadas | PARCIAL | `.env.example:454`; `signing-certificate.service.ts` (rechazo sin almacén) | Ley 126-02 | Sin procedimiento, el producto no arranca la emisión | MEDIO |
| N-06 | Pruebas | La conformidad mide solo la estructura | Observación | `ecf-xsd-conformance.spec.ts:55` (`MontoPago` 2058,32 frente a `MontoTotal` 1710) | — | Un *fixture* incoherente pasa | BAJO |
| N-07 | e-CF | RNC con dígito verificador en el validador | PARCIAL | `ecf-validator.service.ts:369-372` | — | Solo la longitud (mitigado aguas arriba) | BAJO |
| V-01 | Verificación | 252 migraciones y deriva | IMP-V | `check:schema-drift` rc=0 | — | — | — |
| V-02 | Verificación | 14 `verify:*` con base real | IMP-V | `evidencias/verificaciones-base-real.txt` | — | — | — |
| V-03 | Verificación | 91 suites y 1.623 pruebas (einvoicing, markets, pos, invoices, accounts-payable, compliance) | IMP-V | `evidencias/jest-modulos-fiscales.txt` | — | — | — |
| V-04 | Verificación | Respaldo y restauración | IMP-V | `evidencias/respaldo-restauracion.txt` | — | — | — |

---

## 17. Matriz de puntuaciones

| # | Área | Re-aud. 12-dic (`48d9edbd`) | **Hoy (`0d60aa59`)** | Justificación | Deficiencias y riesgos | Recomendación |
|---|---|---|---|---|---|---|
| 1 | Completitud funcional | 7 | **7** | Núcleo completo | N-01, N-02, N-03; IR-1, IR-18, RST | §19 Fase 1 |
| 2 | Robustez | 6 | **6** | Verificaciones y pruebas en verde; *outbox* y bloqueos | N-02; N-04 | Manejo de rechazos; CI obligatorio |
| 3 | Madurez del producto | 5 | **5** | Diseño maduro | Cero operación real | Piloto |
| 4 | Arquitectura | 7 | **7** | Paquetes por mercado; *outbox*; *lease* | Modelo de destinatario único | §7.3 |
| 5 | Calidad del código | 7 | **7** | Estricto y documentado | Velocidad > control | Revisión |
| 6 | Seguridad | 6 | **6** | H-02 y H-03 corregidos y probados | Sin pentest; sin KMS; N-05 | Pentest; KMS |
| 7 | Escalabilidad | 5 | **5** | Diseño apto para PYMES | Sin evidencia | Carga |
| 8 | Rendimiento | NV | **NV** | — | Sin pruebas | Carga |
| 9 | Mantenibilidad | 7 | **7** | Reglas con vigencia | Amplitud de 19 mercados | — |
| 10 | Base de datos | 6 | **7** | Deriva corregida; RLS; retención; restauración probada | PITR y WORM en infraestructura | — |
| 11 | APIs e integraciones | 6 | **5** | DGII casi completa | **N-01** (falta todo el canal hacia compradores); sin transmisión real | §7.3 |
| 12 | DevOps | 3 | **4** | Imágenes, *release* firmado, respaldo en CI, alertas | N-04; sin IaC ni CD | Protección de rama |
| 13 | Calidad contable | 7 | **7** | `verify:ledger`, etc. ✓ | N-02 | — |
| 14 | Cumplimiento tributario DO | 6 | **6** | Ley 30-26 y NG 02-2026 | RST; [PC] | Contador |
| 15 | Formularios fiscales | 6 | **6** | 606-609, 623 y borradores | N-02 en el 607 y el IT-1; IR-1 e IR-18 | — |
| 16 | Facturación electrónica | 7 | **6** | 23/23 XSD; ciclo DGII | **N-01, N-02, N-03** | Fase 1 |
| 17 | Preparación como emisor | 5 | **5** | Apto para entrar a certificación | No apto para operar (N-01, N-02, N-05) | Fase 1 |
| 18 | Preparación como PSFE | 2 | **2** | Multiinquilino | KMS, delegación, operación | §9 |
| 19 | Adaptación al mercado DO | 7 | **7** | Identidad, impuestos, formatos y POS | — | — |
| 20 | Preparación comercial | 4 | **4** | Afirmaciones legítimas disponibles | §14 | Fases 1-5 |

**Media simple** (19 áreas): 109 / 19 = **5,7**. **Ponderada** (doble peso a 2, 6, 12, 14, 16, 17 y 20, el mismo criterio de la auditoría anterior): 146 / 26 = **5,6 / 10**.

La nota global no sube pese a que la remediación es real. Las mejoras en base de datos y DevOps se compensan con los dos huecos nuevos del ciclo de vida, que afectan a facturación electrónica e integraciones.

### 17.1 Índice específico: «¿qué tan listo está para facturar?»

| Capacidad | Listo |
|---|---|
| Generar el documento fiscal correcto (estructura, impuestos, numeración, firma, QR) | **Sí** |
| Transmitirlo a la DGII y conocer su veredicto | Sí en código (NV) |
| Entregarlo al comprador no electrónico (RI) | Sí |
| **Entregarlo al comprador electrónico** | **No** |
| Recibir e-CF de proveedores y responder | Sí |
| **Resolver un rechazo** | **No** |
| Facturar en contingencia | Sí |
| Facturar con ISC | No |
| Reflejarlo en contabilidad y declaraciones | Sí, salvo los rechazados |

Lectura: de los **9 bloques** que necesita una facturación electrónica operable, hay **6 listos**, **1 sin verificar** contra la DGII y **2 ausentes**, más ISC para ciertos sectores. Es la última milla, no el núcleo.

---

## 18. Análisis de riesgos

| ID | Sev. | Descripción | Evidencia | Consecuencia | Prob. | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|---|---|
| R-01 | ALTO | El e-CF no llega al comprador electrónico (N-01) | §7.3 | Incumplimiento operativo en cada venta B2B; el cliente no puede aprobar; fricción comercial | Cierta | Alto | 1 | Directorio, envío y ARECF |
| R-02 | ALTO | Rechazo sin salida (N-02) | §7.4 | Ventas e ITBIS sobredeclarados; cuentas por cobrar falsas; soporte saturado | Alta al inicio | Alto | 1 | Manejador de rechazo y reemisión; excluir de las declaraciones |
| R-03 | MEDIO | Sin almacén de CA, nadie emite (N-05) | §13 | Despliegue inoperante, o la tentación de relajar la verificación | Media | Alto | 1 | Lista de CA INDOTEL, prueba de arranque y procedimiento |
| R-04 | MEDIO | Fusión sin CI verde (N-04) | §12.4 | Regresiones en la facturación | Alta | Medio | 1 | Protección de rama con *checks* obligatorios |
| R-05 | MEDIO | ISC rechazado (N-03) | §7.5 | Clientes de esos sectores no pueden facturar | Cierta en esos sectores | Medio | 2 | Código de la Tabla I en el catálogo |
| R-06 | MEDIO | Aceptación DGII no verificada | §2 | Rechazos por reglas no documentadas | Media | Medio | 2 | Certificación de un piloto (administrativo) |
| R-07 | MEDIO | Claves de certificados sin KMS | §13 | Exposición de las claves de todos los inquilinos si se filtra la clave de despliegue | Baja | Muy alto | 3 | KMS o HSM |
| R-08 | BAJO | La prueba XSD mide solo estructura (N-06) | §7.1 | Falsa sensación de cobertura | — | Bajo | 3 | Pasar los *fixtures* por el validador |

---

## 19. Roadmap

Las estimaciones son preliminares: suponen un desarrollador con conocimiento del código y reutilización de los servicios existentes.

### Fase 1: correcciones críticas para facturar (≈3-5 semanas)

| # | Prio. | Tarea | Problema | Depende de | Complejidad | Criterio de aceptación | Evidencia |
|---|---|---|---|---|---|---|---|
| 1.1 | P0 | Cliente de **Consulta Directorio** y **envío del e-CF al receptor** (autenticación por semilla contra el receptor, POST, guardado del ARECF, reintentos y estado visible) | N-01 | Transporte, firmador | Media-alta (1-2 sem.) | Un E31 a un RNC con URL en el directorio se entrega y queda su ARECF; un comprador no electrónico recibe la RI | Prueba de integración contra un receptor simulado (puede ser el propio `/fe/*` de otro inquilino) |
| 1.2 | P0 | **Ciclo del rechazo:** estado de negocio, reverso o exclusión contable, acción «corregir y reemitir» (reutilizar la secuencia si `secuenciaUtilizada=false`), exclusión del 607 y del IT-1 | N-02 | 1.1 no | Media-alta (1-2 sem.) | Factura rechazada → reemitida con vínculo; libros y 607 sin el rechazado | `verify:invoicing` ampliado |
| 1.3 | P0 | **Almacén de CA DO:** lista documentada de las CA acreditadas por INDOTEL, script de ensamblado, prueba de arranque en producción | N-05 | — | Baja (2-3 días) | El arranque en producción sin almacén falla con un mensaje claro; con almacén, se carga un certificado real | Documento y prueba |
| 1.4 | P0 | **Protección de `main`**: CI obligatorio y sin fusión con *checks* en curso | N-04 | — | Baja (horas) | Regla de rama activa | Configuración de GitHub |

### Fase 2: cumplimiento fiscal

| # | Prio. | Tarea | Criterio de aceptación |
|---|---|---|---|
| 2.1 | P1 | ISC: código de la Tabla I en el producto o el impuesto → constructor (N-03) | Factura con ISC emitida y XSD-válida desde el flujo real |
| 2.2 | P1 | Pasar los *fixtures* de conformidad por `assertValid` (N-06) | El *fixture* incoherente falla |
| 2.3 | P1 | Validación de los regímenes de retención [PC] por un contador | Acta de revisión |
| 2.4 | P2 | IR-1, IR-18, RST | Borradores con pruebas |

### Fase 3: robustecimiento tecnológico

KMS para las claves de certificados; *workers* para la firma y el XSD; pruebas de carga del POS y del receptor; pentest y DAST de `/fe/*` y de la API.

### Fase 4: maduración del producto

Bandeja de rechazos y observaciones (aceptado condicional) con acciones guiadas; panel de envíos al comprador; reportes de conciliación entre e-CF emitidos y aceptados por la DGII.

### Fase 5: preparación comercial

IaC y CD a un entorno real con PITR y WORM; monitoreo conectado a las alertas existentes; documentación de alta del cliente (certificado, URL del receptor, rangos).

---

## 20. Calificación global, clasificación y dictamen

**Calificación global: 5,6 / 10** (ponderada).

**Clasificación comercial: MVP EN DESARROLLO (avanzado)**, en el límite superior de la categoría.

**Justificación:**

- El núcleo de facturación electrónica es de calidad, conforme a los esquemas y está probado internamente. Las correcciones de seguridad y operación declaradas se verificaron.
- Sin embargo, faltan dos piezas que cualquier cliente real encuentra en su primera semana: el e-CF no llega a su comprador electrónico, y un rechazo de la DGII no tiene salida y contamina libros y declaraciones.
- Ninguna de las dos es administrativa: son desarrollo pendiente.

**Paso a la siguiente categoría.** Cerrar la Fase 1 (≈3-5 semanas) dejaría el software **técnicamente listo para facturar electrónicamente**. Con eso pasaría a **COMERCIALIZABLE CON LIMITACIONES** en cuanto un cliente piloto supere la certificación DGII. Ese trámite queda fuera del alcance de esta evaluación y sigue siendo indispensable para operar legalmente.

**No confundir:** estar técnicamente listo no equivale a estar autorizado. Ni el contribuyente puede emitir sin certificarse como emisor, ni la empresa puede ofrecer el servicio a terceros sin la autorización como PSFE.

---

## 21. Fuentes

**Oficiales archivadas** (`docs/fiscal/do-republica-dominicana/`, con su SHA-256 en `SHA256SUMS.txt`):

- Informe Técnico e-CF v1.0 (DGII): §4 Modelo Emisor-Receptor, §12-13, §14 y §18.2.3. Oficial: https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf (consultado el 2026-12-12).
- Descripción Técnica de Servicios DGII (may-2026): Consulta Directorio, recepción, estado y `secuenciaUtilizada`. https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Descripcion%20Tecnica%20Servicios%20DGII.pdf
- Proceso de Certificación para ser Emisor Electrónico (pasos 7-12). https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Documentaciones%20Proceso%20de%20Certificaci%C3%B3n%20FE/Proceso%20de%20Certificacion%20para%20ser%20Emisor%20Electronico.pdf
- Preguntas Técnicas e-CF (DGII): primero a Impuestos Internos y luego al receptor. https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Preguntas%20frecuentes/T%C3%A9cnicas/Preguntas%20T%C3%A9cnicas%20e-CF.pdf
- Formato e-CF v1.0, Formato RFCE v1.0, XSD v1.0, Firmado de e-CF, Instructivo de Contingencia de FE.
- Ley 32-23, Decreto 587-24, NG 01-2020, NG 10-21, Ley 126-02, Ley 30-26, NG 02-2026, Avisos 06-26 y 14-26: ver la §4 y la §21 de la re-auditoría del 12-dic.

**Hechos posteriores** (consultados el 2026-12-12):

- DGII, «Nuevos plazos Facturación Electrónica colmados, pymes, otros sectores» (30-nov-2026): https://www.dgii.gov.do/noticias/Paginas/Nuevos-plazos-Facturacion-Electronica-colmados-pymes-otros-sectores.aspx
- Presidencia de la República: https://www.presidencia.gob.do/noticias/nuevos-plazos-de-facturacion-electronica-para-colmados-pymes-y-otros-sectores-seran
- Fuente secundaria, solo para contraste: Revista Mercado, https://revistamercado.do/market-brief/finanzas/la-dgii-dara-en-2027-los-nuevos-plazos-de-la-factura-electronica-que-pasa-con-colmados-y-mipymes/

---

## 22. Inventario de lo revisado y lo pendiente

**Revisado en profundidad:**

- `einvoicing/regimes/do/*`: adaptador, firmador, validador, endpoints y transporte.
- `einvoicing/services/*`: rangos, envíos, certificados e identidad del firmante.
- `invoices.service.ts`: ruta de anulación.
- `compliance/returns/return-dataset.ts`.
- `markets/do/returns/sales-607.ts`.

**Ejecutado:**

- Migraciones.
- 14 `verify:*` y `check:schema-drift`.
- Jest de 6 módulos (91 suites y 1.623 pruebas).
- XSD con `xmllint` (23/23).
- Respaldo y restauración.

**Por muestreo:** POS, compras, renderizado de la RI y detalle de factura en la interfaz.

**Pendiente o no verificable:**

- Pruebas del frontend.
- Suite completa del backend en este commit (el CI estaba en curso).
- Construcción de las imágenes Docker.
- Transmisión real a la DGII.
- Carga de los TXT en las herramientas de la DGII.
- Pentest y pruebas de carga.

**Reproducir:** desde la raíz, tras `npm ci`:

- Ejecutar `bash docs/auditorias/2026-12-12-reauditoria-integral-RD/evidencias/reproducir.sh` para la validación XSD.
- Ejecutar los `npm run verify:*` listados en `evidencias/verificaciones-base-real.txt`, con el entorno de `ci.yml`.

---

## 23. Remediación de los hallazgos (12-dic-2026)

Rama `claude/modest-archimedes-bip8x1`, sobre `0d60aa59`. Las §1–§22 se conservan tal como se escribieron: describen el estado auditado. Esta sección dice qué cambió, con qué prueba y qué queda.

### 23.1 Hallazgos

| ID | Estado | Commit | Qué se hizo | Prueba |
|---|---|---|---|---|
| **N-01** | **Cerrado en código** | `b4224ad1`, `357b3fb2` | Directorio de la DGII por RNC (`obtenerdirectorioporrnc`) con caché y token; envío del e-CF aceptado (E31, E33, E34, E44, E45) al `urlRecepcion` del comprador, con semilla y `validacioncertificado` cuando el receptor los exige; lectura del ARECF: XSD, firma, firmante igual al comprador, e-NCF y RNC iguales. Estados `DELIVERED`, `NOT_RECEIVED` (motivos 1–4; el 3, duplicado, cuenta como entregado), `NOT_ELECTRONIC`, `SKIPPED` y `FAILED`. Reintento con espera exponencial (5 min a 6 h, 10 intentos) desde un reconciliador exclusivo por réplica. El envío solo va a direcciones públicas HTTPS, sin redirecciones ni proxy, y la respuesta tiene tope de tamaño. Hay un panel en el detalle de la factura con estado, reintento manual y descarga del ARECF, y una alerta `CounterpartyDeliveryFailed`. Un e-CF que sustituye un NCF de contingencia no se entrega: va solo a la DGII (Estándares §6.2) | `dgii-counterparty-delivery.integration.spec.ts` (10, base real con RLS), `dgii-counterparty-client.spec.ts` (18), `detail.spec.ts` |
| **N-02** | **Cerrado** | `4e73d549` | Un e-CF rechazado deja de ser un callejón sin salida: se corrige y se reemite con un e-NCF nuevo, y el rechazado queda como secuencia utilizada. Se puede anular la factura y revertir su asiento. No entra en el 607 ni en el IT-1 | Suite del backend; `return-dataset` y facturas |
| **N-03** | **Cerrado** | `53e5a1b9`, `96cf8a6e` | Contrato `MarketExcise`: el producto lleva su código de la Tabla I; el ISC específico y el ad valorem se calculan y llegan al e-CF con su código y la línea | `excise.spec.ts`, `ecf-excise-flow.spec.ts` |
| **N-04** | **Cerrado en el repositorio; falta aplicarlo en GitHub** | `ea8ddaa4` | Un único check obligatorio, «CI required», que falla si falla cualquier trabajo. El ruleset de `main` (`.github/rulesets/main.json`: sin borrado, sin *force-push*, PR obligatorio, check estricto) y `tools/ci/apply-branch-ruleset.sh` para aplicarlo o comprobarlo. Un testigo (`merge-discipline.yml`) abre una incidencia por cada fusión sin CI verde | Ver §23.3 |
| **N-05** | **Cerrado** | `e7cf89c9`, este commit | El almacén de CA se construye desde la TSL de INDOTEL y se verifica su firma XMLDSig y la huella fijada del firmante: 12 CA vigentes. `verify:trust-store` corre en CI. Un despliegue real (`isDevLikeEnvironment()` falso: producción, *staging* o NODE_ENV sin fijar) no arranca sin almacén legible y vigente. El vencimiento más próximo se publica como métrica, con la alerta `SigningTrustStoreExpiring`. Procedimiento en `docs/operacion/almacen-ca-firma-RD.md` | `signing-trust-store.check.spec.ts` (7), `build-ca-bundle.test.mjs` (5) |
| **N-06** | **Cerrado** | `f9054309` | Los *fixtures* de conformidad pasan también por el validador de negocio; el incoherente se corrigió | `ecf-xsd-conformance.spec.ts` |
| **N-07** | **Cerrado** | `f9054309` | El validador del e-CF exige el dígito verificador del RNC y de la cédula | `ecf-validator` |

Además, a partir de la comparativa con la referencia (`../2026-12-12-comparativa-dgii-ecf-referencia/INFORME.md`, §7–§8), se corrigieron la firma sin espacios preservados, las peticiones a la DGII según su estándar (`625353da`), L-01…L-12 salvo L-10, y los caracteres restringidos de la *Descripción Técnica Emisores Electrónicos* (`xml-dgii-references.ts`).

### 23.2 Verificación al cierre

Todo se ejecutó en este contenedor, con PostgreSQL 16 y Redis reales y el entorno de `ci.yml`:

| Comprobación | Resultado |
|---|---|
| Jest del backend, completo | 446 suites, **5.725 pruebas**, 0 fallos |
| Jest de `client-web` | 273 suites, **1.713 pruebas**, 0 fallos |
| Jest del POS | 9 suites, 66 pruebas, 0 fallos |
| `tsc --noEmit` (API app/spec, client-web app/spec) | Sin errores |
| ESLint sobre lo cambiado | 0 errores |
| `check:schema-drift`, `i18n:verify`, `verify:boot` | OK |
| 59 `verify:*` con base real | OK, salvo `verify:desktop-policy` (y `verify:security`, que lo incluye). Falla porque falta `apps/desktop/node_modules` (`js-yaml`) en este contenedor; esta rama no toca `apps/desktop`, y en CI se instala |
| `verify:rls-runtime` | No ejecutado: necesita la conexión `virtex_app` de CI |

### 23.3 Lo que este repositorio no puede hacer por sí mismo

1. **Aplicar el ruleset de `main` (N-04).** El token de esta sesión no tiene permiso de administración (403). Un propietario del repositorio ejecuta `tools/ci/apply-branch-ruleset.sh`, o importa `.github/rulesets/main.json` en *Settings → Rules → Rulesets*. Hasta entonces, el testigo detecta las fusiones indebidas pero no las impide.
2. **Confirmar la huella del firmante de la TSL** (`2424b712…567d88`) por un canal de INDOTEL independiente de la propia lista.

### 23.4 Lo que sigue siendo «NV» (trámite o entorno real)

- **Transmisión real a TesteCF** (L-10): semilla, E31, E32 y consulta, con el certificado de un contribuyente. Es lo que convierte «Sí en código (NV)» en «Sí». Hace falta una corrida manual con un certificado de prueba de la DGII: semilla → token → `recepcion` → `consultaresultado`.
- **Entrega a receptores reales**: el directorio solo existe en TesteCF y producción, y cada receptor implementa el estándar a su manera. El primer piloto debe vigilar la alerta `CounterpartyDeliveryFailed`.
- Certificación como emisor y, si aplica, como PSFE (fuera de alcance, §2).

### 23.5 Puntuación recalculada

Solo cambian las áreas que tienen nueva evidencia en código y pruebas. Las que dependen de operación real (3, 7, 8, 18, 20) no se mueven.

| # | Área | Antes | **Ahora** | Motivo |
|---|---|---|---|---|
| 1 | Completitud funcional | 7 | **8** | N-01, N-02 y N-03 |
| 2 | Robustez | 6 | **7** | Rechazos con salida; reintentos acotados; consulta al portal de estatus |
| 11 | APIs e integraciones | 5 | **6** | Canal emisor→receptor completo; sin transmisión real (NV) |
| 12 | DevOps | 4 | **5** | Check único, ruleset y testigo; el ruleset aún no está aplicado |
| 13 | Calidad contable | 7 | **8** | Un rechazado ya no contamina los libros |
| 15 | Formularios fiscales | 6 | **7** | Un rechazado ya no entra en el 607 ni en el IT-1; quedan IR-1 e IR-18 |
| 16 | Facturación electrónica | 6 | **8** | N-01, N-03, N-06 y N-07; caracteres de la DGII |
| 17 | Preparación como emisor | 5 | **7** | N-01, N-02 y N-05; falta TesteCF |
| — | Resto | = | = | Sin cambio |

**Media simple:** 119 / 19 = **6,3**. **Ponderada** (mismo criterio que §17): 162 / 26 = **6,2 / 10**, antes 5,6.

Índice de §17.1: de los 9 bloques, **8 están listos en código**; solo el veredicto real de la DGII sigue sin verificar. La entrega al comprador electrónico, la resolución de rechazos y el ISC pasan de «No» a «Sí».

**Clasificación:** el software queda **técnicamente listo para entrar a certificación como emisor electrónico**. Sigue en *MVP avanzado* hasta que un piloto supere TesteCF y CerteCF. Ese es el paso a *COMERCIALIZABLE CON LIMITACIONES* que anticipaba la §20.
