# Auditoría independiente: ¿qué tan listo está Virtex para facturar en la República Dominicana?

| Campo | Valor |
|---|---|
| Objeto auditado | `JSL-Technology/virtex`, rama `main`, commit **`006a5cdd`** (fusión del PR #203, 13-dic-2026) |
| Fecha de la auditoría | 13 de diciembre de 2026 |
| Fecha de corte normativa | 9 de diciembre de 2026. Lo posterior se anota aparte. |
| Enfoque pedido | Preparación **técnica y funcional para facturar** con lo que existe hoy, **aunque no se haya probado contra la DGII**. **Se excluyen los trámites administrativos** (postulación, certificación, declaración jurada, autorización como PSFE, contratos). |
| Relación con auditorías previas | En `docs/auditorias/` hay cinco informes de facturación RD del 10 al 13-dic-2026, escritos por el mismo flujo de trabajo que luego corrigió los hallazgos. Aquí sus afirmaciones son **hipótesis**: se comprueban ejecutando el código, con herramientas ajenas al producto donde es posible. |
| Naturaleza | Dictamen técnico. **No es una opinión jurídica ni un dictamen fiscal.** Lo normativo debe confirmarlo un contador público autorizado o un abogado tributarista dominicano. |

> **Adenda de remediación (13-dic-2026, rama `claude/peaceful-heisenberg-ssuhsd`).** El dictamen
> que sigue describe `006a5cdd` y no se reescribe. Después de emitirlo se corrigieron los hallazgos
> I-01 a I-05; el detalle y las pruebas están en [REMEDIACION.md](REMEDIACION.md). Las
> puntuaciones no se recalculan aquí: hacerlo corresponde a una nueva auditoría sobre el commit
> fusionado.

**Estados usados:**

| Código | Significado |
|---|---|
| **IMP-V** | Implementado y verificado en esta auditoría con ejecución propia |
| **IMP-SP** | Implementado; código leído y pruebas del proyecto en verde, sin contraste externo |
| **PARCIAL** | Implementado con carencias |
| **ERR** | Implementado con defecto comprobado |
| **DOC** | Documentado, sin implementación |
| **NO** | Inexistente |
| **NV** | No verificable con los materiales disponibles |
| **[PC]** | Pendiente de confirmación normativa |

---

## 1. Resumen ejecutivo

### 1.1 Respuesta corta

**El motor de facturación electrónica está construido y es técnicamente sólido.** Todo lo que se puede comprobar sin transmitir a la DGII funciona:

- Los 10 tipos de e-CF y el RFCE se generan con la estructura oficial. **24/24 XML validan** contra los XSD oficiales con `xmllint`.
- La firma XMLDSig es correcta: **24/24 firmas verificadas con una librería independiente** (Python `signxml`), no con el verificador del propio producto.
- El ciclo completo existe en código y pasa las pruebas con base de datos real: autenticación por semilla, envío, Track ID, consulta de estado, rechazo (reemisión o anulación), contingencia con serie B, RFCE, entrega al receptor electrónico, acuse y aprobación comercial, anulación de rangos y recepción de e-CF de terceros.
- **267 migraciones** se aplican desde cero; `verify:ecf` (38/38), `verify:invoicing` (132/132), `verify:purchasing` (42/42), `verify:ledger` (28/28) y otras 10 verificaciones pasan con PostgreSQL y Redis reales.

**Pero esta auditoría encontró tres problemas que las anteriores no vieron:**

| ID | Gravedad | Hallazgo |
|---|---|---|
| **I-01** | **ALTO** | **La factura y el XML calculan el ITBIS de forma distinta.** El motor de la factura redondea el ITBIS **por línea**; el constructor del XML lo recalcula **por tramo de tasa**. En una simulación de 6.000 ventas, **entre el 26 % y el 71 % de los documentos declaran a la DGII un total distinto en centavos del que se contabiliza**, se cobra al cliente y se imprime. Cuando la diferencia pasa de RD$0,05 el producto **se niega a emitir** la venta. |
| **I-02** | **ALTO (proceso)** | **El CI de `main` está en rojo en el commit actual.** El PR #203 se fusionó sin el check «CI required» en verde (lo dice el propio auditor de fusiones del repositorio). Fallan tres pasos: tokens de diseño sin definir, una tabla sin clasificar en el aislamiento por inquilino y seis violaciones nuevas de frontera entre módulos. **El repositorio no tiene ningún ruleset activo.** |
| **I-03** | **MEDIO** | La tabla `storage_pending_deletions` no tiene política de aislamiento ni está clasificada como global. Por su diseño no guarda datos de inquilino (riesgo real bajo), pero rompe la regla que garantiza que **toda** tabla nueva queda revisada. |

**Conclusión:** el software está **listo para entrar en las pruebas de la DGII (TesteCF)** una vez corregido I-01. **No está listo para facturar a clientes reales**: falta la primera transmisión real, I-01 y un `main` en verde que se pueda desplegar.

### 1.2 Respuestas directas a las 15 preguntas

| # | Pregunta | Respuesta | Evidencia |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está? | **Muy desarrollado.** Monolito NestJS + Angular. Unos 243.000 LOC de backend en ~75 áreas, 458 ficheros de pruebas, 267 migraciones. La facturación DO es la parte más trabajada (~20.000 LOC solo en `einvoicing/`). | §5 |
| 2 | ¿Qué tan completo está? | **Facturación: completa en código** (10 tipos, RFCE, eventos, receptor, contingencia, rechazo, ISC, POS). **Formularios:** 606, 607, 608, 609, 623 en archivo; IT-1, IR-17, IR-3, IR-2, anticipos y TSS como borradores. **Faltan** IR-1, IR-18 y RST. | §5, §10 |
| 3 | ¿Qué tan robusto y maduro es? | **Robusto en diseño:** bloqueo pesimista de la numeración, *outbox* con reclamación por documento, reconciliador paralelo y acotado, idempotencia por Track ID. **Madurez operativa baja:** cero transmisiones reales, cero clientes, `main` en rojo (I-02). | §7, §12 |
| 4 | ¿Qué tan seguro es? | **Buen diseño** (RLS, CSRF, rotación de sesión, bóveda de certificados con llavero versionado). `npm audit` de producción: **0 críticas, 0 altas, 49 moderadas**. Sin pentest ni DAST: **no se declara «seguro».** I-03 rompe la cobertura del RLS. | §13 |
| 5 | ¿Puede escalar como SaaS? | **Para PYMES, por diseño sí.** Sin prueba de carga: el rendimiento es **NV**. | §11.4 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Sí en lo esencial:** RNC y cédula con dígito verificador, ITBIS 18/16/0/exento por fecha, ISC por Tabla I, propina legal, retenciones (NG 02-05, 07-09, 02-2026), anticipos según Ley 30-26. Falta RST. | §10 |
| 7 | ¿Cumple las exigencias técnicas actuales de la DGII? | **En estructura y firma, sí (verificado).** En cuadratura de montos, **no del todo** (I-01). La aceptación real es **NV**. | §7 |
| 8 | ¿Genera los formularios fiscales? | **Archivos 606, 607, 608, 609 y 623** con la estructura de las herramientas DGII. Ninguno se ha cargado en la herramienta de pre-validación ni en la OFV (**NV**). | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **Técnicamente casi**, con I-01 por corregir antes de la primera transmisión. | §7 |
| 10 | ¿Puede operar como emisor electrónico? | **Puede entrar a TesteCF tras corregir I-01.** No debe facturar en producción sin superar TesteCF y CerteCF. | §8 |
| 11 | ¿Puede operar como PSFE? | **No.** Falta toda la operación de un proveedor: KMS/HSM, SLA, DR demostrado, monitoreo conectado, soporte 24/7, prueba de carga. La autorización legal es aparte. | §9 |
| 12 | ¿Está listo para venderse? | **No para venta abierta.** Sí para un **piloto acompañado** en TesteCF, después de I-01 e I-02. | §14 |
| 13 | ¿Qué impide su comercialización? | I-01; `main` en rojo y sin protección (I-02); ninguna transmisión real; ninguna carga real de 606/607 en las herramientas DGII; sin prueba de carga ni operación de producción demostrada. | §17 |
| 14 | ¿Qué corregir primero? | 1) I-01. 2) Poner `main` en verde y activar el ruleset. 3) Transmitir el set de pruebas a TesteCF. 4) Cargar un 606/607 generado en la herramienta de pre-validación de la DGII. | §18 |
| 15 | ¿Calificación global? | **6,4 / 10** (media de 19 áreas; Rendimiento es NV). **Preparación técnica de la facturación: 6,8 / 10.** | §15 |

