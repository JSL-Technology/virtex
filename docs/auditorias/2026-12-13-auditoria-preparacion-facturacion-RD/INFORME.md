# Auditoría integral de Virtex: ¿qué tan listo está para facturar en la República Dominicana?

| Campo | Valor |
|---|---|
| Objeto auditado | `JSL-Technology/virtex`, commit **`e1bec785`** (HEAD de `main` el 13-dic-2026, tras fusionar el PR #200: remediación N-01..N-07 y L-11) |
| Fecha de la auditoría | 13 de diciembre de 2026 |
| Fecha de corte normativa | 9 de diciembre de 2026. Los hechos posteriores que constan en fuentes oficiales o de prensa se anotan aparte. |
| Enfoque pedido | **Preparación técnica y funcional para facturar**, con lo que existe hoy en el código, **aunque no se haya probado contra la DGII**. **Se excluyen los trámites administrativos**: postulación, certificación, declaración jurada, autorización como PSFE y contratos. |
| Relación con auditorías previas | Hay tres auditorías del 10 al 12 de diciembre en `docs/auditorias/`. La última, `2026-12-12-auditoria-independiente-facturacion-RD`, recalificó su propio trabajo a **6,2/10** tras la remediación N-01..N-07. **Esa recalificación la hizo el mismo equipo que corrigió.** Aquí se tratan sus afirmaciones como hipótesis y se comprueban en el código y ejecutándolo. |
| Naturaleza | Dictamen técnico. **No es una opinión jurídica ni un dictamen fiscal.** Lo normativo debe confirmarlo un contador público autorizado o un abogado tributarista dominicano. |

**Estados usados en este informe:**

- **IMP-V**: implementado y verificado en esta auditoría (ejecución propia).
- **IMP-SP**: implementado, sin prueba externa suficiente (código leído y pruebas del proyecto en verde, sin contraste con la DGII).
- **PARCIAL**.
- **ERR**: implementado con defecto.
- **DOC**: documentado, sin implementación.
- **NO**: inexistente.
- **NV**: no verificable con los materiales disponibles.
- **[PC]**: pendiente de confirmación normativa.

---

## 1. Resumen ejecutivo

### 1.1 Respuesta corta

**La facturación de Virtex está técnicamente terminada en código en todo lo que se puede comprobar sin la DGII.** Es la primera auditoría de esta serie que no encuentra ningún hueco de ciclo de vida abierto en el e-CF:

- Construye los 10 tipos de e-CF y el RFCE. Los **23/23 XML** de prueba validan contra los XSD oficiales con `xmllint`.
- Firma, calcula el código de seguridad y el QR, y se autentica con la semilla.
- Envía, obtiene el Track ID y consulta el estado.
- Resuelve el **rechazo** con reemisión o anulación, y reutiliza el e-NCF cuando la DGII dice `secuenciaUtilizada=false`.
- **Entrega al receptor electrónico del comprador** consultando el Directorio y verifica su ARECF firmado.
- Recibe e-CF de terceros y aprobaciones comerciales.
- Opera en contingencia con serie B, factura desde el POS y genera los asientos y los formatos 606-609 y 623.

En este commit pasan, con base de datos real:

- 12 verificaciones de extremo a extremo.
- 109 comprobaciones del ciclo de facturación.
- **1.752 pruebas** en 105 suites de los módulos fiscales.

**Lo que no se puede afirmar es que la DGII lo acepte.** No hay una sola transmisión real a TesteCF ni a CerteCF. La validación con el XSD es necesaria, pero no suficiente: la DGII aplica además más de un centenar de validaciones de negocio que solo se conocen enviando.

Por eso el software está **listo para entrar en las pruebas de la DGII, no para facturar a un cliente real**. El paso que falta es técnico, no administrativo: transmitir y corregir lo que la DGII rechace.

Además se encontraron **defectos nuevos de menor gravedad**, ninguno bloqueante para certificar:

| ID | Gravedad | Hallazgo |
|---|---|---|
| **A-01** | MEDIO | La **representación impresa (PDF)** de las notas de crédito y débito electrónicas (E33/E34) **no muestra el e-NCF modificado**. El ticket del POS sí lo muestra. |
| **A-02** | MEDIO | El PDF **no desglosa el ISC** en los totales. Una factura con selectivo muestra un desglose que no suma el total. |
| **A-03** | MEDIO | El reconciliador de envíos es **serial y de un solo pase para todos los inquilinos** (50 documentos por inquilino cada 5 minutos). La firma y el XSD corren en el hilo principal. Es suficiente para PYMES y no está probado con carga. |
| **A-04** | MEDIO | En **CerteCF** no hay Directorio publicado: las entregas al comprador quedan en `SKIPPED`. El flujo emisor→receptor solo se podrá ejercitar en TesteCF o en producción. |
| **A-05** | MEDIO | El CI de `main` en `e1bec785` seguía en curso al cerrar. **No se ve ningún ruleset en `main` por la API** (la lista sale vacía). El CI del PR #200 sí está verde. |
| **A-06** | MEDIO (PSFE) | Los certificados se cifran con **una sola clave de aplicación** (`SIGNING_CERT_ENCRYPTION_KEY`, scrypt + AES-256-GCM), sin KMS/HSM ni rotación. Es aceptable para un emisor; es insuficiente para un PSFE. |
| **A-07** | BAJO | La entrega al comprador espera a que la DGII **acepte** el e-CF. El Informe Técnico la sitúa después del Track ID. Es defendible, porque la aprobación comercial solo cabe sobre e-CF aceptados, pero retrasa la entrega si la DGII deja el documento «En proceso». |
| **A-08** | BAJO | Una suite de pruebas intenta contactar el **portal de estatus real de la DGII** (`ETIMEDOUT` en el log): hay red en pruebas unitarias. |

### 1.2 Respuestas directas a las 15 preguntas

| # | Pregunta | Respuesta | Evidencia |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está? | **Muy desarrollado.** Monolito NestJS con unas 70 áreas de negocio y unos 250.000 LOC de backend. Las **255 migraciones** se aplican desde cero sin error. La facturación DO (e-CF, POS, compras, formatos y declaraciones) está en código y probada. | §5; `evidencias/verificaciones-base-real.txt` |
| 2 | ¿Qué tan completo está? | **Facturación: completo en código** (los 10 tipos, RFCE, eventos, entrega, rechazo, ISC y contingencia). **ERP:** núcleo contable, compras, inventario y nómina DO completos. CRM, manufactura, proyectos y RR. HH. son delgados. Faltan IR-1, IR-18 y RST. | §5, §6 |
| 3 | ¿Qué tan robusto y maduro es? | **Robusto en diseño:** bloqueo pesimista de la numeración, *outbox* con *lease*, idempotencia por Track ID, reintentos acotados, consulta del portal de estatus. **Madurez baja en operación:** cero transmisiones reales y cero clientes. | §12 |
| 4 | ¿Qué tan seguro es? | **Diseño sólido:** RLS en la base, verificación de firmante por cadena de CA y RNC, receptor con límite de tasa. **0 vulnerabilidades altas o críticas** en dependencias de producción y 49 moderadas. **Sin pentest: no se declara «seguro».** | §13 |
| 5 | ¿Puede escalar como SaaS? | **Para PYMES, sí, por diseño. Para volúmenes altos, NV:** no hay prueba de carga, y el reconciliador y la firma son seriales (A-03). | §12.3 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Sí en lo esencial:** RNC y cédula con dígito verificador, ITBIS 18/16/0/exento, ISC por Tabla I, propina legal, retenciones (NG 02-05, 07-09 y 02-2026; Ley 30-26), e-NCF con vencimiento y serie B. | §10 |
| 7 | ¿Cumple las exigencias técnicas actuales de la DGII? | **En todo lo verificable sin la DGII, sí:** estructura 23/23, firma, QR, modelo emisor-receptor, contingencia y rechazo. **La aceptación real es NV.** | §7 |
| 8 | ¿Genera los formularios fiscales? | **Archivos:** 606, 607, 608, 609 y 623. **Borradores para digitar:** IT-1 con su Anexo A, IR-17, IR-3, IR-2, anticipos y TSS. **No:** IR-1, IR-18 y RST. No se ha cargado ningún archivo en las herramientas de la DGII (NV). | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **Técnicamente sí, a falta de la prueba real**, y con los defectos de representación impresa A-01 y A-02. | §7 |
| 10 | ¿Puede operar como emisor electrónico? | **Está listo para entrar a las pruebas de la DGII.** No debe facturar en producción hasta superar TesteCF y CerteCF y corregir A-01 y A-02. | §8 |
| 11 | ¿Puede operar como PSFE? | **No.** Faltan la operación (KMS/HSM, SLA, DR demostrado, monitoreo conectado, soporte 24/7, delegación de roles por cliente) además de la autorización legal. | §9 |
| 12 | ¿Está listo para venderse? | **No para venta abierta con e-CF.** Sí para un **piloto acompañado** en TesteCF. Con NCF tradicional (serie B) técnicamente podría facturar hoy, pero desde el 1-nov-2026 Grandes Locales y Medianos solo pueden emitir e-CF (Aviso 17-26). | §14 |
| 13 | ¿Qué impide su comercialización? | **Técnico:** ninguna transmisión real a la DGII, A-01 y A-02, ausencia de operación de producción (IaC, PITR, monitoreo conectado, pruebas de carga). **Administrativo (fuera de alcance):** certificación y contratos. | §18 |
| 14 | ¿Qué corregir primero? | 1) Transmitir el set de pruebas a TesteCF y corregir los rechazos. 2) A-01 y A-02. 3) Ruleset de `main` con CI obligatorio. 4) Prueba de carga del ciclo de emisión. | §19 |
| 15 | ¿Calificación global? | **6,4 / 10** (media simple de 19 áreas calificadas; Rendimiento es NV). **Índice de preparación técnica de la facturación: 7,3 / 10.** | §17 |

### 1.3 Verificación de las afirmaciones de remediación (PR #200)

| ID | Declarado | ¿Verificado aquí? | Cómo |
|---|---|---|---|
| N-01 entrega al receptor | Corregido | **Sí** | Lectura de `dgii-counterparty-delivery.service.ts`, `dgii-directory.service.ts` y `dgii-counterparty-client.ts`. Suite `dgii-counterparty-delivery.integration.spec.ts` en verde. Se encontraron A-04 y A-07. |
| N-02 ciclo del rechazo | Corregido | **Sí, de extremo a extremo** | `verify:invoicing`, 20 comprobaciones del rechazo: reemisión con el mismo e-NCF, reemisión con e-NCF nuevo, anulación con reversión de asientos e inventario, devolución del número al rango, exclusión del 607 y 608, y restauración de la factura al anular la nota |
| N-03 ISC | Corregido | **Sí** | `markets/do/taxes/excise.ts` (Tabla I, códigos 002-039, fórmulas de los campos 104-109), `ecf-excise-flow.spec.ts` en verde, XML con ISC válido contra el XSD. Se encontró A-02 en el PDF. |
| N-04 disciplina de CI | Parcial | **Parcial** | Hay un check único «CI required», verde en el PR #200. **No hay ruleset visible en `main`**. CI de `main` en curso al cierre. |
| N-05 almacén de CA | Corregido | **Sí** | `verify:trust-store` 5/5 y `verify:env-gating` en verde |
| N-06, N-07 dígito verificador del RNC y la cédula | Corregido | **Sí** | `verify:fiscal-identity` en verde. El validador previo rechaza identificaciones inválidas (`verify:ecf`). |
| L-11 portal de estatus | Corregido | **Sí, en código** | `FiscalSubmissionReconciler` consulta `authorityAnnouncedDown` antes de reintentar |

**Conclusión:** la remediación declarada es real y funciona. La autocalificación de 6,2 era, si acaso, conservadora en facturación. No lo es en operación ni en preparación comercial.

---

## 2. Alcance y limitaciones

**Alcance:**

- Lectura del código de `einvoicing/**` (adaptador DGII, entrega, directorio, rechazo, reconciliador y bóveda de certificados), de `markets/do/**` (ISC, formatos y declaraciones) y de `invoices/services/invoice-renderer.service.ts` con su plantilla.
- Ejecución con **PostgreSQL 16 y Redis 7 reales**, con la misma configuración que `ci.yml`:
  - 255 migraciones;
  - 12 `verify:*`;
  - Jest de 7 módulos (105 suites, 1.752 pruebas);
  - validación XSD independiente con `xmllint` (libxml 2.9.14);
  - un script propio, ajeno al código del producto, que comprueba la aritmética de los XML;
  - `npm audit` de dependencias de producción.
- Cotejo con los documentos oficiales archivados en `docs/fiscal/do-republica-dominicana/`: Informe Técnico e-CF v1.0, Descripción Técnica de Servicios DGII, Modelos Ilustrativos de Representación Impresa, Proceso de Certificación y XSD v1.0.
- Contraste en Internet de la vigencia normativa (§4).
- Estado del CI y de los rulesets por la API de GitHub.

**Limitaciones:**

| Limitación | Efecto |
|---|---|
| Ninguna transmisión a TesteCF ni a CerteCF (requiere el alta en la DGII) | **La aceptación por la DGII es NV.** Es la limitación más importante de este informe. |
| Sin pentest, DAST ni pruebas de carga | Seguridad calificada por diseño y pruebas; Rendimiento: **NV** |
| Los TXT 606-609 y 623 no se cargaron en la herramienta ni en la OFV de la DGII | Estructura cotejada con la documentación; aceptación NV |
| No se ejecutaron el frontend ni la suite completa del backend | El resto de módulos se califica por lectura de muestras, por las pruebas de `verify:*` y por las auditorías previas |
| `npm ci --ignore-scripts` | El módulo nativo `isolated-vm` (extensiones) no se compiló. No afecta a la facturación. |
| Los Modelos Ilustrativos de RI son imágenes | El cotejo del PDF se limitó a los elementos nombrados en el índice y en el Informe Técnico |
| Los XSD de e-CF 31, RFCE 32 y ACECF publicados por la DGII **no compilan en libxml2** | Para validar se aplicaron en una copia las tres mismas correcciones sintácticas que documenta `dgii-xsd.ts` (un espacio en un nombre de tipo y el grupo `(?:` no soportado por XSD). Ninguna cambia lo que se acepta. |

---

## 3. Metodología

1. **Ruta real de emisión, no *fixtures*:** `invoices.service` → `FiscalRangeService.drawNext` → `FiscalSubmissionService` (*outbox*) → `DgiiRegimeAdapter.build/seal/transmit` → reconciliador → entrega al comprador → rechazo.
2. **Contraste con el modelo operativo oficial:** Informe Técnico e-CF §8, figuras I y II, pasos obligatorios 1-4 con receptor electrónico y 1-3 con receptor no electrónico.
3. **Validación independiente:** `xmllint` contra los XSD (`evidencias/xsd-validacion-e1bec785.txt`) y un script Python propio de coherencia aritmética (`evidencias/aritmetica-xml-e1bec785.txt`).
4. **Verificaciones con base real** (`evidencias/verificaciones-base-real.txt`) y Jest (`evidencias/jest-modulos-fiscales.txt`).
5. **Lectura dirigida** a buscar defectos que las pruebas no cubren. Así salieron A-01 a A-08.

---

## 4. Marco normativo vigente (corte 9-dic-2026, consultado el 13-dic-2026)