### 1.3 Verificación de lo que afirmaban las auditorías previas

| Afirmación previa | ¿Se sostiene? | Cómo se comprobó |
|---|---|---|
| «23/23 XML validan contra el XSD» | **Sí (24/24 hoy)** | `xmllint` propio sobre XSD verificados por SHA-256 (`evidencias/xsd-validacion.txt`) |
| «Firma y verifica» | **Sí**, y ahora con verificador **independiente** | `signxml` 24/24 (`evidencias/firma-signxml.txt`) |
| «Aritmética coherente» | **Sí dentro de cada XML** | Script propio (`evidencias/aritmetica-xml.txt`) |
| «La factura, el QR y el PDF citan un solo número» | **No** | El PDF imprime `invoice.total`; el QR y la DGII reciben el `MontoTotal` del XML. Difieren en centavos en una mayoría de documentos de varias líneas (I-01). |
| «F-09/A-05: CI obligatorio pendiente de un administrador» | **Sigue abierto y ya tuvo consecuencias** | El PR #203 entró con CI rojo (I-02) |
| «verify:rls en verde» | **No en este commit** | Falla por `storage_pending_deletions` (I-03), localmente y en el CI de `main` |
| «Ningún hueco de ciclo de vida abierto en el e-CF» | **Sí** | Lectura del ciclo y `verify:invoicing` 132/132 |

---

## 2. Alcance y limitaciones

**Qué se hizo:**

- Instalación limpia (`npm ci`) y ejecución con **PostgreSQL 16 + pgvector y Redis 7** en contenedores, con las variables del job `main` de `ci.yml`.
- **267 migraciones** desde una base vacía.
- **16 verificaciones de extremo a extremo** (`check:schema-drift`, `verify:*`).
- Jest de los módulos fiscales y contables (`einvoicing`, `invoices`, `markets/do`, `pos`, `accounts-payable`, `accounting`, `journal-entries`, `taxes`): **121 suites, 1.403 pruebas, todas en verde**.
- **Validación independiente**: `xmllint` contra los XSD oficiales, firma comprobada con `signxml`, aritmética con un script Python propio, y dos programas propios que comparan el motor de la factura con el constructor del XML.
- Lectura del código: constructor XML, firma, QR, *endpoints*, adaptador DGII, validador, reconciliador, receptor, representación impresa, motor de impuestos y generadores 606, 607 y 623.
- Cotejo con los documentos oficiales archivados en `docs/fiscal/do-republica-dominicana/` (Informe Técnico e-CF v1.0, Formato e-CF v1.0, XSD v1.0 con fecha de modificación DGII de oct-2025 y abr-2026).
- Consulta en Internet del estado normativo (§4) y del CI por la API de GitHub.

**Limitaciones:**

| Limitación | Efecto |
|---|---|
| Ninguna transmisión a TesteCF ni CerteCF | **La aceptación por la DGII es NV.** Es la limitación principal. |
| El portal de la DGII responde 403 a descargas automatizadas | No se pudieron comparar los XSD archivados con los publicados hoy. Los archivados se descargaron el 09-12-2026 (fecha de corte) y su SHA-256 coincide con el índice. |
| Firma con un certificado autofirmado de prueba | Prueba la mecánica XMLDSig, **no** la aceptación de un certificado de un prestador acreditado por INDOTEL |
| Sin pentest, DAST ni prueba de carga | Seguridad calificada por diseño y pruebas; **Rendimiento: NV** |
| Los TXT 606-609 y 623 no se cargaron en la herramienta de pre-validación ni en la OFV | Estructura cotejada con el código y la documentación; **aceptación NV** |
| No se ejecutaron el frontend ni sus pruebas | La interfaz de facturación existe (§5), pero no se probó de punta a punta en navegador |
| `npm ci --ignore-scripts` | No se compiló el módulo nativo `isolated-vm` (extensiones); no afecta a la facturación |

---

## 3. Metodología

1. **Seguir la ruta real de emisión**, no los *fixtures*: `invoices.service` → `FiscalRangeService.drawNext` → `FiscalSubmissionService` (*outbox*) → `DgiiRegimeAdapter.build / seal / transmit` → reconciliador → entrega al comprador → rechazo.
2. **Contrastar con el documento oficial**, no con lo que dice el código de sí mismo: Informe Técnico e-CF v1.0 §8 (modelo operativo), §12 (tolerancia y cuadratura), §13 (redondeo) y §18 (QR).
3. **Verificar con herramientas ajenas al producto**: `xmllint` (libxml2), `signxml` (Python) y scripts propios. Los scripts están en `evidencias/scripts/`.
4. **Buscar lo que las pruebas no cubren**: se ejecutaron el motor de impuestos de la factura y el constructor del XML sobre el **mismo** documento. Así apareció I-01, que ninguna prueba del proyecto compara.
5. **Leer el estado real del repositorio**: CI de `main` y rulesets por la API de GitHub. Así apareció I-02.

---

## 4. Marco normativo vigente (corte 9-dic-2026, consultado el 13-dic-2026)

### 4.1 Instrumentos

| Instrumento | Tipo / emisor | Vigencia | Requisito relevante | Efecto en el software | ¿Cumple? |
|---|---|---|---|---|---|
| **Ley 32-23** de Facturación Electrónica (16-may-2023) | Ley / Congreso Nacional | Vigente | e-CF obligatorio por calendario; sanciones (art. 27) | Toda venta en e-CF | **Sí en código**; aceptación NV |
| **Decreto 587-24**, Reglamento de la Ley 32-23 | Reglamento / Poder Ejecutivo | Vigente | Contingencia (arts. 40-43), envío diferido, PSFE | Serie B en contingencia; reemplazo con código 4 | **Sí** (`verify:invoicing`; XML 31/32 de reemplazo validan) |
| **NG 01-2020** | Norma general / DGII | Vigente | Emisión y uso de e-CF, acuse y aprobación comercial | Receptor, ARECF y ACECF | **Sí** (IMP-SP) |
| **Ley 126-02** de Comercio Electrónico y Firma Digital | Ley | Vigente | Certificado de prestador acreditado | Firma y almacén de CA | **Sí** en mecánica; certificado acreditado **NV** |
| **Informe Técnico e-CF v1.0** | Documentación técnica / DGII | Vigente | §12 tolerancia ±1 por línea y global; §13 redondeo a 2 decimales; §18 QR | Núcleo del XML | **PARCIAL** (I-01) |
| **Formato e-CF v1.0** y **XSD e-CF 31-47, RFCE, ACECF, ANECF, ARECF, Semilla v1.0** (33 y 34 modificados el 01-04-2026) | Documentación técnica / DGII | Vigente | Estructura | Constructor | **Sí, 24/24** |
| **Descripción Técnica Servicios DGII** (29-may-2026) | Documentación técnica / DGII | Vigente | Servicios, hosts y rutas | `dgii-endpoints.ts` | **Sí** en código; NV en red |
| **Estándares de Comportamiento Esperado en la Integración** (act. 06-11-2026) | Documentación técnica / DGII | Vigente | No ráfagas, respetar caídas anunciadas, presupuesto de consultas | Reconciliador | **Sí** (IMP-SP) |
| **Aviso 17-26** (26-oct-2026) | Aviso / DGII | Vigente desde 1-nov-2026 | Grandes Locales y Medianos: **solo e-CF tipo E**; otro formato es infracción del art. 27 | La serie B ya no sirve a ese segmento | Informativo; el producto bloquea serie B fuera de contingencia |
| **Aviso 06-26** y comunicados de nov-dic-2026 | Aviso y comunicados / DGII | Prórroga vencida el 15-nov-2026 | Micro, pequeños y no clasificados: sin multas ni bloqueos «por el momento»; **nuevos plazos en el primer trimestre de 2027** | Urgencia comercial del segmento micro | Informativo. **[PC]** sin instrumento publicado al corte |
| **Ley 11-92** (Código Tributario), **Reglamento 293-11** (ITBIS), **Ley 253-12** | Ley y reglamento | Vigentes | ITBIS 18/16, ISC, notas de crédito de más de 30 días (art. 338 CT) | Motor de impuestos e IT-1 | **Sí** |
| **Ley 30-26** (promulgada en jun-2026) | Ley / Congreso Nacional | Vigente por etapas (2026-2029) | Anticipos, escala ISR, recargos, RST extendido al ITBIS (topes desde 2027) | Anticipos, IR-2 | **Parcial:** anticipos y escala ISR sí; **RST NO** |
| **NG 02-05, 07-09, 08-04, 02-2026** | Normas generales / DGII | Vigentes | Retenciones de ITBIS; la 02-2026 exime a los e-CF de la retención entre sociedades | Retenciones | **Sí** |
| **NG 07-18, 10-18, 05-19** | Normas generales / DGII | Vigentes | Formatos 606-609; facturas de consumo ≥ RD$250.000 como línea del 607 | Formatos | **Sí** |
| Infografía DGII «Cómo remitir los formatos de envío de datos» | Orientación / DGII | Vigente [PC] | Quien factura **100 % en e-CF** no remite 607 ni 608; **el 606 sigue** | 607/608 opcionales para ese caso | **Sí** (dispensa implementada en `electronic-issuer-dispensation.ts`) |

**Distinción importante:** la tolerancia del Informe Técnico §12 es **documentación técnica oficial**, no una ley. Pero es la regla con la que la DGII decide entre «Aceptado» y «Aceptado condicional», así que tiene efecto directo en la operación.

### 4.2 Fuentes consultadas (13-dic-2026)