| Instrumento | Tipo / emisor | Vigencia | Requisito relevante | Efecto en el software | ¿Cumple? |
|---|---|---|---|---|---|
| **Ley 32-23** de Facturación Electrónica (16-may-2023) | Ley / Congreso | Vigente | e-CF obligatorio por calendario; sanciones (art. 27) | Toda venta en e-CF | **Sí en código**; aceptación NV |
| **Decreto 587-24**, Reglamento de la Ley 32-23 | Reglamento / Poder Ejecutivo | Vigente | Contingencia (arts. 40-43), prórroga única, PSFE | Serie B y contingencia | Sí (`verify:invoicing`: «un emisor electrónico no emite serie B sin contingencia declarada») |
| **NG 01-2020** | Norma general / DGII | Vigente | Emisión y uso de e-CF, acuse de recibo y aprobación comercial | Receptor y ACECF | Sí |
| **Ley 126-02** de Firma Digital | Ley | Vigente | Certificados de prestador acreditado (INDOTEL) | Firma y verificación de firmantes | Sí (almacén de CA, `verify:trust-store`) |
| **Informe Técnico e-CF v1.0** | Documentación técnica / DGII | Vigente | §7: e-NCF de 13 posiciones, vence el 31-dic del año siguiente. §8: modelo emisor-receptor. Redondeo, QR y código de seguridad. | Núcleo e-CF | **Sí** (A-07 sobre el momento de la entrega, BAJO) |
| **Descripción Técnica Servicios DGII** (may-2026) | Documentación técnica / DGII | Vigente | 10 servicios, incluidos Directorio, RFCE y `secuenciaUtilizada` | Transporte | **Sí**, los 10 en `dgii-endpoints.ts` |
| **XSD e-CF 31-47, RFCE, ACECF, ANECF, ARECF y Semilla v1.0** | Documentación técnica / DGII | Vigente | Estructura | Constructor | **Sí, 23/23** |
| **Modelos Ilustrativos de Representación Impresa** | Documentación técnica / DGII | Vigente | RI con ISC (1.4), nota de débito (1.5) y nota de crédito (1.6) con su referencia | PDF | **PARCIAL** (A-01, A-02) |
| **Aviso 14-26** (26-ago-2026) y **Aviso 17-26** (26-oct-2026) | Aviso / DGII | Vigente | Grandes Locales y Medianos: **solo e-CF tipo «E» desde el 1-nov-2026**; otro formato es infracción del art. 27 de la Ley 32-23 | La serie B ya no sirve a ese segmento | Informativo |
| **Aviso 06-26** y comunicados de nov-dic-2026 | Aviso y comunicado / DGII | Prórroga vencida el 15-nov-2026 | Micro, pequeños y no clasificados: sin sanciones «por el momento». **Nuevos plazos en el primer trimestre de 2027.** El 8-dic-2026 la DGII declaró que evalúa otra prórroga. **[PC]: no hay instrumento publicado.** | Urgencia comercial del segmento micro | Informativo |
| **Ley 11-92**, **Ley 253-12**, **Reglamento 293-11**, **Ley 30-26** | Ley y reglamento | Vigentes | ITBIS 18/16, ISC, ISR y anticipos | Motor de impuestos | Sí (§10) |
| **NG 02-05, 07-09, 08-04 y 02-2026** | Normas generales / DGII | Vigentes | Retenciones de ITBIS. La NG 02-2026 libera a los e-CF de la retención entre sociedades. | Retenciones | Sí; NG 08-04 (tarjetas) en el IT-1: NO |
| **NG 07-18, 10-18, 05-19** | Normas generales / DGII | Vigentes | Formatos 606-609 y facturas de consumo de RD$250.000 o más en el 607 | Formatos | Sí |
| Formatos de envío de datos (página DGII) | Orientación / DGII | Vigente | Según una infografía de la DGII, quien factura **100 % en e-CF no tiene que remitir el 607 ni el 608**. **El 606 sigue siendo obligatorio.** | El 607 y el 608 son opcionales para el emisor 100 % electrónico [PC] | Genera el 607 de todos modos: no es un error, pero conviene advertirlo |
| **Decreto 265-19** (RST) [PC] | Reglamento | Vigente [PC] | Régimen simplificado | — | **NO** |

**Fuentes** (consultadas el 13-dic-2026):

- Copias archivadas con SHA-256 en `docs/fiscal/do-republica-dominicana/` (`SHA256SUMS.txt`): Ley 32-23, Decreto 587-24, NG 01-2020, Ley 126-02, Ley 30-26, normas de retención, XSD, Informe Técnico y Descripción Técnica de Servicios.
- [Aviso 17-26 (DGII)](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/17-26.pdf)
- [DGII reitera emisión tipo «E» desde noviembre](https://dgii.gov.do/noticias/Paginas/DGII-reitera-emision-facturas-electronicas-tipo-E.aspx)
- [Nuevos plazos en el primer trimestre de 2027 (DGII)](https://www.dgii.gov.do/noticias/Paginas/Nuevos-plazos-Facturacion-Electronica-colmados-pymes-otros-sectores.aspx)
- Fuentes secundarias del 8-dic-2026: [Ensegundos](https://ensegundos.do/2026/12/08/dgii-evalua-ampliar-el-plazo-para-implementar-la-facturacion-electronica/) y [7días](https://7dias.com.do/2026/12/08/dgii-evalua-nueva-prorroga-para-la-facturacion-electronica-y-descarta-perseguir-a-los-contribuyentes/)
- [Informe Técnico e-CF v1.0 (DGII)](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf)
- [Formatos de Envío de Datos (DGII)](https://dgii.gov.do/cicloContribuyente/obligacionesTributarias/remisionInformacion/Paginas/formatoEnvioDatos.aspx)
- [Comprobantes Fiscales Electrónicos (DGII)](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscales/Paginas/comprobantesFiscalesElectronicos.aspx)

**Ningún cambio posterior al corte altera un requisito técnico.** Solo cambia la urgencia comercial del segmento micro y pequeño.

---

## 5. Inventario de módulos

### 5.1 Módulos de facturación (núcleo de este informe)

| Módulo | Ruta | Estado |
|---|---|---|
| Facturas, notas de crédito y débito, motor de impuestos | `invoices/` | **IMP-V** (`verify:invoicing`, 109 ✓) |
| Numeración fiscal B y E (bloqueo pesimista, reserva de números no consumidos) | `einvoicing/services/fiscal-range.service.ts` | **IMP-V** (0 e-NCF duplicados; reutilización sin hueco) |
| *Outbox* de envíos y reconciliador | `fiscal-submission.service.ts`, `.reconciler.ts` | IMP-SP (A-03) |
| Adaptador DGII: construir, firmar, transmitir, RFCE, estado y QR | `regimes/do/dgii.adapter.ts`, `ecf-xml-builder.service.ts` | **IMP-V en estructura**; NV en aceptación |
| Firma XMLDSig y código de seguridad | `ecf-signer.service.ts`, `xml-dgii-references.ts` | **IMP-V** (`verify:ecf`: firma y verifica) |
| Validación de negocio previa | `ecf-validator.service.ts` | **IMP-V** |
| Validación XSD obligatoria antes de firmar | `dgii-schema-validator.service.ts`, `dgii-xsd.ts` | **IMP-V** |
| Transporte DGII (10 servicios) | `dgii-transport.service.ts`, `dgii-endpoints.ts` | IMP-SP |
| **Entrega al receptor electrónico (Directorio, envío y ARECF)** | `dgii-counterparty-delivery.*`, `dgii-directory.service.ts`, `dgii-counterparty-client.ts` | **IMP-SP** (nuevo; A-04, A-07) |
| **Ciclo del rechazo: reemisión, anulación y reutilización del número** | `services/fiscal-rejection.service.ts` | **IMP-V** (nuevo) |
| **ISC por Tabla I** | `markets/do/taxes/excise.ts` → `dgii.adapter.ts#exciseOf` | **IMP-V** en XML; **ERR** en el PDF (A-02) |
| Receptor público `/fe/*` (semilla, recepción y aprobación comercial; ARECF) | `dgii-receptor*.ts` | IMP-SP (con límite de tasa) |
| Eventos: ACECF propio y ANECF | `dgii-document-events.service.ts` | **IMP-V en estructura** |
| Contingencia y serie B | `fiscal-contingency.service.ts` | **IMP-V** |
| Portal de estatus de la DGII | `dgii-service-status.service.ts` | IMP-SP |
| Certificados: custodia cifrada, cadena hacia CA acreditada, RNC | `certificate-vault.service.ts`, `signer-identity.ts`, `signing-trust-store.check.ts` | **IMP-V** (A-06 para PSFE) |
| Representación impresa (PDF) | `invoice-renderer.service.ts`, `invoice-document.hbs` | **PARCIAL** (A-01, A-02) |
| POS: E32/E31, sin conexión con serie B, devoluciones con E34 | `pos/`, `apps/pos` | IMP-SP |
| e-CF recibido → factura de proveedor (con consulta de estado DGII) | `accounts-payable/received-bills*`, `markets/do/purchases/received-ecf.ts` | IMP-SP |
| Formatos y declaraciones | `markets/do/returns/*` | IMP-SP / borradores |

### 5.2 Resto del ERP (por tamaño de código y pruebas; lectura por muestreo)

| Área | Tamaño (LOC sin pruebas / suites) | Nivel estimado |
|---|---|---|
| Contabilidad: asientos, plan de cuentas, mayor, cierre, conciliación, multimoneda | journal-entries 7,6k/16; accounting 6,4k/10; chart-of-accounts 3,5k/10; reconciliation 4,4k/7; currencies 3,6k/5 | Alto (`verify:ledger` ✓) |
| Activos fijos y depreciación (incluida la acelerada de la Ley 30-26) | 9,4k/11 | Alto (`verify:fixed-assets` ✓) |
| Compras y cuentas por pagar | procurement 5,8k/6; accounts-payable 7,0k/11 | Alto (`verify:purchasing` ✓) |
| Inventario y kárdex | 5,2k/7 | Medio-alto (costo de la venta verificado) |
| Nómina DO, TSS e IR-3 | payroll 4,7k/11 | Medio-alto |
| Tesorería y cobros | 2,9k/4; 1,6k/3 | Medio |
| Clientes, proveedores y ventas | 3,0k; 1,1k; 1,8k | Medio |
| Autenticación, roles, auditoría y SaaS | auth 16k/41; saas 2,5k/8; audit 1,7k/5 | Alto en diseño |
| CRM, RR. HH., manufactura, proyectos, presupuestos, BI | entre 0,4k y 1,3k cada uno, 1-2 suites | **Bajo**: funcionalidad básica |
| IA | 9,3k/26 | Fuera de alcance |

---

## 6. Auditoría funcional de la facturación

| Capacidad | Estado | Evidencia |
|---|---|---|
| E31 de contado o a crédito, descuentos por línea y globales, tasas mixtas, USD | **IMP-V** | XSD 23/23; `verify:invoicing` |
| E32 con RFCE por debajo de RD$250.000 y e-CF completo desde ese monto | **IMP-V** en estructura | RFCE ×3 válidos; `verify:ecf` |
| E33 y E34 con referencia y código de modificación | **IMP-V** en XML | `verify:invoicing`: E33 y E34 emitidas |
| E41, E43, E44, E45, E46 y E47 | IMP-SP | XSD válido. Flujos de usuario por tipo por confirmar en certificación. |
| ISC (alcohol, tabaco, seguros, telecomunicaciones, primera placa, CDT) | **IMP-V** en XML; **ERR** en el PDF (A-02) | `excise.ts`; `ecf-excise-flow.spec.ts` |
| Propina legal, retenciones de ITBIS e ISR en el e-CF | **IMP-V** en estructura | XML válidos; aritmética OK |
| Formas de pago múltiples (suman el total ±0,05) | **IMP-V** | `verify:ecf`: «se rechaza un desglose de pago que no suma el total» |
| Bloqueo sin certificado o sin rango; un intento bloqueado no consume número | **IMP-V** | `verify:invoicing` |
| Reintentos idempotentes (adopta el Track ID existente) y portal de estatus | IMP-SP | Código; suites en verde |
| **Entrega al comprador electrónico** | **IMP-SP** | Nuevo; A-04 y A-07 |
| Entrega al comprador no electrónico (PDF con QR) | IMP-SP | PDF generado con Chromium (`verify:invoicing`) |
| **Rechazo → reemisión o anulación** | **IMP-V** | `verify:invoicing` |
| Anulación de un e-CF aceptado: solo por nota de crédito | **IMP-V** | «un e-CF no se anula: la ruta es la nota de crédito» |
| ANECF de secuencias no usadas | **IMP-V** en estructura | `verify:ecf` |
| Asiento contable automático y costo de la venta | **IMP-V** | `verify:invoicing` (mayor cuadra: 48.241,11 = 48.241,11) |
| e-CF recibido → factura de proveedor, con consulta previa a la DGII | IMP-SP | H-04 de la auditoría anterior |
| Representación impresa completa por tipo | **PARCIAL** | A-01, A-02 |

---

## 7. Auditoría de facturación electrónica (e-CF)

### 7.1 Conformidad estructural (reproducida en `e1bec785`)

Con `xmllint` 2.9.14 contra los XSD oficiales, **23/23 validan**: E31 ×9, E32 ×3, E33, E34, E41, E43, E44, E45, E46, E47 y RFCE ×3 (`evidencias/xsd-validacion-e1bec785.txt`).

Además, un script independiente comprobó en los 23 XML la aritmética interna:

- gravado × tasa = ITBIS;
- suma de ITBIS y de gravados;
- total = gravado + exento + ITBIS + ISC;
- formas de pago = total.

Resultado: **ninguna incoherencia** (`evidencias/aritmetica-xml-e1bec785.txt`). Las tres diferencias que marca el script responden a reglas del formato, no a errores:

- con ISC, la base del ITBIS incluye los códigos 006-039 (campo 101);
- el descuento global no reduce los `MontoItem`;
- el RFCE no lleva detalle.

La auditoría anterior señalaba un *fixture* con formas de pago descuadradas (`MontoPago` 2.058,32 frente a `MontoTotal` 1.710,00). **Ya cuadra.**

### 7.2 Ciclo de vida, requisito por requisito

| Requisito | Fuente | Estado | Evidencia |
|---|---|---|---|
| e-NCF de 13 posiciones, con vencimiento el 31-dic del año siguiente | Informe Técnico §7 | **IMP-V** | `verify:invoicing`: E310000000001, vence 2027-12-31 |
| Firma RSA-SHA256 *enveloped*, C14N; caracteres restringidos como referencias | «Firmado de e-CF»; Descripción Técnica Emisores | **IMP-V** | `verify:ecf`; `xml-dgii-references.ts` |
| Código de seguridad: 6 caracteres del `SignatureValue` | Informe Técnico §18.2.3 | **IMP-V** | `verify:ecf` |
| QR: ConsultaTimbre (7 parámetros) y ConsultaTimbreFC (4 parámetros) por debajo de RD$250.000 | Informe Técnico §18.2.3 | IMP-SP | `dgii.adapter.ts#timbreUrl` |
| Autenticación por semilla, con el token compartido entre réplicas | Descripción Técnica Servicios | IMP-SP | `dgii-auth.service.ts` |
| Paso 1: envío a la DGII | Informe Técnico §8 | IMP-SP | `dgii-transport.service.ts` |
| Paso 2: Track ID, consulta de estado, Track IDs por e-NCF | Ídem | IMP-SP | `dgii-endpoints.ts` |
| Estados Aceptado, Aceptado Condicional, Rechazado y En Proceso | Informe Técnico §8 | **IMP-V** | `dgii-estado.ts`: lo desconocido nunca se da por aceptado |
| `secuenciaUtilizada` para reutilizar el e-NCF | Descripción Técnica Servicios, cambio 4 | **IMP-V** | `verify:invoicing` |
| **Paso 3: envío al receptor electrónico** | Informe Técnico §8, figura I | **IMP-SP** | Ocurre tras la aceptación, no tras el Track ID (A-07) |
| **Paso 4: acuse de recibo (ARECF) del receptor** | Ídem | **IMP-SP** | Se verifica XSD, firma, firmante = RNC del comprador y que responda a este e-NCF |
| Pasos 5-6: aprobación comercial (recepción y envío a la DGII) | Ídem; NG 01-2020 | IMP-SP / IMP-V en estructura | Receptor `/fe/aprobacioncomercial`; ACECF firmado y válido |
| Figura II: receptor no electrónico → RI | Informe Técnico §8 | IMP-SP | Directorio vacío → `NOT_ELECTRONIC`; RI en PDF |
| Rechazado = no válido, emitir uno nuevo | Informe Técnico | **IMP-V** | `FiscalRejectionService` |
| Contingencia: serie B ≤ 15 días, reemplazo por e-CF ≤ 30 días | Decreto 587-24; Instructivo de Contingencia | **IMP-V** | `verify:invoicing`; `fiscal-contingency.integration.spec.ts` |
| Ambientes TesteCF, CerteCF y Producción | Descripción Técnica Servicios | **IMP-V** en configuración | `dgii-endpoints.ts`. **CerteCF sin Directorio (A-04).** |
| RI conforme a los modelos ilustrativos | Modelos Ilustrativos RI | **PARCIAL** | A-01, A-02 |
| Conservación e integridad | Ley 32-23; Código Tributario | IMP-V (auditoría anterior) | Triggers `virtex_guard_fiscal_record_delete`, también en `fiscal_counterparty_deliveries` (migración 1790120000000) |
| **Aceptación real por la DGII** | — | **NV** | Ninguna transmisión |

### 7.3 Detalle de los hallazgos de esta auditoría

**A-01 (MEDIO): la RI de las notas no cita el comprobante modificado.**

- **Evidencia:** `invoices/templates/invoice-document.hbs` no tiene ningún campo de referencia, y `invoice-renderer.service.ts` no pasa `originalInvoice` ni el e-NCF modificado. En `grep -i "modif|original|reference"` sobre ambos no hay coincidencias. El ticket del POS sí lo imprime (`pos.return.modifies`).
- **Fuente:** Modelos Ilustrativos de RI, 1.5 y 1.6; el XML sí lleva `InformacionReferencia`.
- **Consecuencia:** el comprador no electrónico recibe una nota de crédito o débito que no dice qué factura modifica.
- **Solución:** añadir «e-NCF modificado», su fecha y el motivo a la plantilla cuando `type ≠ INVOICE` o `context.replaces` esté presente.

**A-02 (MEDIO): la RI omite el ISC.**

- **Evidencia:** `invoice.excise` existe (`invoice.entity.ts:360-366`, y está incluido en el total), pero `totals` en `invoice-renderer.service.ts:301-315` no lo expone y la plantilla no tiene esa fila.
- **Fuente:** Modelos Ilustrativos de RI, 1.4 («e-FCF para Impuesto Selectivo al Consumo»).
- **Consecuencia:** en una factura de bebidas, tabaco, seguros o telecomunicaciones, el desglose impreso no suma el total impreso.
- **Solución:** fila «Impuesto selectivo / otros impuestos» y, conforme al modelo 1.4, el detalle por código.

**A-04 (MEDIO): sin Directorio en CerteCF.**

- **Evidencia:** `dgii-endpoints.ts` deja `directory: null` en CerteCF, salvo que se fije una URL; `DirectoryUnavailableError` → `SKIPPED` (`dgii-counterparty-delivery.service.ts`, función `attempt`).
- **Consecuencia:** ningún automatismo reintenta esas entregas. Es razonable, porque CerteCF no publica el servicio (según el comentario del código, **NV** aquí). Pero la entrega emisor→receptor solo se podrá probar en TesteCF o en producción.
- **Solución:** confirmar con la DGII si la certificación prueba ese paso y, si es así, con qué URL. Si no, documentarlo en la guía de certificación.

**A-07 (BAJO): entrega tras la aceptación.**

- **Evidencia:** `enqueue` solo toma envíos `ACCEPTED` o `ACCEPTED_WITH_OBSERVATIONS`.
- **Valoración:** el paso 3 del Informe Técnico viene «luego» del Track ID. La nota 10 dice que «solo se recibirán aprobaciones comerciales de e-CF previamente aceptadas», lo que justifica esperar. El riesgo es un retraso cuando la DGII tarda.
- **Solución:** opcional; documentar la decisión.

---

## 8. Evaluación como emisor electrónico (capacidad técnica, no autorización)

| Bloque | ¿Listo en código? | Comentario |
|---|---|---|
| Emitir los 10 tipos y el RFCE | Sí | 23/23 XSD |
| Firmar, código de seguridad y QR | Sí | |
| Enviar, Track ID, estado, reintentos y portal de estatus | Sí | Aceptación NV |
| Entregar al receptor y recibir su ARECF | Sí | A-04, A-07 |
| Actuar como receptor: semilla, recepción, ARECF y aprobación comercial | Sí | Prueba propia de la DGII en certificación |
| Rechazo y reemisión | Sí | |
| Contingencia | Sí | |
| Anulación de rangos (ANECF) | Sí | |
| RI conforme | **Parcial** | A-01, A-02 |
| **Superar TesteCF y CerteCF** | **NV** | Es el único bloque que no se puede adelantar sin la DGII |

**Dictamen:** **técnicamente apto para iniciar el proceso de certificación como emisor electrónico.** Conviene corregir antes A-01 y A-02, porque las pruebas de representación impresa forman parte del proceso.

**Para facturar en producción falta, como requisito técnico:** superar las pruebas de la DGII.

**Requisitos administrativos (fuera de alcance, solo se mencionan):**

- alta como emisor (formulario FI-GDF-016);
- certificado digital de un prestador acreditado;
- usuario administrador de e-CF;
- declaración jurada.

---

## 9. Evaluación como Proveedor de Servicios de Facturación Electrónica (PSFE)

**Capacidad técnica parcial; autorización inexistente.** Que el sistema sirva para que una empresa emita sus propios e-CF no lo convierte en PSFE. El PSFE emite a nombre de terceros y responde ante la DGII según la NG 10-21 y el Decreto 587-24.

| Requisito de un PSFE | Estado |
|---|---|
| Multiempresa con aislamiento (RLS) | **IMP-V** (`verify:rls`, `verify:tenant-scope`) |
| Receptor por RNC del cliente (`/einvoicing/do/receptor/:rnc/fe`) | IMP-SP |
| Custodia de certificados de terceros en KMS/HSM, con rotación y separación de funciones | **NO** (A-06) |
| SLA, alta disponibilidad, DR probado, PITR | **NO**. Hay respaldo y restauración probados (`tools/db/backup.sh`, `restore-test.sh`), pero no IaC ni PITR. |
| Monitoreo y alertas conectados | **PARCIAL**: reglas en `deploy/monitoring/fiscal-alerts.yml` y métricas Prometheus, sin despliegue demostrado |
| Soporte 24/7, gestión de incidentes y auditoría externa (ISO 27001 o similar) | **NO** / NV |
| Delegación de roles de facturación por cliente (Instructivo de Delegaciones) | **NO** |
| Autorización DGII como PSFE | **NO** (administrativo, fuera de alcance) |

**Dictamen:** no apto como PSFE. Afirmar que lo es expondría a la empresa a sanciones y a responsabilidad contractual.

---

## 10. Auditoría fiscal dominicana

### 10.1 Impuestos

| Impuesto o regla | Estado | Evidencia |
|---|---|---|
| ITBIS 18 % y 16 %, tasa cero frente a exento (indicador 3 frente a 4) | **IMP-V** | `verify:ecf` |
| Propina legal 10 % | **IMP-V** | `verify:invoicing` (258,88) |
| ISC por Tabla I: fórmulas 104-109, base del ITBIS solo con los códigos 006-039 | **IMP-V** en XML | `excise.ts`; XML válido. **El tenant debe cargar las tasas específicas vigentes**, que se ajustan cada trimestre: el producto no las trae. |
| Retenciones de ITBIS (NG 02-05, 07-09; dispensa por e-CF de la NG 02-2026) | IMP-SP | `withholding.spec.ts` |
| Retenciones de ISR (Ley 30-26, Estado 5 %/15 %, pagos al exterior) | IMP-SP [PC] | Suites en verde |
| Anticipos (art. 314, antes y después de la Ley 30-26) | IMP-SP | `income-tax-advances.spec.ts` |
| Activos (en el IR-2) | IMP-SP (borrador) | |
| Regla de 30 días del ITBIS en las notas de crédito | IMP-SP | Consultas DGII archivadas |
| RST | **NO** | |

### 10.2 Contabilidad

Asientos automáticos de venta y costo; el mayor cuadra; la anulación revierte cuenta por cobrar, costo e inventario; cierre y reorganización; diferencia cambiaria no realizada (`verify:ledger`); activos fijos con depreciación (`verify:fixed-assets`); compras con kárdex (`verify:purchasing`). **Un rechazo ya no contamina los libros**: la factura anulada por rechazo revierte sus asientos y sale del 607.

**Calidad contable: buena**, verificada en el ciclo de facturación. Los estados financieros, el flujo de efectivo y la conciliación bancaria no se ejecutaron aquí (IMP-SP).

### 10.3 Formularios

| Formulario | ¿Genera datos? | ¿Calcula? | ¿Exporta en el layout? | ¿Valida? | ¿Probado con la herramienta DGII? |
|---|---|---|---|---|---|
| 606 | Sí | Sí | Sí (TXT) | Sí | NV |
| 607 (+ resumen de consumo) | Sí | Sí | Sí (23 columnas, `FORMAT_607_BOXES`) | Sí (umbral de RD$250.000, tipo de ingreso de un dígito) | NV |
| 608 | Sí | Sí | Sí (catálogo de 10 motivos) | Sí | NV |
| 609 | Sí | Sí | Sí | Sí | NV |
| 623 | Sí | Sí | Sí | Sí | NV |
| IT-1 y Anexo A | Borrador por casilla | Sí | No (se digita en la OFV) | Parcial: faltan constructoras, comisionistas, importaciones y tarjetas | — |
| IR-17 (versión 2026) | Borrador, casillas 1-25 | Sí | No | Parcial: faltan las casillas 26 y 28 | — |
| IR-3 / TSS (Autodeterminación, Novedades) | Sí | Sí | Archivos TSS en formato oficial | Sí | NV |
| IR-2 | Borrador, sin ajustes fiscales | Parcial | No | — | — |
| IR-1, IR-18 | **NO** | — | — | — | — |

**Nota normativa [PC]:** según la DGII, el contribuyente que factura 100 % en e-CF **no está obligado a remitir el 607 ni el 608**, pero sí el 606. Generarlos no es un error. Conviene que el producto informe al usuario de cuándo no necesita enviarlos.

---

## 11. Matriz de evidencias (requisitos de facturación)

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| E-01 | e-CF | Estructura XSD de los 10 tipos + RFCE | IMP-V | `evidencias/xsd-validacion-e1bec785.txt` (23/23) | XSD DGII v1.0 | — | Bajo |
| E-02 | e-CF | Coherencia aritmética | IMP-V | `evidencias/aritmetica-xml-e1bec785.txt` | Informe Técnico §12-13 | — | Bajo |
| E-03 | e-CF | Firma y código de seguridad | IMP-V | `verify:ecf` (firma, verificación, XSD firmado) | «Firmado de e-CF» | — | Bajo |
| E-04 | e-CF | Envío, Track ID y estado | IMP-SP | `dgii-transport.service.ts`, `dgii-endpoints.ts` | Descripción Técnica Servicios | Aceptación NV | **Alto hasta TesteCF** |
| E-05 | e-CF | Entrega al receptor + ARECF | IMP-SP | `dgii-counterparty-delivery.service.ts`; suite de integración ✓ | Informe Técnico §8, figura I | A-04, A-07 | Medio |
| E-06 | e-CF | Rechazo → nuevo e-CF; `secuenciaUtilizada` | IMP-V | `fiscal-rejection.service.ts`; `verify:invoicing` | Informe Técnico; Descripción Técnica Servicios | — | Bajo |
| E-07 | e-CF | ISC Tabla I | IMP-V (XML) | `markets/do/taxes/excise.ts`; `ecf-excise-flow.spec.ts` | Formato e-CF v1.0, Tabla I | A-02 | Medio |
| E-08 | RI | QR y código de seguridad en el PDF | IMP-SP | `invoice-document.hbs:154-165` | Informe Técnico §18.2.3 | — | Bajo |
| E-09 | RI | Referencia del modificado en E33/E34 | **ERR** | Ausente en la plantilla y el renderer | Modelos RI 1.5/1.6 | A-01 | Medio |
| E-10 | RI | ISC en la RI | **ERR** | `invoice-renderer.service.ts:301-315` | Modelos RI 1.4 | A-02 | Medio |
| E-11 | Contingencia | Serie B solo con contingencia declarada | IMP-V | `verify:invoicing` | Decreto 587-24 arts. 40-43 | — | Bajo |
| E-12 | Numeración | Sin duplicados, sin hueco al reutilizar | IMP-V | `verify:invoicing` | Informe Técnico §7 | — | Bajo |
| E-13 | Certificados | Cadena hacia CA acreditada y titular = RNC | IMP-V | `verify:trust-store`; `signer-identity.ts` | Ley 126-02 | Clave única (A-06) | Medio (PSFE) |
| E-14 | Multiempresa | Aislamiento | IMP-V | `verify:rls`, `verify:tenant-scope` | Buena práctica (no es una obligación legal) | — | Bajo |
| E-15 | Contabilidad | Asiento automático que cuadra | IMP-V | `verify:invoicing`, `verify:ledger` | — | — | Bajo |
| E-16 | Formatos | 606/607/608/609/623 | IMP-SP | `markets/do/returns/*` | NG 07-18, 10-18, 05-19 | Carga en la DGII NV | Medio |
| E-17 | Esquema | Migraciones = entidades | IMP-V | `check:schema-drift` rc=0; 255 migraciones | — | — | Bajo |
| E-18 | CI | Fusión solo con CI verde | PARCIAL | PR #200 verde; sin ruleset visible | Buena práctica | A-05 | Medio |
| E-19 | Escala | Volumen de envíos | NV | Reconciliador serial (`fiscal-submission.reconciler.ts`) | — | A-03 | Medio |

---

## 12. Auditoría técnica

### 12.1 Arquitectura y código

- **Monolito modular NestJS + Angular (Nx)**, con un paquete por mercado (`markets/<país>`) y contratos (`markets/contracts`) que el núcleo consume sin conocer el país. `verify:country-neutrality` y `verify:boundaries` vigilan esa frontera.
- **Patrones correctos para lo fiscal:** *outbox* transaccional, *lease* por fila con actualización condicional, `runOnce` por franja en el planificador y trabajos `@ExclusiveJob`.
- **Calidad del código alta:**
  - tipado estricto;
  - comentarios que citan la norma y el hallazgo que motivó cada decisión;
  - errores localizados;
  - nada de aceptar por defecto un estado desconocido (`dgiiVerdict`).
- **Deuda:**
  - el XML se lee con expresiones regulares (`tagOf`). Es aceptable porque el documento fue validado antes, pero frágil ante prefijos y espacios de nombres;
  - ficheros grandes: `ecf-xml-builder.service.ts`, 979 líneas;
  - comentarios muy extensos.

### 12.2 Base de datos

255 migraciones aplicadas desde cero. No hay deriva entre migraciones y entidades. RLS en las tablas de inquilino. Triggers de conservación fiscal que impiden el borrado. Índices únicos que hacen idempotente el barrido de entregas. **Calidad alta.**

### 12.3 Rendimiento y escalabilidad (A-03)

El envío se intenta en el momento de emitir; el reconciliador recoge lo demás.

| Elemento | Situación | Efecto |
|---|---|---|
| Reconciliador de envíos | Cada 5 minutos, en una sola réplica, recorre **todos los inquilinos en serie** y procesa hasta **50 envíos por inquilino** | Tras una caída de la DGII, un inquilino con 5.000 tickets pendientes tarda unas 8 horas en ponerse al día; con cientos de inquilinos, un pase puede superar su franja |
| Entregas | Cada 2 minutos, con el mismo esquema | — |
| Firma (node-forge), XSD y PDF | En el proceso principal; el PDF limitado a 4 renders concurrentes | Bloquean el bucle de eventos |

**Rendimiento: NV** (sin prueba de carga). **Escalabilidad:** suficiente para PYMES; para grandes contribuyentes de alto volumen hace falta una cola distribuida (BullMQ ya está en el proyecto) y paralelismo por inquilino.

### 12.4 DevOps

| Elemento | Estado |
|---|---|
| CI completo (lint, pruebas, `verify:*`, imágenes, CodeQL, auditoría de dependencias) | Existe |
| Imágenes Docker firmadas a GHCR | Existe |
| Respaldo y restauración probados | Existe |
| IaC, entornos de staging o producción descritos como código | **NO** |
| PITR, monitoreo conectado, *runbooks* de incidentes fiscales | **NO** |
| Ruleset de `main` | **No visible por la API** (A-05) |
| Pruebas con red | Una suite toca la red real (A-08) |

---

## 13. Seguridad (sin pentest)

| Control | Estado |
|---|---|
| Aislamiento por empresa (RLS + guarda de ámbito) | **IMP-V** |
| Certificados cifrados en reposo (AES-256-GCM, scrypt con sal por registro); contraseña del PKCS#12 cifrada | IMP-V; **clave única sin KMS (A-06)** |
| Verificación del firmante de terceros (cadena INDOTEL y RNC) | IMP-V |
| Receptor público: límite de tasa por ruta (30-120/min) y límite global; tokens de semilla | IMP-SP |
| Dependencias de producción | **0 altas o críticas**, 49 moderadas (`npm audit --omit=dev`) |
| Autenticación: 2FA, *step-up*, revocación de sesiones, CSRF | IMP-SP (auditorías previas; `verify:*` en CI) |
| Pentest, DAST, revisión externa | **NO** |

**Calificación por diseño y pruebas, no por ataque real.** No se declara «seguro».

---

## 14. Preparación comercial por categoría

| Categoría | ¿Comercializable hoy? | Afirmación legítima | Afirmación que no debe usarse todavía |
|---|---|---|---|
| Software de facturación (NCF serie B) | **Técnicamente sí, con limitaciones.** Ya no sirve a Grandes Locales y Medianos. | «Emite NCF con 606/607/608» | — |
| Sistema administrativo / contable | **Con limitaciones** (piloto) | «Contabilidad integrada con la facturación dominicana» | «ERP completo» |
| ERP | No | — | «ERP»: CRM, RR. HH., manufactura y proyectos son básicos |
| **Software de facturación electrónica** | **No hasta superar TesteCF/CerteCF** | «Preparado para la facturación electrónica de la DGII (en proceso de certificación)» | «Certificado por la DGII», «Cumple 100 % con la DGII» |
| Plataforma SaaS empresarial | Piloto | «Multiempresa con aislamiento por empresa» | «Alta disponibilidad», «SLA» |
| PSFE | **No** | — | «Proveedor de servicios de facturación electrónica» en cualquier forma |

---

## 15. Análisis de riesgos

| ID | Gravedad | Descripción | Probabilidad | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|
| R-01 | **CRÍTICO** (para operar) | La DGII nunca ha aceptado un documento de Virtex: puede rechazar por validaciones de negocio que el XSD no expresa | Alta (es habitual en las primeras pruebas) | Bloquea toda la facturación e-CF | 1 | Ciclo TesteCF: enviar el set de pruebas, registrar los rechazos y corregirlos |
| R-02 | ALTO (comercial) | Venderlo como «certificado» o «PSFE» | Media | Sanciones (Ley 32-23 art. 27) y reclamaciones de clientes | 1 | Disciplina de mensajes (§14) |
| R-03 | MEDIO | A-01, A-02: RI incompleta | Alta, en cada nota y cada venta con ISC | Comprobante impreso no conforme y reclamaciones | 2 | Plantilla |
| R-04 | MEDIO | A-03: backlog lento tras una caída | Media | e-CF fuera de plazo, clientes de alto volumen | 3 | Cola distribuida y prueba de carga |
| R-05 | MEDIO | A-05: fusión sin CI obligatorio | Media (ya ocurrió con el PR #199) | Regresiones en lo fiscal | 2 | Aplicar el ruleset |
| R-06 | MEDIO | A-06: compromiso de la clave única de certificados | Baja | Firma en nombre de todos los clientes | 3 (1 si se aspira a PSFE) | KMS/HSM y rotación |
| R-07 | MEDIO | Tasas específicas de ISC a cargo del tenant | Media | Rechazo DGII o ISC mal cobrado | 3 | Catálogo trimestral precargado |
| R-08 | BAJO | A-04, A-07, A-08 | — | — | 4 | §7.3 |

---

## 17. Matriz de puntuaciones

| # | Área | Puntuación | Justificación breve |
|---|---|---|---|
| 1 | Completitud funcional | **8** | Facturación completa en código; ERP desigual |
| 2 | Robustez | **7** | Ciclo de vida cerrado con verificaciones reales; sin operación real |
| 3 | Madurez del producto | **5** | Cero transmisiones reales y cero clientes |
| 4 | Arquitectura | **7** | Modular por mercado, *outbox*; monolito con trabajos seriales |
| 5 | Calidad del código | **7** | Tipado, pruebas abundantes, decisiones documentadas; XML por regex |
| 6 | Seguridad | **6** | Diseño sólido y verificado; sin pentest; clave única |
| 7 | Escalabilidad | **5** | Suficiente para PYMES; sin cola distribuida en lo fiscal |
| 8 | Rendimiento | **NV** | Sin pruebas de carga |
| 9 | Mantenibilidad | **7** | `verify:*` como red de seguridad; mucha documentación |
| 10 | Base de datos | **8** | 255 migraciones limpias, RLS, conservación fiscal |
| 11 | APIs e integraciones | **6** | Los 10 servicios DGII y el receptor; sin transmisión real |
| 12 | DevOps | **5** | CI fuerte; sin IaC ni PITR; ruleset no visible |
| 13 | Calidad contable | **7** | Ciclo de facturación verificado; reportes financieros no ejecutados aquí |
| 14 | Cumplimiento tributario DO | **7** | ITBIS, ISC, retenciones y anticipos; falta RST |
| 15 | Formularios fiscales | **7** | 606-609, 623, TSS; borradores; faltan IR-1 e IR-18 |
| 16 | Facturación electrónica | **8** | Todo lo verificable sin la DGII; RI parcial |
| 17 | Preparación como emisor | **7** | Listo para certificar; aceptación NV |
| 18 | Preparación como PSFE | **3** | Faltan la operación y la custodia de nivel PSFE |
| 19 | Adaptación al mercado DO | **7** | RNC, cédula, DOP, español, Aviso 17-26 cubierto con e-CF |
| 20 | Preparación comercial | **5** | Sin IaC ni operación; mensajes por disciplinar |

**Media simple de 19 áreas calificadas:** 122 / 19 = **6,4 / 10**.

**Índice específico de preparación técnica de la facturación** (áreas 1, 2, 14, 15, 16 y 17): (8 + 7 + 7 + 7 + 8 + 7) / 6 = **7,3 / 10**. A diferencia del resto, estas seis áreas se apoyan en evidencia ejecutada, no solo leída.

**Lectura en lenguaje llano:**

- Del trabajo técnico que exige la facturación e-CF, **una estimación preliminar del 85 al 90 % está hecha y verificada en código**.
- El 10-15 % restante es:
  - lo que solo aparece al transmitir a la DGII;
  - los dos defectos de la RI;
  - la operación de producción.
- Es una estimación de juicio, no una medición.

---

## 18. Qué impide hoy la comercialización (solo lo técnico)

1. **Ninguna transmisión real** a TesteCF ni a CerteCF (R-01).
2. **RI incompleta** en notas y en ISC (A-01, A-02).
3. **Operación de producción inexistente:** IaC, PITR, monitoreo y alertas desplegados, *runbook* de contingencia DGII y prueba de carga.
4. **Disciplina de fusión** sin un ruleset visible (A-05).

---

## 19. Roadmap

Las estimaciones son preliminares: suponen un desarrollador con experiencia en este código y no incluyen los tiempos de respuesta de la DGII.

### Fase 1: correcciones críticas (2-4 semanas)

| # | Prioridad | Tarea | Problema que resuelve | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
|---|---|---|---|---|---|---|---|
| 1.1 | P0 | Ciclo TesteCF: transmitir los 10 tipos + RFCE + ACECF + ANECF; registrar y corregir los rechazos | R-01 | Alta en TesteCF y certificado de prueba (administrativo) | Media-alta; 1-3 semanas según los rechazos | 100 % «Aceptado» en TesteCF, sin observaciones no justificadas | Track IDs y respuestas archivadas en `docs/auditorias/.../evidencias` |
| 1.2 | P0 | A-01: e-NCF modificado, fecha y motivo en la RI de E33/E34 | RI no conforme | — | Baja; 1-2 días | PDF de E33/E34 con la referencia; prueba en `verify:invoicing` | PDF de ejemplo y prueba |
| 1.3 | P0 | A-02: ISC en los totales y por código en la RI | Desglose que no suma | — | Baja; 1-2 días | Suma impresa = total | Ídem |
| 1.4 | P1 | Aplicar el ruleset de `main` con «CI required» | R-05 | Permisos de administración | Baja; horas | Una fusión con CI rojo es rechazada | Captura del ruleset por API |

### Fase 2: cumplimiento fiscal (4-8 semanas, en paralelo)

| # | Prioridad | Tarea | Problema que resuelve | Criterio de aceptación |
|---|---|---|---|---|
| 2.1 | P1 | Pruebas CerteCF del set oficial de la DGII, incluida la RI | Certificación | Superado |
| 2.2 | P1 | Cargar 606/607/608/609/623 generados en las herramientas oficiales de la DGII | Aceptación de formatos | Archivos aceptados; evidencia archivada |
| 2.3 | P2 | Catálogo trimestral de tasas específicas de ISC precargado | R-07 | Tasas vigentes al día por fecha |
| 2.4 | P2 | Aviso «emisor 100 % e-CF: el 607/608 no se remiten» [PC] | Claridad | Texto confirmado por un contador |
| 2.5 | P3 | IR-1, IR-18; casillas pendientes del IT-1 y el IR-17; RST | Cobertura | Borradores casilla por casilla |

### Fase 3: robustecimiento tecnológico (6-10 semanas)

| # | Prioridad | Tarea | Criterio de aceptación |
|---|---|---|---|
| 3.1 | P1 | Envíos y entregas en cola distribuida (BullMQ), con paralelismo por inquilino; firma y XSD en *worker threads* | Prueba de carga: 50.000 e-CF/h sostenidos y backlog de 10.000 drenado en menos de 30 minutos (umbrales por acordar) |
| 3.2 | P1 | IaC (Terraform o similar), PITR, monitoreo y alertas desplegados con `fiscal-alerts.yml` | Simulacro de DR documentado con RPO y RTO medidos |
| 3.3 | P2 | Pentest externo y DAST | Informe sin hallazgos críticos ni altos abiertos |
| 3.4 | P2 | KMS para la clave de certificados y rotación (obligatorio si se aspira a PSFE) | Rotación sin interrupción probada |
| 3.5 | P3 | A-08: sin red en las pruebas unitarias | Las suites pasan con la red cortada |

### Fase 4: maduración del producto

Reforzar CRM, RR. HH. y manufactura si se quiere vender como ERP. Ejecutar reportes financieros (balance, resultados y flujo) contra datos de piloto. Pulir la UX del ciclo de rechazo y de entregas.

### Fase 5: preparación comercial

Onboarding guiado (rangos, certificado, Directorio), documentación de usuario por tipo de e-CF, mesa de soporte, planes y licencias (el módulo `saas` existe), y contratos y SLA (administrativo).

---

## 20. Calificación global y dictamen final

**Calificación global: 6,4 / 10.** **Índice de preparación técnica de la facturación: 7,3 / 10.**

**Clasificación comercial:** **MVP EN DESARROLLO (avanzado)**, en el umbral de **COMERCIALIZABLE CON LIMITACIONES**.

**Justificación:**

- **No es «prototipo»:**
  - el ciclo completo de facturación electrónica funciona en código y está verificado con base de datos real;
  - 1.752 pruebas fiscales en verde;
  - 23/23 XSD.
- **No alcanza «comercializable con limitaciones»** por una sola razón técnica de peso: **ningún documento ha sido aceptado nunca por la DGII**, y desde el 1-nov-2026 el mercado relevante (Grandes Locales y Medianos) solo puede facturar en e-CF.
- **El paso a «comercializable con limitaciones»** se da al superar TesteCF y corregir A-01 y A-02. Es trabajo de semanas, no de meses.

**Dictamen:**

- Como emisor electrónico, el software **está técnicamente preparado para iniciar la certificación ante la DGII**.
- **No está preparado para facturar a clientes reales** hasta superarla.
- **No puede ofrecerse como PSFE.**
- La capacidad técnica aquí descrita **no equivale a autorización legal** para ninguna de las figuras reguladas.

---

### Anexo A: inventario de lo revisado

| Material | Revisado | Cómo |
|---|---|---|
| `einvoicing/regimes/do/*` (adaptador, entrega, directorio, endpoints, estados) | Sí | Lectura completa de los ficheros citados |
| `einvoicing/services/*` (rechazo, reconciliador, bóveda) | Sí | Lectura dirigida |
| `markets/do/taxes/excise.ts`, `returns/index.ts`, `returns.ts`, `sales-607.ts` | Sí | Lectura |
| `invoices/services/invoice-renderer.service.ts`, `invoice-document.hbs` | Sí | Lectura |
| `docs/fiscal/do-republica-dominicana/01-tecnica`, `02-instructivos`, `03-certificacion-emisores` | Sí | Texto extraído con `pdftotext`; consulta dirigida |
| `docs/auditorias/2026-12-1*` | Sí | Como hipótesis |
| Frontend web y desktop, IA, extensiones | **No** | Fuera del foco de la facturación |
| Resto de módulos del ERP | Por muestreo | Tamaño, pruebas y `verify:*` |

### Anexo B: cómo reproducir

```bash
# PostgreSQL 16 y Redis 7 locales; variables de .github/workflows/ci.yml
npm ci --ignore-scripts
npm run migration:run                       # 255 migraciones
for v in verify:ecf verify:invoicing verify:markets verify:trust-store verify:fiscal-identity \
         verify:ledger verify:purchasing verify:fixed-assets check:schema-drift verify:rls \
         verify:env-gating verify:tenant-scope; do npm run -s $v; done
ECF_XSD_DUMP_DIR=/ruta npx jest -c apps/backend/api/jest.config.cts \
  apps/backend/api/src/app/einvoicing/regimes/do/ecf-xsd-conformance.spec.ts
# xmllint --noout --schema "<XSD con las 3 correcciones de dgii-xsd.ts>" /ruta/*.xml
```