- Copias archivadas con SHA-256 en `docs/fiscal/do-republica-dominicana/` (`SHA256SUMS.txt`, `INDICE-CONTROL-DOCUMENTAL.csv`).
- [Aviso 17-26 (DGII)](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/17-26.pdf)
- [DGII reitera emisión de facturas tipo «E» desde noviembre](https://dgii.gov.do/noticias/Paginas/DGII-reitera-emision-facturas-electronicas-tipo-E.aspx)
- [DGII mantendrá acompañamiento sin multas ni bloqueos por el momento](https://dgii.gov.do/noticias/Paginas/DGII-mantendra-acompa%C3%B1amiento-Facturacion-Electronica-sin-aplicar-multas-bloqueos.aspx)
- [Nuevos plazos en el primer trimestre de 2027 (DGII)](https://www.dgii.gov.do/noticias/Paginas/Nuevos-plazos-Facturacion-Electronica-colmados-pymes-otros-sectores.aspx)
- Secundarias del 2 al 8-dic-2026: [Diario Libre](https://www.diariolibre.com/economia/finanzas/2026/11/30/facturacion-electronica-en-republica-dominicana-nuevos-plazos-anuncia/3735693), [Ensegundos (8-dic)](https://ensegundos.do/2026/12/08/dgii-evalua-ampliar-el-plazo-para-implementar-la-facturacion-electronica/)
- [Ley 30-26 (DGII, base legal)](https://dgii.gov.do/transparencia/baseLegal/Documents/Leyes/30-26.pdf); análisis secundario: [Guzmán Ariza](https://drlawyer.com/espanol/informe-y-recomendaciones-sobre-las-principales-modificaciones-introducidas-por-la-ley-num-30-26-de-medidas-pro-crecimiento-economico-simplificacion-fiscal-y-mitigacion-de-la-crisis-internacional/)
- [Informe Técnico e-CF v1.0 (DGII)](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf)
- [Formatos de Envío de Datos (DGII)](https://dgii.gov.do/cicloContribuyente/obligacionesTributarias/remisionInformacion/Paginas/formatoEnvioDatos.aspx)
- [Infografía: cómo remitir los formatos de envío (DGII)](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/Infografias/Infografia%20C%C3%B3mo%20Remitir%20los%20Formatos%20de%20Env%C3%ADo%20de%20Datos%20a%20la%20DGII.pdf)
- Actualización de XSD de abril de 2026 (nota de débito): [Thomson Reuters, alertas regulatorias](https://europe.thomsonreuters.com/no/compliance/regulatory-updates/dominican-republic). El archivo local de e-CF 33/34 tiene fecha DGII 01-04-2026, así que ya la incorpora.

**Ningún cambio posterior al corte altera un requisito técnico.** Solo cambia la urgencia comercial del segmento micro y pequeño.

---

## 5. Inventario de módulos

### 5.1 Facturación (núcleo de este informe)

| Componente | Ruta | Estado |
|---|---|---|
| Facturas, notas de crédito y débito, motor de impuestos | `invoices/`, `invoices/sales-tax.engine.ts` | **IMP-V** (`verify:invoicing` 132/132), con **ERR** en la cuadratura con el XML (I-01) |
| Numeración fiscal B y E (bloqueo pesimista, reutilización sin huecos) | `einvoicing/services/fiscal-range.service.ts` | **IMP-V** |
| *Outbox* de envíos y reconciliador (paralelo, acotado, con presupuesto por pase) | `fiscal-submission.service.ts`, `fiscal-submission.reconciler.ts` | IMP-SP |
| Constructor XML de los 10 tipos y del RFCE | `regimes/do/ecf-xml-builder.service.ts` | **IMP-V** en estructura (24/24 XSD) |
| Firma XMLDSig y código de seguridad | `regimes/do/ecf-signer.service.ts` | **IMP-V** (`signxml` 24/24) |
| Validación de negocio previa | `regimes/do/ecf-validator.service.ts` | **IMP-V**, con tolerancia de pagos más estricta que la DGII (I-01) |
| Validación XSD obligatoria antes de firmar | `dgii-schema-validator.service.ts`, `dgii-xsd.ts` | **IMP-V** |
| Transporte, autenticación por semilla, 10 servicios DGII | `dgii-transport.service.ts`, `dgii-auth.service.ts`, `dgii-endpoints.ts` | IMP-SP; **NV en red** |
| QR (ConsultaTimbre y ConsultaTimbreFC) | `dgii.adapter.ts#timbreUrl`, `fiscal-qr.ts` | IMP-SP; total del QR ≠ total impreso en parte de los casos (I-01) |
| Entrega al receptor electrónico (Directorio, envío, ARECF) | `dgii-counterparty-delivery.*`, `dgii-directory.service.ts` | IMP-SP |
| Ciclo del rechazo (reemisión, anulación, reutilización del número) | `services/fiscal-rejection.service.ts` | **IMP-V** (`verify:invoicing`) |
| ISC por Tabla I | `markets/do/taxes/excise.ts` | **IMP-V** en XML |
| Receptor público `/fe/*` (semilla, recepción, aprobación comercial) | `dgii-receptor*.ts` | IMP-SP, con límite de 120 peticiones/minuto |
| Eventos: ACECF propio, ANECF | `dgii-document-events.service.ts` | **IMP-V** en estructura (`verify:ecf`) |
| Contingencia y serie B | `fiscal-contingency.service.ts` | **IMP-V** |
| Bóveda de certificados (cifrado con llavero versionado y rotación) | `certificate-vault.service.ts`, `signing-keyring.ts` | IMP-SP |
| Representación impresa (PDF) | `invoice-renderer.service.ts`, `invoice-document.hbs` | **PARCIAL** (I-01: total impreso vs QR) |
| POS: E32/E31, sin conexión con serie B, devoluciones con E34 | `pos/`, `apps/pos` | IMP-SP |
| e-CF recibido → factura de proveedor con consulta de estado | `accounts-payable/received-bills*`, `markets/do/purchases/received-ecf.ts` | IMP-SP (`verify:purchasing` 42/42) |
| Interfaz: certificado, rangos, modo de emisión, receptor, estado del envío | `apps/core/client-web/.../settings/fiscal/*`, `invoices/detail` | Existe; **no probada en navegador** en esta auditoría |

### 5.2 Resto del ERP (por tamaño de código y pruebas)

| Área | LOC (sin pruebas) | Ficheros de prueba | Endpoints | Verificación propia | Juicio |
|---|---|---|---|---|---|
| Contabilidad, asientos, plan de cuentas | ~17.600 | 36 | 74 | `verify:ledger` 28/28, `verify:journal-api` 9/9 | Núcleo sólido |
| Activos fijos | 9.414 | 11 | 30 | `verify:fixed-assets` 94/94 | Sólido |
| Cuentas por pagar y compras | ~12.800 | 17 | 79 | `verify:purchasing` 42/42 | Sólido |
| Inventario | 5.229 | 7 | 29 | — | IMP-SP |
| Conciliación bancaria y tesorería | ~7.300 | 11 | 43 | — | IMP-SP |
| Nómina DO y TSS | 4.670 + `markets/do/payroll` | 11 | 27 | — | IMP-SP |
| Multiempresa e inquilinos | — | — | — | `verify:tenancy` 9/9, `verify:provisioning` 76/76, `verify:markets` 19/19 | Sólido |
| Autenticación | 16.137 | 41 | 71 | `verify:auth-contract` 40/40 | Sólido |
| CRM, ventas, RR. HH. (HCM), proyectos | 1.300-1.800 cada uno | 1-3 | 8-15 | — | **Delgados** |
| Hojas de cálculo (`datasheets`) | 1.820 | 1 | 11 | — | **ERR**: rota de punta a punta según el propio registro de pendientes; además usa Handsontable con licencia no comercial |

---

## 6. Auditoría funcional

### 6.1 Lo que la facturación hace (verificado)

- Emite los 10 tipos de e-CF con las reglas propias de cada uno: el 43 sin comprador; el 41 y el 47 con retención obligatoria; el 46 a tasa cero; el 34 con `IndicadorNotaCredito` según los 30 días; el 32 sin fecha de vencimiento de secuencia.
- Factura en otra moneda con `OtraMoneda`, propina legal como código 001, descuentos globales, ISC específico y *ad valorem*, entrega gratuita (`TipoPago 3`).
- Resume el E32 menor de RD$250.000 en un RFCE, lo envía al servicio de consumo y usa el QR de cuatro parámetros.
- Gestiona el rechazo, la contingencia y el reemplazo del NCF de papel con código de modificación 4.
- Recibe e-CF de proveedores, responde con un ARECF firmado y consulta el estado en la DGII antes de acreditar el ITBIS.

### 6.2 Defectos funcionales encontrados

| ID | Gravedad | Descripción |
|---|---|---|
| I-01 | ALTO | Cuadratura factura ↔ XML (detalle en §7.4) |
| I-04 | BAJO | El comprador del XML no lleva correo ni contacto aunque el cliente los tenga: `buildContext` solo pasa RNC, razón social y dirección (`dgii.adapter.ts`, `comprador: {...}`). Son campos opcionales, pero la DGII los usa en la entrega por correo. |
| I-05 | BAJO | `ActividadEconomica` se rellena con `org.industry`, un sector libre del producto, no con la actividad registrada en la DGII. Es opcional; no provoca rechazo, pero puede declarar un texto que no coincide con el RNC. |

---

## 7. Auditoría de facturación electrónica

### 7.1 Estructura (IMP-V)

24 XML generados por el constructor real (los 10 tipos, variantes de moneda, retención, ISC, propina, descuentos, contingencia y 3 RFCE). Todos validan con `xmllint` contra los XSD oficiales (`evidencias/xsd-validacion.txt`).

Los XSD publicados de e-CF 31, ACECF y RFCE **no compilan en libxml2**: tienen un espacio en un nombre de tipo y usan `(?:`, que XSD no admite. Se corrigieron en una copia solo esos tres defectos sintácticos, que no cambian lo que se acepta. El producto aplica las mismas correcciones en memoria (`dgii-xsd.ts`, `PATCHES`) y falla si el defecto desaparece de una versión nueva.

### 7.2 Firma (IMP-V)

- RSA-SHA256, digest SHA-256, C14N inclusiva, transformación *enveloped*, `Reference URI=""`, `X509Certificate`.
- Se firmaron los 24 XML con `EcfSignerService` y un certificado de prueba. **Las 24 firmas verifican con `signxml`** exigiendo RSA-SHA256, SHA-256 y certificado X.509 (`evidencias/firma-signxml.txt`). Los XML firmados siguen validando contra el XSD.
- El código de seguridad son los 6 primeros caracteres del `SignatureValue`, como fija la DGII. Puede contener `+` y `/`; el QR los codifica con `encodeURIComponent`.

### 7.3 Aritmética interna del XML (IMP-V)

Un script Python propio recalcula, en cada XML, `MontoItem = Cantidad × Precio − Descuento` (±1), las bases por indicador, `TotalITBISn = (MontoGravadoIn + ISC) × tasa` (±1), `MontoTotal` y la suma de las formas de pago. **21/21 e-CF cuadran** (`evidencias/aritmetica-xml.txt`). Los 3 RFCE no llevan líneas por diseño.

### 7.4 I-01 — El ITBIS de la factura y el del XML no son el mismo número (ALTO)

**Qué pasa.**

- El motor de la factura (`invoices/sales-tax.engine.ts:365`) redondea el ITBIS **línea por línea** y suma: `taxAmount = round((base + ISC) × tasa)` en cada línea, `tax = Σ taxAmount`.
- El constructor del XML (`einvoicing/regimes/do/ecf-xml-builder.service.ts:512-516`) suma primero las bases y redondea **una vez por tramo**: `TotalITBIS1 = round((MontoGravadoI1 + ISC) × 0,18)`.

Son dos métodos válidos, pero dan resultados distintos en centavos. El producto usa los dos sobre el mismo documento.

**Evidencia** (`evidencias/redondeo-factura-vs-xml.txt`, ejecutando el código real):

| Documento | ITBIS factura | Total factura | Total XML | Diferencia | Validador del producto |
|---|---|---|---|---|---|
| 3 líneas de RD$0,03 al 18 % | 0,03 | 0,12 | 0,11 | 0,01 | Emite |
| 40 líneas de RD$12,25 al 18 % | 88,40 | 578,40 | 578,20 | **0,20** | **Rechaza: `payments_do_not_match_total`** |
| Cesta mixta de 6 líneas | 47,09 | 308,62 | 308,61 | 0,01 | Emite |

Simulación con 2.000 cestas por tramo (precios y cantidades aleatorios, 85 % al 18 % y 15 % al 16 %, semilla fija):

| Líneas por documento | Total del XML ≠ total contabilizado | Emisión bloqueada (> RD$0,05) |
|---|---|---|
| 1-5 | **25,9 %** | 0,0 % |
| 6-20 | **56,6 %** | 0,0 % |
| 21-60 | **70,6 %** | 0,1 % |

**Consecuencias.**

1. **Lo declarado a la DGII no coincide con los libros.** El asiento, la cuenta por cobrar, el 607 y el IT-1 usan el ITBIS de la factura; la DGII recibe el del XML. Para un emisor 100 % electrónico, la DGII cruza sus declaraciones con los e-CF que ya tiene: miles de diferencias de centavos producen descuadres en los cruces.
2. **El total impreso no es el del QR.** El PDF muestra `invoice.total` (`invoice-renderer.service.ts:348`); el QR lleva el `MontoTotal` del XML. Quien escanee el QR ve en la DGII un total distinto del papel.
3. **Las formas de pago no suman el total del XML.** `TablaFormasPago` se llena con `invoice.total` o con lo cobrado en caja (`dgii.adapter.ts`, `formasPago`), y se declara junto a un `MontoTotal` distinto.
4. **Ventas que no se pueden emitir.** Por encima de RD$0,05 de diferencia el validador propio bloquea la emisión. Es raro con precios variados, pero ocurre con muchas líneas de igual precio: un mismo artículo registrado línea a línea en un POS, o una factura de servicios repetidos.

**Por qué no hacía falta.** El Informe Técnico e-CF §12 admite una diferencia de ±1 por línea y una tolerancia global igual al número de líneas. Declarar el ITBIS sumado por línea —el mismo que se contabiliza— cabe holgadamente en esa tolerancia. La tolerancia de RD$0,05 del validador es una regla del producto, más estricta que la de la DGII.

**Corrección recomendada.** Una sola fuente de verdad: el XML debe declarar los montos que la factura ya guardó (ITBIS por tramo = Σ ITBIS de sus líneas, que la factura ya tiene). Después, una prueba que ejecute `computeDocument` y `EcfXmlBuilderService.montoTotal` sobre el mismo documento y exija igualdad exacta, con cestas aleatorias como las de `evidencias/scripts/montecarlo.ts`.

**Por qué las auditorías previas no lo vieron.** Sus fixtures de XML ya traían el total calculado a mano con el mismo método del constructor, y ninguna prueba compara el motor de la factura con el XML.

### 7.5 Ciclo de vida (IMP-SP; NV ante la DGII)

| Etapa | Implementación | Estado |
|---|---|---|
| Autenticación (semilla firmada → token) | `dgii-auth.service.ts` | IMP-SP; semilla firmada valida contra su XSD (`verify:ecf`) |
| Envío y Track ID | `dgii-transport.service.ts` | IMP-SP |
| Idempotencia (adopta un Track ID existente antes de reenviar) | `dgii.adapter.ts#adoptExistingTrackId`, `decisiveTrackId` | IMP-SP |
| Consulta de estado y reintentos acotados; caída anunciada | `fiscal-submission.reconciler.ts`, `dgii-service-status.service.ts` | IMP-SP |
| Rechazo: reemisión o anulación | `fiscal-rejection.service.ts` | **IMP-V** |
| RFCE y consulta del resumen | `transmitConsumoSummary`, `consumoSummaryVerdict` | IMP-SP; XML IMP-V |
| Entrega al receptor y ARECF | `dgii-counterparty-delivery.service.ts` | IMP-SP |
| Aprobación comercial (enviar y recibir) | `dgii-document-events.service.ts`, `dgii-receptor.service.ts` | IMP-SP |
| Anulación de rangos (ANECF) | `dgii-document-events.service.ts` | **IMP-V** en estructura y firma |
| Contingencia y serie B | `fiscal-contingency.service.ts` | **IMP-V** |
| Ambientes TesteCF / CerteCF / Producción | `dgii-endpoints.ts`, `dgii-config.service.ts` | IMP-SP |
| Conservación | `docs/operacion/conservacion-fiscal.md`; XML sellado guardado con la factura | IMP-SP (no se verificó la política de retención en almacenamiento) |

### 7.6 Pruebas automatizadas de los módulos fiscales

Jest de `einvoicing`, `invoices`, `markets/do`, `pos`, `accounts-payable`, `accounting`, `journal-entries` y `taxes`, con base real: **121 suites y 1.403 pruebas, todas en verde** (`evidencias/jest-modulos-fiscales.txt`).

**Ninguna de ellas detecta I-01**: no hay una prueba que compare el motor de la factura con el XML sobre el mismo documento. Que la suite esté en verde no prueba la cuadratura.

---

## 8. Evaluación como emisor electrónico

**Pregunta:** ¿puede una empresa usar este software como su sistema emisor de e-CF?

| Requisito técnico | Estado |
|---|---|
| Generar los tipos de e-CF que la empresa emite | **Sí** (10/10, estructura IMP-V) |
| Firmar con el certificado del contribuyente o su delegado | **Sí** (mecánica IMP-V; certificado acreditado NV) |
| Autenticarse y transmitir a cada ambiente | IMP-SP; NV en red |
| Cuadrar montos dentro de la tolerancia DGII y con los libros | **ERR** (I-01) |
| Representación impresa con QR y código de seguridad | **PARCIAL** (I-01) |
| Recibir e-CF y emitir acuse y aprobación comercial | IMP-SP |
| Contingencia | **IMP-V** |
| Superar el set de pruebas de TesteCF y CerteCF | **NV** (no se ha transmitido nada) |

**Dictamen:** **apto para iniciar TesteCF después de corregir I-01.** No apto para producción hasta superar la certificación.

---

## 9. Evaluación como proveedor de servicios de facturación electrónica (PSFE)

Ser PSFE es otra figura: el proveedor opera la emisión de terceros y responde ante la DGII por su infraestructura, seguridad y continuidad (NG 10-21, Decreto 587-24). **Capacidad técnica no es autorización legal.**

| Requisito de operación | Estado |
|---|---|
| Custodia de llaves con KMS/HSM | **NO** (cifrado por aplicación con llavero versionado; suficiente para emisor, no para PSFE) |
| Disponibilidad con SLA y DR probado | **NO** demostrado |
| Monitoreo y alertas conectados | **PARCIAL** (reglas en `deploy/monitoring/fiscal-alerts.yml`, sin evidencia de despliegue) |
| Prueba de carga del ciclo de emisión | **NO** |
| Delegación de roles por cliente en la DGII | DOC (proceso administrativo) |
| Soporte 24/7 y gestión de incidentes | NV |
| Disciplina de cambios (CI obligatorio en `main`) | **NO** (I-02) |

**Dictamen:** **no apto como PSFE**, con independencia de la autorización.

---

## 10. Auditoría fiscal dominicana

### 10.1 Impuestos

| Concepto | Estado | Evidencia |
|---|---|---|
| ITBIS 18 %, 16 %, 0 % y exento, por fecha | **IMP-V** | `statutory_tax_rates`; `verify:invoicing` |
| Redondeo y cuadratura | **ERR** | I-01 |
| ISC específico y *ad valorem* (Tabla I, montos por período) | **IMP-V** | `markets/do/taxes/excise.ts`; XML con ISC valida |
| Propina legal 10 % | **IMP-V** | XML 31 con propina valida y cuadra |
| Retenciones de ITBIS (NG 02-05, 07-09, 08-04, 02-2026) y de ISR | IMP-SP | `withholding-resolver.service.ts` |
| Notas de crédito de más de 30 días (art. 338 CT) | IMP-SP | `invoices.service.ts:1779`; IT-1 casilla 43 |
| Anticipos de ISR (antes y después de la Ley 30-26) | IMP-SP | `income-tax-advances.ts` |
| Impuesto a los activos | IMP-SP | `income-tax-ir2.ts` |
| **Régimen Simplificado de Tributación (RST)** | **NO** | Solo aparece en las casillas del IT-1 |

### 10.2 Contabilidad

Plan de cuentas DO, asientos automáticos desde factura, compras, costo e inventario, cierre de período, activos fijos con depreciación y conciliación bancaria existen y pasan sus verificaciones con base real (`verify:ledger`, `verify:journal-api`, `verify:fixed-assets`, `verify:purchasing`). **Defecto de integración:** el ITBIS que contabiliza la factura no siempre es el que se declara en el e-CF (I-01).

### 10.3 Formularios y formatos

| Formato | Genera | Calcula | Estructura oficial | Valida antes de exportar | Cargado en la herramienta DGII |
|---|---|---|---|---|---|
| 606 | Sí (TXT) | Sí | 23 columnas, cabecera de 4 campos | Sí (identificación, clasificación, NCF modificado) | **NV** |
| 607 | Sí (TXT) + resumen FC | Sí | 23 columnas; consumo < RD$250.000 en el resumen (NG 10-18) | Sí | **NV** |
| 608 | Sí | Sí | Sí | Sí | **NV** |
| 609 | Sí | Sí | Sí, con catálogo de países | Sí | **NV** |
| 623 | Sí (posicional, tomado de la macro oficial v1.5.1) | Sí | Sí | Sí | **NV** |
| IT-1 y Anexo A | Borrador de casillas | Sí | — (se digita en la OFV) | Parcial | No aplica |
| IR-17, IR-3, IR-2, anticipos | Borrador | Sí | — | Parcial | No aplica |
| TSS (SUIR y novedades) | Sí | Sí | Plantillas TSS | Parcial | **NV** |
| **IR-1, IR-18** | **NO** | — | — | — | — |

**Advertencia:** que el archivo se genere no significa que la DGII lo acepte. El paso que falta es cargar un 606 y un 607 reales en la herramienta de pre-validación de la DGII.

---

## 11. Auditoría técnica

### 11.1 Arquitectura y código

- **Arquitectura:** monolito modular NestJS con un contrato por mercado (`markets/<país>`) y un adaptador por régimen (`einvoicing/regimes/<país>`). La separación es buena; el verificador de fronteras cuenta **1.101 violaciones** (umbral 1.095), así que el acoplamiento sigue alto.
- **Código fiscal:** muy cuidado, con comentarios que citan la norma o el documento técnico de cada regla. El constructor XML deriva el orden y la obligatoriedad de los propios XSD, lo que reduce la deuda frente a cambios de esquema.
- **Deuda:** el propio registro de pendientes reconoce hojas de cálculo rotas, `as any` en gráficos y plantillas fiscales duplicadas en el frontend.

### 11.2 Base de datos

267 migraciones aplicables desde cero; `check:schema-drift` sin deriva; restricciones `CHECK` y bloqueo de fila en la numeración. **RLS:** 198 tablas con política, pero **una tabla nueva sin clasificar** (I-03).

### 11.3 DevOps — I-02 (ALTO)

| Hecho | Evidencia |
|---|---|
| El CI de `main` en `006a5cdd` terminó en **failure** | Run 49106839454, job `main` |
| Pasos fallidos: tokens de diseño (`--border-danger`, `--surface-danger-subtle` y `--vx-space-4` usados y nunca definidos), `verify:rls` (I-03) y `verify:boundaries` (+6 violaciones en `common/phone/e164.spec.ts` e `i18n/validation-messages.spec.ts`) | `evidencias/ci-main-006a5cdd.txt` |
| El auditor de fusiones confirma que **el PR #203 se fusionó sin «CI required» en verde** | Run 49106839448 |
| `gh api repos/JSL-Technology/virtex/rulesets` devuelve `[]` | 13-dic-2026 |

**Por qué es ALTO y no solo de proceso.** El último cambio a `main` tocó la facturación (borradores, monedas, entrega gratuita, ISC) y entró sin la red de seguridad que el propio repositorio diseñó. Ningún defecto fiscal salió de esos tres pasos, pero nada impide que el siguiente sí. Con `main` en rojo, ningún despliegue es reproducible desde una versión verificada.

### 11.4 Rendimiento y escalabilidad

Reconciliador paralelo (4 empresas a la vez, máximo 16), lotes de 50 y presupuesto de 4,5 minutos por pase. Firma y validación XSD en el hilo principal de Node. **Sin prueba de carga: NV.** Para PYMES el diseño es suficiente; para volúmenes de gran contribuyente o de PSFE no hay evidencia.

---

## 12. Robustez operativa

| Aspecto | Estado |
|---|---|
| Numeración sin duplicados ni huecos | **IMP-V** |
| Envío único por documento (*outbox* + reclamación + idempotencia por Track ID) | IMP-SP |
| Respeto a caídas anunciadas y suspensión ante credenciales rechazadas | IMP-SP |
| Copias de seguridad | El CI tiene un paso de backup y restauración; PITR en producción NV |
| Monitoreo | Reglas de alerta definidas; despliegue NV |
| Transmisión real | **Ninguna** |

---

## 13. Seguridad

| Control | Estado |
|---|---|
| Aislamiento por inquilino (RLS) | IMP-V en 198 tablas; **I-03** |
| Contrato de autenticación (cookies httpOnly, CSRF, rotación, *step-up*) | **IMP-V** (`verify:auth-contract` 40/40) |
| Bóveda de certificados (llavero versionado, rotación con re-cifrado) | IMP-SP |
| Receptor público `/fe/*` | `@Public`, límite de 120/min, verificación de firma y de token cuando aplica |
| Dependencias de producción | `npm audit`: 0 críticas, 0 altas, 49 moderadas |
| Pentest, DAST | **NO realizados** |

**No se declara el sistema «seguro»:** sin pruebas ofensivas, solo puede decirse que el diseño es bueno y que los controles verificables funcionan.

---

## 14. Preparación comercial

| Categoría | ¿Comercializable hoy? | Afirmación legítima | Afirmación que **no** debe usarse aún |
|---|---|---|---|
| Software de facturación (NCF tradicional) | Con limitaciones | «Emite NCF serie B y genera 606/607/608» | — (y no sirve a Grandes Locales ni Medianos desde el 1-nov-2026) |
| Sistema administrativo / contable | Con limitaciones | «Contabilidad, compras, inventario, activos fijos y nómina DO» | «ERP completo» (CRM, RR. HH. y proyectos son delgados) |
| ERP | No | — | «ERP» sin matices |
| Software de facturación electrónica | **No todavía** | «Preparado para iniciar la certificación e-CF con la DGII» (tras I-01) | «Certificado por la DGII», «Emisor electrónico autorizado» |
| Plataforma SaaS empresarial | No | «Multiempresa con aislamiento por inquilino» | «Alta disponibilidad», «SLA» |
| PSFE | **No** | — | Cualquier afirmación de PSFE |

---

## 15. Matriz de puntuaciones

| # | Área | Nota | Justificación breve | Principal deficiencia |
|---|---|---|---|---|
| 1 | Completitud funcional | 7 | Facturación completa; ERP con módulos delgados | IR-1, IR-18, RST; CRM y RR. HH. delgados |
| 2 | Robustez | 7 | *Outbox*, bloqueos, idempotencia, reintentos | I-01; cero operación real |
| 3 | Madurez del producto | 5 | Sin clientes ni transmisiones reales | `main` en rojo |
| 4 | Arquitectura | 7 | Mercados y regímenes desacoplados | 1.101 violaciones de frontera |
| 5 | Calidad del código | 7 | Código fiscal excelente y documentado | Deuda en frontend y hojas de cálculo |
| 6 | Seguridad | 7 | RLS, CSRF, bóveda; 0 vulnerabilidades altas | Sin pentest; I-03 |
| 7 | Escalabilidad | 6 | Paralelismo acotado, diseño apto para PYMES | Sin prueba de carga |
| 8 | Rendimiento | **NV** | — | Sin medición |
| 9 | Mantenibilidad | 7 | Verificadores ejecutables y documentación densa | Volumen de documentación difícil de mantener al día |
| 10 | Base de datos | 8 | 267 migraciones limpias, sin deriva, restricciones | I-03 |
| 11 | APIs e integraciones | 7 | 10 servicios DGII, receptor, Swagger | Ninguna integración probada en red |
| 12 | Automatización y DevOps | 4 | CI muy completo… | …que no se exige: `main` en rojo y sin ruleset (I-02) |
| 13 | Calidad contable | 7 | Libro, cierre, activos verificados | Libros ≠ e-CF en centavos (I-01) |
| 14 | Cumplimiento tributario DO | 7 | ITBIS, ISC, retenciones, anticipos | RST; I-01 |
| 15 | Formularios fiscales | 6 | 606-609, 623 en archivo; borradores de declaraciones | Ninguno validado en la herramienta DGII; sin IR-1, IR-18 |
| 16 | Facturación electrónica | 7 | Estructura y firma verificadas | I-01; sin transmisión real |
| 17 | Preparación como emisor | 7 | Listo para TesteCF tras I-01 | Certificación no iniciada |
| 18 | Preparación como PSFE | 3 | — | Sin KMS/HSM, SLA, DR, carga |
| 19 | Adaptación al mercado DO | 8 | RNC y cédula, DOP, español, territoriales DGII | RST |
| 20 | Preparación comercial | 4 | Piloto acompañado posible | Ver §14 |

**Calificación global: 6,4 / 10** (121 puntos / 19 áreas con nota; Rendimiento es NV).
**Índice de preparación técnica de la facturación** (media de las áreas 2, 13, 14, 15, 16 y 17): **6,8 / 10**.

**Clasificación comercial: MVP EN DESARROLLO** en facturación electrónica (muy avanzado), **COMERCIALIZABLE CON LIMITACIONES** como sistema contable con NCF tradicional para contribuyentes aún no obligados a e-CF.

---

## 16. Matriz de evidencias (requisitos clave)

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente oficial | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| E-01 | e-CF | Estructura XSD de los 10 tipos y RFCE | IMP-V | `evidencias/xsd-validacion.txt` | XSD v1.0 DGII | — | Bajo |
| E-02 | e-CF | Firma XMLDSig RSA-SHA256 | IMP-V | `evidencias/firma-signxml.txt` | Firmado de e-CF (DGII) | Certificado acreditado NV | Medio |
| E-03 | e-CF | Cuadratura de montos con tolerancia DGII | **ERR** | `evidencias/redondeo-factura-vs-xml.txt` | Informe Técnico §12-13 | I-01 | **Alto** |
| E-04 | e-CF | QR y código de seguridad | IMP-SP | `dgii.adapter.ts#timbreUrl` | Informe Técnico §18 | Total del QR ≠ total impreso (I-01) | Medio |
| E-05 | e-CF | RFCE para E32 < RD$250.000 | IMP-V (XML) | XML rfce-* validan | Descripción Técnica Servicios DGII | Envío NV | Medio |
| E-06 | e-CF | Contingencia y serie B | IMP-V | `verify:invoicing` | Decreto 587-24 arts. 40-43 | — | Bajo |
| E-07 | e-CF | Rechazo y reutilización del número | IMP-V | `verify:invoicing` | Descripción Técnica Servicios DGII | — | Bajo |
| E-08 | e-CF | Transmisión y aceptación | **NV** | — | Proceso de certificación DGII | Sin transmisión | **Alto** |
| E-09 | Fiscal | Formatos 606/607 | IMP-SP | `purchases-606.ts`, `sales-607.ts` | NG 07-18, 05-19, 10-18 | Carga NV | Medio |
| E-10 | Fiscal | RST | NO | — | Ley 30-26; Decreto 265-19 [PC] | No existe | Medio |
| E-11 | Seguridad | RLS en toda tabla | ERR | `verify:rls` 14/16 | Buena práctica (no legal) | I-03 | Medio |
| E-12 | DevOps | `main` verde y protegido | **ERR** | `evidencias/ci-main-006a5cdd.txt` | Buena práctica (no legal) | I-02 | **Alto** |
| E-13 | Contabilidad | Libro, cierre, activos | IMP-V | `verify:ledger`, `verify:fixed-assets` | — | — | Bajo |

---

## 17. Análisis de riesgos

| ID | Gravedad | Descripción | Probabilidad | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|
| I-01 | **ALTO** | Factura y XML calculan el ITBIS distinto | **Alta** (26-71 % de los documentos) | Descuadres con la DGII, QR ≠ papel, ventas bloqueadas | 1 | Una sola fuente de los montos; prueba de igualdad factura ↔ XML |
| I-02 | **ALTO** | `main` en rojo y sin ruleset | Cierta (ya ocurrió) | Despliegues no verificados | 2 | Arreglar los 3 pasos; activar `.github/rulesets/main.json` |
| R-01 | **ALTO** | Ninguna transmisión real | Cierta | Rechazos desconocidos | 3 | Transmitir el set de TesteCF |
| I-03 | MEDIO | Tabla sin clasificar en RLS | Cierta | Bajo hoy; rompe la garantía de cobertura | 4 | Clasificarla como global en el verificador |
| R-02 | MEDIO | 606/607 no cargados en la herramienta DGII | Media | Rechazo de la remisión | 5 | Cargar un mes real en la pre-validación |
| R-03 | MEDIO | Sin prueba de carga | Media | Atrasos en cierres de mes | 6 | Prueba con 50.000 e-CF/día |
| R-04 | MEDIO | Sin RST | Cierta | Segmento de clientes no atendible | 7 | Implementar tras confirmar topes 2027 |
| R-05 | MEDIO | Licencias de Handsontable/HyperFormula | Cierta | Riesgo legal comercial | 8 | Comprar licencias o sustituir |
| I-04 / I-05 | BAJO | Correo del comprador y actividad económica | Media | Cosmético / entrega por correo | 9 | Pasar los campos que ya existen |

---

## 18. Roadmap

### Fase 1 — Correcciones críticas (1-2 semanas, supuesto: 1 desarrollador con contexto)

| Tarea | Prioridad | Problema | Dependencias | Complejidad | Criterio de aceptación |
|---|---|---|---|---|---|
| Unificar los montos factura ↔ XML | P0 | I-01 | — | Media (2-4 días) | 0 diferencias en 10.000 cestas aleatorias; `TablaFormasPago`, `MontoTotal`, QR y PDF iguales al total contabilizado |
| Poner `main` en verde | P0 | I-02, I-03 | — | Baja (1 día) | Run de CI `success` en `main` |
| Activar el ruleset de `main` | P0 | I-02 | Administrador del repositorio | Baja | `gh api .../rulesets` lista uno `active` con «CI required» obligatorio |

### Fase 2 — Cumplimiento y validación externa (3-6 semanas, depende de la DGII)

| Tarea | Criterio de aceptación |
|---|---|
| Transmitir el set de pruebas a TesteCF y corregir rechazos | Todos los tipos que la empresa emitirá «Aceptado» en TesteCF |
| Ejercitar emisor → receptor en TesteCF (Directorio) | ARECF y ACECF reales registrados |
| Cargar un 606 y un 607 en la herramienta de pre-validación | 0 errores de la herramienta |
| RST, IR-1, IR-18 (según el mercado objetivo) | Casillas cotejadas por un contador |

### Fase 3 — Robustecimiento (4-8 semanas)

Prueba de carga del ciclo de emisión; firma y XSD fuera del hilo principal si la carga lo exige; pentest externo; KMS para las llaves de firma si se apunta a PSFE.

### Fase 4 — Maduración

Rehacer las hojas de cálculo (o retirarlas); pruebas E2E en navegador del flujo de facturación y POS; completar CRM y RR. HH. si se venden.

### Fase 5 — Preparación comercial

Onboarding guiado de certificado y rangos (la interfaz existe; falta validarla con usuarios); documentación de soporte; monitoreo desplegado; política de licencias de terceros.

---

## 19. Dictamen final

1. **El motor e-CF es real, completo en código y estructuralmente correcto.** Esta auditoría lo confirma con herramientas independientes: XSD 24/24, firma 24/24 y aritmética interna 21/21.
2. **Hay un defecto de cuadratura (I-01) que ninguna auditoría anterior detectó** y que afecta a la mayoría de los documentos de varias líneas. Es corregible en días, pero debe corregirse **antes** de la primera transmisión: lo contrario es certificar con un sistema cuyos libros no coinciden con lo que la DGII recibe.
3. **La disciplina de cambios no está garantizada** (I-02): el último cambio entró a `main` con el CI en rojo.
4. **Clasificación: MVP EN DESARROLLO (avanzado) para facturación electrónica.** Pasará a **COMERCIALIZABLE CON LIMITACIONES** cuando se cumplan las tres condiciones siguientes:
   - I-01 corregido;
   - `main` verde y protegido;
   - el set de TesteCF aceptado.

**Calificación global: 6,4 / 10. Preparación técnica de la facturación: 6,8 / 10.**

---

## Anexo A — Evidencias

| Fichero | Contenido |
|---|---|
| `evidencias/xsd-validacion.txt` | 24/24 XML contra los XSD oficiales con `xmllint` |
| `evidencias/firma-signxml.txt` | 24/24 firmas verificadas con `signxml` |
| `evidencias/aritmetica-xml.txt` | Cuadratura interna de cada XML |
| `evidencias/redondeo-factura-vs-xml.txt` | I-01: casos concretos y simulación |
| `evidencias/verificaciones-base-real.txt` | 267 migraciones y 16 verificaciones con base real |
| `evidencias/ci-main-006a5cdd.txt` | I-02 e I-03: CI de `main` y rulesets |
| `evidencias/jest-modulos-fiscales.txt` | Resultado de Jest de los módulos fiscales y contables |
| `evidencias/xml-firmados/` | Los 24 XML firmados con un certificado de prueba autofirmado |
| `evidencias/scripts/` | Scripts propios (rutas absolutas a `/home/user/virtex`; ajustarlas para reejecutar) |
