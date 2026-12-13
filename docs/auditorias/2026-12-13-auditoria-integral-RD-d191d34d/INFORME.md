# Auditoría integral de Virtex: preparación técnica, fiscal, contable y comercial para la República Dominicana

| Campo | Valor |
|---|---|
| Objeto auditado | `JSL-Technology/virtex`, rama `main`, commit **`d191d34d`** (fusión del PR #205, 13-dic-2026). Es el HEAD posterior a todas las remediaciones de las auditorías previas. |
| Fecha de la auditoría | 13 de diciembre de 2026 |
| Fecha de corte normativa | 9 de diciembre de 2026 (fuentes consultadas el 13-dic-2026) |
| Enfoque pedido | **Qué tan listo está el software para facturar** con lo que existe hoy, aunque no se haya probado contra la DGII. **Fuera de alcance:** trámites administrativos (postulación como emisor, set de pruebas de certificación como trámite, declaración jurada, autorización como PSFE, contratos, INDOTEL). |
| Relación con auditorías previas | `docs/auditorias/` contiene ocho informes de facturación RD (10 al 13-dic-2026) producidos por el mismo flujo de trabajo que después corrigió sus hallazgos. Aquí son **hipótesis**: cada afirmación relevante se volvió a comprobar sobre `d191d34d`, con ejecución propia y, donde fue posible, con herramientas ajenas al producto. |
| Naturaleza | Dictamen técnico. **No es opinión jurídica ni dictamen fiscal.** Lo normativo debe confirmarlo un contador público autorizado o un abogado tributarista dominicano. |

> **Adenda (13-dic-2026): H-02 corregido** en la rama `claude/eager-keller-hrzy9b`. El dictamen que
> sigue describe `d191d34d` y no se reescribe. Detalle en §11.4.

**Leyenda de estados (usada en todo el informe)**

| Código | Significado |
|---|---|
| **IMP-V** | Implementado y **verificado en esta auditoría** con ejecución propia |
| **IMP-P** | Implementado; código leído y pruebas del proyecto en verde, sin contraste externo propio |
| **PARCIAL** | Implementado con carencias |
| **ERR** | Implementado con defecto comprobado |
| **DOC** | Documentado, sin implementación |
| **NO** | Inexistente |
| **NV** | No verificable con los materiales disponibles |
| **[PC]** | Pendiente de confirmación normativa |

---

## 1. Resumen ejecutivo

### 1.1 Respuesta corta

**Para facturar, el software está técnicamente muy avanzado: el motor e-CF está completo y, en todo lo que se puede comprobar sin transmitir a la DGII, es correcto.** Lo comprobé con entradas propias, no con los *fixtures* del proyecto:

- **12/12 documentos** (los 10 tipos de e-CF, un E31 en USD y el RFCE) generados por el constructor real **validan contra los XSD oficiales** con `xmllint` (libxml2).
- **12/12 firmas** verificadas con **`xmlsec1`**, una implementación XMLDSig independiente del producto.
- **Aritmética** del XML recomputada con un script propio: cuadra en los 11 e-CF, dentro de la regla de tolerancia del *Informe Técnico e-CF* §12.
- **269 migraciones** aplicadas desde una base vacía; **12/12 verificaciones de extremo a extremo** (`verify:ecf`, `verify:invoicing`, `verify:purchasing`, `verify:ledger`, `verify:rls`, `verify:tenancy`, `verify:fixed-assets`, `verify:journal-api`, `verify:markets`, `check:schema-drift`, `verify:money-rounding`, `verify:boundaries`) en verde con PostgreSQL 16 + pgvector y Redis 7 reales.
- Las **rutas y hosts** de los servicios DGII coinciden uno a uno con la *Descripción Técnica Servicios DGII* (29-may-2026).

**Lo que impide decir «listo para facturar a clientes»:**

| ID | Gravedad | Hallazgo |
|---|---|---|
| **H-01** | **ALTO (proceso)** | **La remediación de la auditoría anterior se fusionó otra vez sin CI en verde.** El job `audit` del propio flujo «Merge discipline» falla en `d191d34d`: *«PR #205 was merged with «CI required» = none on its head commit e42e4868»*. `main` sigue **sin ningún ruleset** (`GET /rulesets` → `[]`). Es exactamente la causa raíz de I-02 de la auditoría previa, y se repitió el mismo día. |
| **H-02** | **MEDIO** | **Retransmisión a ciegas en la ruta ordinaria de e-CF.** Si la consulta de Track ID previa a un reintento falla, el error se traga (`dgii.adapter.ts:450`, `catch { return null; }`) y el e-CF se reenvía. Si la DGII ya lo tenía aceptado, el reenvío vuelve «Rechazado» por duplicado y el producto lo registra como **rechazado** sin contrastarlo con el Track ID aceptado. La ruta RFCE ya se corrigió para no hacer esto (`dgii.adapter.ts:283-291`); la ordinaria no. |
| **H-03** | **ALTO (madurez)** | **Cero transmisiones reales y cero versiones publicadas.** No hay ninguna etiqueta `v*` (el flujo `release.yml` nunca se ha ejecutado), ni evidencia de un envío a TesteCF. La aceptación por la DGII es **NV**. |
| **H-04** | **MEDIO** | **Faltan obligaciones fiscales:** IR-1, IR-18, Régimen Simplificado de Tributación (RST) y percepción de ITBIS a importadores (art. 354-1 introducido por la Ley 30-26). Ningún archivo 606/607/608/609/623 se ha cargado en la herramienta de pre-validación de la DGII (**NV**). |
| **H-05** | **MEDIO (comercial)** | **No hay cobro con pasarelas locales** (Azul, CardNet, tPago): Stripe solo cobra la suscripción SaaS. El POS registra pagos con tarjeta pero no los procesa. |

**Dictamen técnico de facturación:** el producto está **listo para entrar al ambiente de pruebas de la DGII (TesteCF)**. Antes de facturar a un cliente real falta: transmitir el set de pruebas, corregir H-02, activar el ruleset de `main` (H-01) y publicar una primera versión desplegable.

### 1.2 Respuestas directas

| # | Pregunta | Respuesta | Sección |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está? | **Muy desarrollado.** Monolito NestJS + Angular + POS + escritorio Electron. ~245.000 líneas TS de backend en 75 áreas, ~104.000 en el portal, 465 ficheros de prueba en el API, 269 migraciones, 31 ADR. La facturación DO es la parte más trabajada (~19.800 líneas en `einvoicing/`). | §5 |
| 2 | ¿Qué tan completo está? | **Facturación, contabilidad, CxC/CxP, inventario, activos fijos, compras, POS, nómina DO: completos en código.** Manufactura, proyectos, CRM, presupuestos y HCM son delgados. Faltan IR-1, IR-18, RST y pasarelas locales. | §5 |
| 3 | ¿Qué tan robusto y maduro es? | **Robusto en diseño** (bloqueo pesimista de secuencias, *outbox* fiscal, contingencia, documentos emitidos inmutables por *trigger*). **Madurez operativa baja:** proyecto de ~3 meses de historia, sin versión publicada, sin clientes, sin transmisión real, gobernanza de fusión que falla (H-01). | §7, §12 |
| 4 | ¿Qué tan seguro es? | **Buen diseño y controles verificados** (RLS en BD verificado, CSRF, Argon2, WebAuthn/MFA, bóveda de certificados AES-256 con KMS opcional y rotación). `npm audit` de producción: **0 críticas, 0 altas, 49 moderadas**. **Sin pentest ni DAST: no se declara «seguro».** | §8 |
| 5 | ¿Puede escalar como SaaS? | **Por diseño, para PYMES sí** (multi-inquilino con RLS, colas BullMQ, reconciliador acotado). **Sin prueba de carga: rendimiento NV.** | §9 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Sí en lo esencial:** RNC/cédula con dígito verificador, ITBIS 18/16/0/exento por fecha de vigencia, ISC (Tabla I), propina legal, retenciones (NG 02-05, 07-09, 02-26), anticipos y tasas de la Ley 30-26. **Faltan RST, IR-1, IR-18 y percepción de ITBIS.** | §10 |
| 7 | ¿Cumple las exigencias técnicas actuales de la DGII? | **En estructura, firma, cuadratura, servicios, QR y contingencia: sí (verificado sin red).** La aceptación real: **NV**. | §11 |
| 8 | ¿Genera los formularios fiscales? | **Archivos 606, 607, 608, 609 y 623**; **borradores** casilla a casilla de IT-1 (+Anexo A), IR-17, IR-3, IR-2 y anticipos; TSS (novedades/SUIR). **No:** IR-1, IR-18. Ninguno probado en la herramienta DGII (**NV**). | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **Técnicamente sí, con H-02 por corregir.** | §11 |
| 10 | ¿Puede operar como emisor electrónico? | **Puede entrar a TesteCF ya.** No debe facturar en producción hasta superar TesteCF/CerteCF (trámite fuera del alcance de esta auditoría, pero imprescindible). | §12 |
| 11 | ¿Puede operar como PSFE? | **No.** Le falta toda la operación de un proveedor: HSM/KMS desplegado, SLA, DR demostrado, monitoreo conectado, soporte, prueba de carga, segregación operativa. La autorización legal es aparte. | §13 |
| 12 | ¿Está listo para venderse? | **No para venta abierta.** Sí para un **piloto acompañado** con 1-3 empresas, tras superar TesteCF y cerrar H-01/H-02. | §15 |
| 13 | ¿Qué impide su comercialización? | Ninguna transmisión real (H-03); gobernanza de `main` (H-01); H-02; ninguna carga real de 606/607 en la herramienta DGII; sin versión publicada ni infraestructura de producción demostrada; sin pasarela de cobro local (H-05). | §16 |
| 14 | ¿Qué debe corregirse primero? | 1) Activar el ruleset de `main`. 2) Corregir H-02. 3) Transmitir el set de pruebas a TesteCF. 4) Cargar 606/607 en la pre-validación DGII. 5) Publicar `v0.1.0` en un *staging* real. | §17 |
| 15 | ¿Calificación global? | **6,7 / 10** (media de 18 áreas calificables; rendimiento y escalabilidad medida: NV). **Preparación técnica de la facturación electrónica: 8 / 10.** | §14 |

### 1.3 Contraste con lo que afirman los documentos del proyecto

| Afirmación en `docs/` | ¿Se sostiene en `d191d34d`? | Cómo se comprobó |
|---|---|---|
| «Los 10 tipos y el RFCE validan contra el XSD» (auditorías 10-13 dic) | **Sí** | Con **mis propias entradas** (caracteres especiales, cantidades de 3 decimales, cédula como comprador, USD con tasa de 4 decimales, retenciones en E41/E47) → 12/12 `xmllint` |
| «La firma es correcta» | **Sí, con otro verificador** | `xmlsec1` 12/12 (las previas usaron Python `signxml`) |
| «I-01 corregido: el XML declara lo que la venta registró» | **Sí** | Lectura de `lineItbis`/`assertDeclaresTheSale`; `verify:invoicing` verde; cuadratura propia |
| «I-02 corregido; ruleset preparado pendiente de un administrador» | **No resuelto en la práctica** | El PR #205 —el de la corrección— entró con «CI required» = none (H-01). `rulesets` = `[]` |
| «`verify:rls` en verde» | **Sí** | Ejecutado: «Aislamiento por empresa verificado contra la base de datos» |
| `ESTADO_MVP_REPUBLICA_DOMINICANA.md`: «nómina/TSS no existe»; formatos en `compliance/reports/dr-reports.ts` | **Desactualizado** | Nómina DO con AFP/SFS/SRL/INFOTEP e ISR existe (`payroll/`, `markets/do/payroll/engine.ts`); la ruta citada ya no existe (ahora `markets/do/returns/`). El documento es de sep-2026 y no está marcado como histórico. |
| `ESTADO_MVP…`: «solo adaptador Stripe; sin Azul/CardNet» | **Sigue siendo cierto** | Búsqueda en el código: solo un catálogo de bancos (`treasury/reference/do-banks.ts`) |
| Índice documental: Ley 30-26 «sin URL pública» | **Incorrecto** | La DGII la publica en `dgii.gov.do/transparencia/baseLegal/Documents/Leyes/30-26.pdf`; el texto coincide con la copia archivada |
| Índice documental: «Aviso 14-26 Emisión exclusiva e-CF grandes locales y medianos» | **[PC] numeración** | La DGII publica ese aviso como `Documents/2026/17-26.pdf`. El PDF archivado es una imagen escaneada sin texto; no pude confirmar su número. El contenido sí está confirmado. |

---

## 2. Alcance y limitaciones

**Qué hice:**

1. `npm ci` limpio; PostgreSQL 16 con pgvector y Redis 7 locales, con las variables del job `main` de `ci.yml`.
2. 269 migraciones desde cero.
3. 12 verificaciones de extremo a extremo del propio repositorio (`check:schema-drift`, `verify:*`).
4. Jest de los módulos fiscales y contables (`einvoicing`, `markets/do`, `invoices`, `pos`, `accounts-payable`, `accounting`, `journal-entries`, `taxes`, `payroll`): **141 suites, 1.514 pruebas, todas en verde**.
5. **Prueba independiente propia:** script que usa el constructor y el firmante reales con 11 contextos que yo diseñé (`evidencias/scripts/generar-ecf.ts`), validación con `xmllint`, verificación con `xmlsec1`, recálculo aritmético con Python `decimal`.
6. Lectura del código: constructor XML (1.054 líneas), adaptador DGII (831), transporte, autenticación, firmante, receptor, *endpoints*, *outbox*, secuencias, contingencia, rechazo, representación impresa, bóveda de certificados, generadores 606/607/IT-1.
7. Cotejo con los documentos oficiales archivados en `docs/fiscal/do-republica-dominicana/` (texto extraído con `pdftotext`).
8. Búsquedas en Internet para la vigencia normativa (§4) y consulta del CI y los rulesets por la API de GitHub.

**Limitaciones:**

| Limitación | Efecto |
|---|---|
| Ninguna transmisión a TesteCF/CerteCF (no hay certificado real ni credenciales) | **Aceptación por la DGII: NV.** Es la limitación principal. |
| Certificado autofirmado de prueba | Prueba la mecánica XMLDSig, no la aceptación de un certificado de un prestador acreditado por INDOTEL |
| Sin pentest, DAST ni prueba de carga | Seguridad calificada por diseño y pruebas; rendimiento **NV** |
| Archivos 606-609/623 no cargados en la herramienta de pre-validación ni en la OFV | Estructura cotejada con el código y el instructivo; aceptación **NV** |
| No ejecuté el portal Angular ni el POS en navegador | La UI existe (§5), pero no la probé de punta a punta |
| `npm ci --ignore-scripts` | No se compiló `isolated-vm` (extensiones); no afecta a la facturación |
| Protección de rama: `GET /branches/main/protection` responde 403 a esta sesión | Me baso en `GET /rulesets` = `[]` y en el propio job «Merge discipline» |

---

## 3. Metodología

1. **Seguir la ruta real de emisión**: `invoices.service` → `FiscalRangeService.drawNext` (bloqueo `FOR UPDATE`) → `FiscalSubmissionService` (*outbox*) → `DgiiRegimeAdapter.build/seal/transmit` → reconciliador (`@Cron` cada 5 min) → entrega al receptor → rechazo/contingencia.
2. **Contrastar con el documento oficial**, no con lo que el código dice de sí mismo.
3. **Usar herramientas ajenas al producto** (`xmllint`, `xmlsec1`, Python) y **entradas propias**.
4. **Buscar fallos en las costuras**: reintentos, errores tragados, rutas paralelas tratadas de forma distinta (así apareció H-02).
5. **Leer el estado real del repositorio**: CI del HEAD y rulesets (así apareció H-01).

---

## 4. Marco normativo (corte 9-dic-2026; consultado el 13-dic-2026)

### 4.1 Instrumentos vigentes relevantes

| Instrumento | Emisor / tipo | Fecha / vigencia | Requisito relevante | Efecto en el software | ¿Cumple? |
|---|---|---|---|---|---|
| **Ley 32-23** de Facturación Electrónica — [dgii.gov.do](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/32-23.pdf) | Congreso Nacional, ley | 16-may-2023; vigente | e-CF obligatorio por calendario; art. 27 sanciones | Toda venta en e-CF | **Sí en código**; aceptación NV |
| **Decreto 587-24**, Reglamento de la Ley 32-23 — [dgii.gov.do](https://dgii.gov.do/legislacion/decretos/Documents/2024/Decreto587-24.pdf) | Poder Ejecutivo, reglamento | 2024; vigente | Contingencia (arts. 40-43), envío diferido, PSFE | Serie B en contingencia, reemplazo con código 4, plazo 72 h | **Sí** (`fiscal-contingency.service.ts`, `verify:invoicing`) |
| **NG 01-2020** emisión y uso de e-CF — [dgii.gov.do](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma01-20.pdf) | DGII, norma general | Vigente | Acuse de recibo, aprobación comercial, conservación | Receptor ARECF/ACECF | **Sí** (IMP-P) |
| **NG 10-21** certificación de proveedores — [dgii.gov.do](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-21.pdf) | DGII | Vigente | Requisitos del PSFE | Figura PSFE | **No** (§13) |
| **Ley 126-02** comercio electrónico y firma digital — [dgii.gov.do](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/126-02.pdf) | Congreso | Vigente | Certificado de prestador acreditado | Firma, almacén de CA | Mecánica **sí**; certificado acreditado **NV** |
| **Ley 11-92** Código Tributario, arts. 335-361 (ITBIS) | Congreso | Vigente con reformas | ITBIS 18 %, tasa reducida 16 %, exenciones art. 343 | `statutory_tax_rates` | **Sí** (consultado en la BD migrada) |
| **Ley 30-26** de medidas pro-crecimiento económico y simplificación fiscal — [dgii.gov.do](https://dgii.gov.do/transparencia/baseLegal/Documents/Leyes/30-26.pdf) | Congreso; promulgada 18-jun-2026 | Escalonada (Aviso 10-26): parte inmediata, parte desde jul-2026, ISR personas físicas desde 2027, RST ampliado desde 2027 | ISR sociedades 27 %; **30 % transitorio 2026-2028 para ingresos ≥ RD$1.000 millones**; anticipos (art. 314); RST (art. 290); **percepción de ITBIS a importadores (art. 354-1)** | Anticipos e IR-2 | **PARCIAL**: tasas y anticipos sí; RST **NO** (reglamento pendiente [PC]); percepción ITBIS **NO**. No hallé modificación del art. 341 (tasas ITBIS) en el texto: coherente con el producto [PC]. |
| **NG 02-26** excepción de retenciones de ITBIS a emisores electrónicos | DGII | 2026; vigente | Retenciones según el comprador sea emisor | Motor de retenciones | **Sí** (IMP-P) |
| **NG 10-18** facturas de consumo en el 607 | DGII | Desde jul-2018 | FC < RD$250.000 al resumen, no como línea | `sales-607.ts` | **Sí** (IMP-P) |
| **Informe Técnico e-CF v1.0** (16-oct-2025) | DGII, técnica | Vigente | §12 tolerancia ±1 por línea y global; §13 redondeo; §18 QR | Constructor, QR | **Sí** (IMP-V, §11) |
| **Formato e-CF v1.0** y **XSD v1.0** (e-CF 31-47, RFCE, ACECF, ANECF, ARECF, Semilla) | DGII, técnica | Vigentes | Estructura | Constructor | **Sí, 12/12** (IMP-V) |
| **Descripción Técnica Servicios DGII** (29-may-2026) | DGII, técnica | Vigente | Hosts y rutas de servicios | `dgii-endpoints.ts` | **Sí** (IMP-V por cotejo; NV en red) |
| **Descripción Técnica Emisores Electrónicos** | DGII, técnica | Vigente | Servicios que el emisor debe exponer: recepción, aprobación comercial, autenticación | `dgii-receptor.controller.ts` | **Sí** (IMP-P) |
| **Estándares de Comportamiento Esperado en la Integración** | DGII, técnica | Act. nov-2026 | Sin ráfagas, consulta de estado del servicio, presupuesto de consultas | `DGII_HTTPS_AGENT` (16 sockets), reconciliador con presupuesto | **Sí** (IMP-P) |
| **Aviso 17-26** (DGII lo publica así; el repositorio lo archiva como 14-26) — [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/17-26.pdf) | DGII, aviso | 26-ago-2026; efectivo 1-nov-2026 | Grandes Locales y Medianos: **solo e-CF tipo E**; secuencias B válidas hasta 31-oct-2026 | La serie B queda solo para contingencia en ese segmento | **Sí**: el producto bloquea serie B fuera de contingencia para emisores electrónicos |
| **Aviso 06-26** y comunicados de nov/dic-2026 | DGII | Prórroga vencida el 15-nov-2026 | Micro, pequeños y no clasificados: **nuevos plazos en el primer trimestre de 2027**; sin sanciones por ahora | Urgencia comercial del segmento micro/pequeño | Informativo **[PC]**: no hay instrumento con fecha nueva al corte |
| Dispensa del 607/608 a emisores 100 % electrónicos (Comunidad de Ayuda DGII; comunicado nov-2026) | DGII, criterio administrativo | Vigente | No remitir 607/608 si toda la facturación es e-CF | `electronic-issuer-dispensation.ts` | **Sí**. Es un criterio publicado, **no una norma general**: conviene confirmarlo por escrito [PC] |

**Fuentes secundarias consultadas** (solo para contrastar fechas): [Listín Diario, 2-dic-2026](https://listindiario.com/economia/20261202/nuevos-plazos-facturacion-electronica-seran-anunciados-primer-trimestre-2027_932330.html); [El Día](https://eldia.com.do/dgii-anunciara-en-2027-nuevos-plazos-de-facturacion-electronica-para-colmados-y-pymes/); [nota DGII sobre emisión exclusiva tipo E](https://dgii.gov.do/noticias/Paginas/DGII-reitera-emision-facturas-electronicas-tipo-E.aspx); [KPMG RD](https://kpmg.com/do/es/tendencias/flashes-fiscales/dgii-informa-sobre-la-emision-exclusiva-de-comprobantes-fiscales-electronicos-para-grandes-contribuyentes-locales-y-medianos.html); [Siempre al Día, calendario Ley 30-26](https://siemprealdia.co/republica-dominicana/impuestos/calendario-de-implementacion-de-la-ley-30-26/).

### 4.2 Obligaciones legales frente a buenas prácticas

- **Obligación legal:** emitir e-CF válidos según calendario; conservar los comprobantes; operar contingencia según el reglamento; presentar 606 (y 607/608 si no es 100 % electrónico), IT-1, IR-17, IR-2/IR-1, 623 cuando aplique.
- **Requisito técnico de la DGII** (vinculante para ser aceptado, no ley): estructura XSD, firma XMLDSig, tolerancias, servicios expuestos, comportamiento de integración.
- **Buena práctica** (no obligación): ruleset de rama, prueba de carga, pentest, KMS/HSM para PYMES, Prometheus. Se recomiendan, no se exigen por norma.

---

## 5. Inventario de módulos

Tamaño medido sobre `d191d34d` (líneas TS sin pruebas / controladores / ficheros de prueba).

| Módulo | Líneas | Ctrl. | Pruebas | Estado | Comentario |
|---|---:|---:|---:|---|---|
| Facturación electrónica (`einvoicing`) | 19.789 | 5 | 47 | **IMP-V** | 10 tipos e-CF + RFCE, firma, transporte, receptor, contingencia, rechazo, anulación de rangos, eventos. 7 regímenes de otros países sobre la misma interfaz. |
| Mercado DO (`markets/do`) | ~5.400 | — | 26* | **IMP-P** | Formatos y borradores fiscales, ISC, nómina DO, identidad fiscal. |
| Facturas (`invoices`) | 8.461 | 1 | 18 | **IMP-V** | `verify:invoicing` verde: emite, contabiliza, acredita. |
| Asientos / contabilidad (`journal-entries`, `accounting`, `chart-of-accounts`) | ~17.500 | 13 | 36 | **IMP-V** | `verify:ledger`, `verify:journal-api` verdes: partida doble, cierre, reorganización, diferencias cambiarias. |
| Cuentas por pagar / compras (`accounts-payable`, `procurement`, `suppliers`) | ~14.000 | 14 | 19 | **IMP-V** | `verify:purchasing` verde: mayor y kárdex de acuerdo. |
| Activos fijos | 9.415 | 2 | 11 | **IMP-V** | `verify:fixed-assets` verde. |
| Inventario / almacenes (`inventory`, WMS en portal) | 5.231 | 3 | 7 | **IMP-P** | Kárdex verificado vía compras. |
| Conciliación bancaria / tesorería | ~7.300 | 3 | 11 | **IMP-P** | — |
| Cobranza (`collections`) | 1.642 | 1 | 3 | **IMP-P** | — |
| POS (`pos` + app `apps/pos`) | 3.409 + 7.133 | 1 | 8 + 9 | **IMP-P** | Ventas atómicas e idempotentes, turnos X/Z, e-CF E32/RFCE, devoluciones con E34. **Sin procesamiento de tarjeta.** |
| Nómina (`payroll` + `markets/do/payroll`) | ~5.000 | 1 | 11 | **IMP-P** | AFP/SFS/SRL/INFOTEP con topes, ISR, cesantía, IR-3, novedades TSS/SUIR. |
| Multimoneda (`currencies`) | 3.564 | 4 | 5 | **IMP-P** | Tasas oficiales, conversión en unidades menores. |
| Auth / usuarios / roles | ~20.300 | 15 | 51 | **IMP-P** | `verify:tenancy` verde. |
| SaaS / pagos de suscripción (`saas`, `payment`, `control-plane`) | ~6.500 | 3 | 18 | **IMP-P** | Stripe; `verify:provisioning` no ejecutado aquí. |
| Consolidación / intercompañía | ~2.700 | 3 | 3 | **PARCIAL** | — |
| Reportes financieros (`financial-reporting`, `reports`, `analytical-reporting`, `bi`) | ~3.500 | 4 | 5 | **PARCIAL** | Balance, resultados; flujo de efectivo **NV**. |
| IA (`ai`, `apps/ai-engine`) | 9.340 | 12 | 26 | **IMP-P** | Fuera del foco fiscal. |
| Ventas / cotizaciones (`sales`) | 1.773 | 3 | 3 | **PARCIAL** | — |
| Clientes (`customers`) | 3.030 | 4 | 4 | **IMP-P** | — |
| CRM / servicio al cliente | 460 | 2 | 1 | **PARCIAL / muy delgado** | No es un CRM. |
| Manufactura | 753 | 1 | 2 | **PARCIAL / muy delgado** | — |
| Proyectos | 622 | 1 | 1 | **PARCIAL / muy delgado** | — |
| HCM (RR. HH. fuera de nómina) | 1.326 | 1 | 1 | **PARCIAL** | — |
| Presupuestos | 1.116 | 1 | 1 | **PARCIAL** | — |
| Gestión documental | 787 | 1 | 1 | **PARCIAL** | — |
| Extensiones (sandbox `isolated-vm`) | 2.343 | 1 | 3 | **IMP-P** | No compilado en esta sesión. |
| Pasarelas de cobro locales | 0 | — | — | **NO** | H-05 |

\* Además de las pruebas de `returns/`.

---

## 6. Auditoría funcional (módulos relevantes para facturar)

| Módulo | Existe | Falta | Integración | Riesgos | Recomendación |
|---|---|---|---|---|---|
| **Facturación** | Factura, NC, ND, borradores, gratuitas (TipoPago 3), multimoneda, retenciones, propina legal, ISC, descuentos de línea y de documento, inmutabilidad en BD tras emitir | Envío por correo del XML firmado al comprador no electrónico **NV**; facturación recurrente **NV** | Con asientos, CxC, inventario, e-CF, 606/607 (verificado) | Ninguno estructural | Prueba e2e en navegador del flujo completo |
| **e-CF** | Ver §11 | Prueba en TesteCF | Total | H-02 | Corregir H-02 |
| **POS** | E32/RFCE, E34 en devoluciones, contingencia offline, turnos | Cobro con tarjeta integrado | Con inventario, caja, e-CF | Venta offline prolongada choca con el plazo de 72 h | Alerta en caja cuando se acerque el plazo (las alertas Prometheus ya existen) |
| **Compras / 606** | Recepción de e-CF de proveedores con verificación en la DGII («Consulta de estado e-CF») antes de acreditar ITBIS | — | Con CxP, inventario, 606, IT-1 | — | — |
| **Contabilidad** | Plan de cuentas por país con segmentos, asientos automáticos, cierre, períodos, diferencias cambiarias, invariantes en BD | Flujo de efectivo **NV**; ajuste por inflación existe (`verify:inflation-adjustment`, no ejecutado) | Facturación → asiento verificado | — | Ejecutar `verify:inflation-adjustment` en CI si no está |
| **Nómina** | Cálculo DO, IR-3, TSS | Pruebas contra un archivo SUIR real **NV** | Con contabilidad | Topes y salario mínimo cotizable cambian por resolución | Tabla de parámetros con vigencia (ya existe el patrón en `statutory_tax_rates`) |

---

## 7. Auditoría técnica

### 7.1 Arquitectura

- **Monolito modular** NestJS con fronteras verificadas en CI (`verify:boundaries` en verde) y **mercados como *plugins*** (`markets/<país>`): el núcleo no conoce reglas dominicanas; las consulta por contrato. Esto es correcto y escala a más países (19 mercados se aprovisionan, `verify:markets`).
- **Puerto `FiscalRegimeAdapter`** con 8 implementaciones (DO, MX, CO, PE, CL, EC, AR, BR). La DO es la más completa.
- **Outbox fiscal** con reclamación por documento, reintentos con *backoff*, sondeo de estado escalonado (2 → 240 min) y revisión humana al agotar sondeos. Diseño adecuado para una autoridad asíncrona.
- **Datos:** PostgreSQL con RLS por inquilino, *triggers* de inmutabilidad, invariantes del mayor y retención fiscal en BD (no solo en servicios).
- **Debilidad:** al ser un monolito, el pico de facturación de un inquilino y el reconciliador comparten proceso con la UI. Aceptable para PYMES; para un PSFE habría que separar *workers*.

**Nota: 8/10.**

### 7.2 Calidad del código

- Comentarios que explican el **porqué**, con referencias a la norma y al hallazgo que motivó cada regla.
- **Deuda técnica medida muy baja** para 245.000 líneas: 37 `TODO/FIXME/HACK`, 21 `as any`, 49 `: any` fuera de pruebas.
- Errores fiscales tipados y localizados (`EcfBuildError`, `EcfValidationError` con `messageKey`).
- Defectos menores: un JSDoc colocado sobre la función equivocada en `dgii.adapter.ts:678-689` (el comentario de `exciseOf` precede a `incomeTypeOf`); Prettier no se exige en CI (lo reconoce el propio proyecto).
- **Riesgo de proceso:** 319 de 435 *commits* son de un agente de IA y la revisión humana obligatoria es 0. La calidad observada es alta, pero sin revisión obligatoria depende de que la CI funcione como puerta, y hoy no lo hace (H-01).

**Nota: 8/10.**

### 7.3 Pruebas ejecutadas en esta auditoría

| Prueba | Resultado |
|---|---|
| Migraciones desde cero | **269/269 OK** |
| `check:schema-drift` | OK |
| `verify:ecf` | OK |
| `verify:invoicing` | OK («Un inquilino nuevo emite, contabiliza y acredita correctamente») |
| `verify:purchasing` | OK |
| `verify:ledger` | OK |
| `verify:rls` | OK |
| `verify:tenancy` | OK |
| `verify:fixed-assets` | OK |
| `verify:journal-api` | OK |
| `verify:markets` | OK (19 mercados) |
| `verify:money-rounding` | OK |
| `verify:boundaries` | OK |
| Jest (`einvoicing markets/do invoices pos accounts-payable accounting journal-entries taxes payroll`) | **141 suites, 1.514 pruebas, todas en verde** (310 s, con BD real) |
| XSD propio con `xmllint` | **12/12** (`evidencias/xsd-xmllint.txt`) |
| Firma con `xmlsec1` | **12/12** (`evidencias/firma-xmlsec1.txt`) |
| Cuadratura propia | **11/11** e-CF |

**No ejecutado:** e2e en navegador, prueba de carga, mutación, caos de red, DAST, transmisión real.

### 7.4 Base de datos

- 269 migraciones reproducibles, comprobación de deriva entidad↔esquema en CI, prueba de *backup/restore* en CI (`tools/db/backup.sh`, `restore-test.sh`).
- Integridad: claves foráneas, RLS, *triggers* que congelan facturas y ventas POS emitidas (ADR-0030), bloqueo pesimista y *advisory locks* en secuencias fiscales.
- Debilidad: el escape `SET LOCAL virtex.fiscal_retention_override = 'on'` lo puede activar cualquiera con SQL directo (documentado por el proyecto). DR real (RPO/RTO) **NV**.

**Nota: 8/10.**

### 7.5 APIs e integraciones

- DGII: todos los servicios del emisor y del receptor (§11). Swagger en los controladores.
- Stripe solo para la suscripción; correo saliente; S3; KMS opcional; tasas de cambio oficiales.
- **Faltan** pasarelas de cobro locales (H-05) y conectores bancarios dominicanos (conciliación por importación).

**Nota: 7/10.**

### 7.6 DevOps

- **Fuerte:** CI extensa (lint, typecheck, build, Jest con BD real, 30+ verificadores de dominio, CodeQL, auditoría de dependencias); imágenes con SBOM, procedencia SLSA y firma *cosign*; alertas Prometheus para el *pipeline* fiscal (`deploy/monitoring/fiscal-alerts.yml`).
- **Débil:** sin ruleset en `main` y fusiones con CI no verde **repetidas** (H-01); **ninguna versión publicada**; sin infraestructura como código (no hay Terraform/Helm/Kubernetes); entornos *staging*/producción no demostrados; Prometheus/alertas sin evidencia de estar conectados a nada.

**Nota: 6/10.**

---

## 8. Auditoría de seguridad

| Control | Estado | Evidencia |
|---|---|---|
| Aislamiento entre empresas | **IMP-V** | `verify:rls`, `verify:tenancy` (contra la BD) |
| Autenticación | **IMP-P** | Argon2 configurable, WebAuthn (`webauthn.service.ts`), MFA (`mfa-orchestrator.service.ts`), step-up, rotación de refresh, revocación |
| CSRF / sesiones | **IMP-P** | Cookies `httpOnly`, CSRF exigido y rotado (`verify:auth-contract`, no ejecutado aquí) |
| Cabeceras | **IMP-P** | `@fastify/helmet` con CSP (`main.ts`) |
| Certificados de firma | **IMP-P** | AES-256 por registro con sal propia (scrypt) o envoltura KMS; llavero versionado y rotación (`signing-keyring.ts`, `ops:rotate-signing-keys`) |
| Servicios públicos del receptor | **IMP-P** | `@Public` + límite por IP (30-120/min) + verificación de firma y token opcional |
| TLS hacia la DGII | **IMP-P** | TLS ≥ 1.2, verificación de certificado nunca desactivada (`dgii-http.ts`) |
| Dependencias | **IMP-V** | `npm audit --omit=dev`: 0 críticas, 0 altas, 49 moderadas. Árbol completo: 1 alta (`tar`, herramientas de construcción) |
| Inyección SQL / XSS | **NV** sin DAST | Uso de TypeORM con parámetros; plantillas Handlebars. No se realizó prueba dinámica |
| Pentest | **NO realizado** | — |

**Vulnerabilidades encontradas por gravedad:** críticas 0, altas 0 (en producción), medias: H-02 (integridad fiscal, no confidencialidad), bajas: 49 avisos moderados de dependencias.

**No declaro el software «seguro»:** no hubo pruebas dinámicas.

**Nota: 7/10.**

---

## 9. Rendimiento y escalabilidad

- Multi-inquilino por RLS en una sola base: adecuado hasta miles de PYMES; más allá, habría que particionar.
- Colas BullMQ/Redis, reconciliador cada 5 min con presupuesto por pasada, agente HTTPS con 16 sockets por host.
- **Sin prueba de carga:** no hay cifras de facturas/segundo ni de usuarios concurrentes. **Rendimiento: NV. Escalabilidad medida: NV.** El diseño es favorable.

---

## 10. Auditoría fiscal dominicana

### 10.1 Impuestos

| Obligación | Estado | Evidencia / comentario |
|---|---|---|
| ITBIS 18 % / 16 % / 0 % / exento, por fecha de vigencia | **IMP-V** | `statutory_tax_rates` (consultada en la BD); `statutoryTaxRatesOn` por fecha del documento |
| Redondeo por línea y cuadratura | **IMP-V** | `lineItbis`, tolerancia de 1 centavo; `assertDeclaresTheSale` exige igualdad exacta con la venta |
| ISC específico y ad valorem (Tabla I, 006-039) | **IMP-P** | `markets/do/taxes/excise.ts`, montos por período (`excise-specific-amounts.ts`) |
| Propina legal 10 % (código 001) | **IMP-V** | Repartida por líneas en el XML |
| Retenciones ITBIS / ISR (NG 02-05, 07-09, 02-26; Estado 5 %) | **IMP-P** | Motor de retenciones y E41/E47 validados |
| Anticipos (art. 314, antes y después de la Ley 30-26) | **IMP-P** | `income-tax-advances.ts` |
| ISR sociedades 27 % y 30 % transitorio | **IMP-P** | `corporateIncomeTaxRate` |
| Impuesto a los activos | **IMP-P** | Dentro del borrador IR-2 |
| **RST** | **NO** | Ley 30-26 art. 290; reglamento pendiente **[PC]** |
| **Percepción de ITBIS a importadores (art. 354-1)** | **NO** | El 607 pone «ITBIS percibido» en 0 por diseño |
| Notas de crédito > 30 días (sin ITBIS, art. 338) | **IMP-P** | `IndicadorNotaCredito` en E34 e IT-1 |
| Operaciones con el exterior (E46, E47, 609) | **IMP-V** (XML) / **IMP-P** (609) | — |

### 10.2 Identificación y secuencias

- RNC (9) y cédula (11) con dígito verificador; pasaporte/identificador extranjero en E46/E47.
- Rangos e-NCF por tipo con vencimiento, bloqueo pesimista, reutilización de números no consumidos (`secuenciaUtilizada = false`), anulación de rangos (ANECF).

### 10.3 Formularios y formatos

| Formulario | Genera datos | Calcula | Exporta en estructura DGII | Valida antes | Probado en herramienta DGII | Estado |
|---|---|---|---|---|---|---|
| **606** | Sí | Sí | TXT, cabecera `606\|RNC\|AAAAMM\|n`, CRLF | Sí (RNC, NCF modificado, fechas) | No | **IMP-P / aceptación NV** |
| **607** (+ resumen FC) | Sí | Sí | TXT 23 casillas | Sí (rechaza registros incompletos) | No | **IMP-P / NV** |
| **608** | Sí | — | TXT | Sí | No | **IMP-P / NV** |
| **609** | Sí | Sí | TXT, catálogo de países | Sí | No | **IMP-P / NV** |
| **623** | Sí | Sí | Posicional | Sí | No | **IMP-P / NV** |
| **IT-1 + Anexo A** | Sí | Sí, casilla a casilla | **Borrador** para teclear en la OFV (la DGII no recibe archivo) | Señala casillas no derivables | — | **PARCIAL (por naturaleza)** |
| **IR-17** | Sí | Sí | Borrador | — | — | **PARCIAL** |
| **IR-3** | Sí | Sí | Borrador de conciliación con SUIR | — | — | **PARCIAL** |
| **IR-2** | Sí | Sí | Borrador anual | — | — | **PARCIAL** |
| **IR-1** | — | — | — | — | — | **NO** |
| **IR-18** | — | — | — | — | — | **NO** |
| TSS (novedades / SUIR) | Sí | Sí | Archivo | — | No | **IMP-P / NV** |

Generar el archivo no garantiza que la DGII lo acepte: ninguno se ha pasado por la herramienta de pre-validación.

**Notas:** cumplimiento tributario 7/10; formularios 6/10.

---

## 11. Auditoría de facturación electrónica (e-CF)

### 11.1 Tipos

| Tipo | Nombre | XML válido (propio) | Firma (`xmlsec1`) | Ciclo de envío |
|---|---|---|---|---|
| E31 | Crédito fiscal | ✔ (DOP y USD) | ✔ | Recepción + Track ID |
| E32 | Consumo | ✔ | ✔ | ≥ RD$250.000: recepción; < RD$250.000: **RFCE** (✔ XSD, ✔ firma) al host `fc.dgii.gov.do` |
| E33 | Nota de débito | ✔ | ✔ | Recepción |
| E34 | Nota de crédito | ✔ (con `IndicadorNotaCredito`) | ✔ | Recepción |
| E41 | Compras | ✔ (retenciones por línea) | ✔ | Recepción |
| E43 | Gastos menores | ✔ (sin comprador) | ✔ | Recepción |
| E44 | Regímenes especiales | ✔ | ✔ | Recepción |
| E45 | Gubernamental | ✔ | ✔ | Recepción |
| E46 | Exportaciones | ✔ (identificador extranjero, USD) | ✔ | Recepción |
| E47 | Pagos al exterior | ✔ (ISR retenido) | ✔ | Recepción |

Nota técnica: los XSD oficiales `e-CF 31` y `RFCE 32` **no compilan** en libxml2 tal como los publica la DGII (un nombre de tipo con espacio inicial; grupos `(?:` en patrones, que XML Schema no admite). El producto los parchea en memoria con coincidencia exacta (`dgii-xsd.ts`), de modo que un XSD nuevo no se reescribe por error. Repetí el parche de forma independiente con `sed` para validar.

### 11.2 Requisitos del ciclo de vida

| Requisito | Estado | Evidencia |
|---|---|---|
| Estructura XML según XSD | **IMP-V** | 12/12 `xmllint` |
| Validación previa a la firma (reglas + XSD) | **IMP-P** | `EcfValidatorService` + `DgiiSchemaValidatorService.assertValidUnsigned` antes de firmar |
| Firma XMLDSig (RSA-SHA256, C14N inclusiva, enveloped, `URI=""`, X509) según *Firmado de e-CF* | **IMP-V** | `ecf-signer.service.ts`; `xmlsec1` 12/12 |
| `FechaHoraFirma` en la zona horaria del emisor | **IMP-V** | `verify:ecf`: «la marca de tiempo fiscal usa la zona del contribuyente» |
| Autenticación semilla → token | **IMP-P** | `dgii-auth.service.ts` (caché, olvido del rechazo) |
| Envío multipart con nombre `RNC+eNCF.xml` | **IMP-P** | `dgii-transport.service.ts` |
| Track ID, consulta de resultado, consulta por Track IDs | **IMP-P** | `queryStatus`, `queryTrackIds` |
| Aceptado condicional | **IMP-P** | `ACCEPTED_WITH_OBSERVATIONS` |
| `secuenciaUtilizada` y reemisión con el mismo número si no se consumió | **IMP-P** | `fiscal-rejection.service.ts` |
| Rechazo: reemitir o anular, archivo del intento | **IMP-P** | `fiscal_submission_rejections` |
| **Reintento sin duplicar** | **ERR (parcial)** | **H-02**: estricto en RFCE, permisivo en la ruta ordinaria |
| Contingencia (serie B, plazo 72 h, reemplazo con código 4, leyenda impresa) | **IMP-P** | `fiscal-contingency.service.ts`, `verify:invoicing` |
| Código de seguridad (6 primeros caracteres de `SignatureValue`) | **IMP-V** | Generado en cada documento |
| QR: `ConsultaTimbre` (7 parámetros) y `ConsultaTimbreFC` (4) | **IMP-P** | `timbreUrl` lee los valores del XML **firmado** |
| Representación impresa (QR, código, fecha de firma, vencimiento de secuencia, ISC desglosado, leyenda de contingencia) | **IMP-P** | `invoice-renderer.service.ts`, `invoice-document.hbs` |
| Entrega al comprador electrónico (Directorio DGII → su servicio de recepción → ARECF) | **IMP-P** | `dgii-counterparty-delivery.service.ts` |
| Servicios del emisor como receptor (recepción, aprobación comercial, autenticación) | **IMP-P** | `dgii-receptor.controller.ts` |
| Aprobación comercial (ACECF) emitida y recibida | **IMP-P** | `dgii-event-xml.builder.ts` |
| Anulación de rangos (ANECF) | **IMP-P** | `verify:ecf` valida el ANECF firmado |
| Verificación de e-CF de proveedores en la DGII antes de acreditar ITBIS | **IMP-P** | `verifyReceived` |
| Ambientes TesteCF / CerteCF / Producción | **IMP-P** | `dgii-endpoints.ts` + `dgii-config.service.ts` |
| Respeto a caídas anunciadas de la DGII | **IMP-P** | `dgii-service-status.service.ts` (requiere API key) |
| Conservación e integridad | **IMP-P** | XML firmado guardado; inmutabilidad en BD; retención fiscal |
| Catálogos (unidades, provincias/municipios, formas de pago, tipos de ingreso) | **IMP-P** | `dgii-catalogues.ts`, `dgii-territorial-codes.ts` (589 líneas) |
| **Aceptación real por la DGII** | **NV** | Ninguna transmisión |

### 11.3 Detalle de H-02

`dgii.adapter.ts:423-453`:

```ts
private async adoptExistingTrackId(...) {
  if (context.attempt <= 1) return null;
  try {
    const entries = await this.transport.queryTrackIds(...);
    ...
  } catch {
    return null;          // ← la consulta falló: se retransmite a ciegas
  }
}
```

Secuencia que lleva al error:

1. Intento 1: el POST a recepción expira por tiempo, pero la DGII sí recibió y **acepta** el e-CF (Track ID A). El producto lo marca en contingencia.
2. Intento 2: `consultatrackids` falla (tiempo de espera, 5xx). El error se traga y se reenvía.
3. La DGII asigna el Track ID B y lo **rechaza** por e-NCF duplicado.
4. `recorded()` guarda `REJECTED` sin volver a mirar los Track ID. La interfaz pide **reemitir o anular** una venta que la DGII tiene aceptada. Reemitir genera **dos e-CF aceptados**; anular deja el ERP en contra de la DGII y del comprador, que pudo acreditarse el ITBIS.

La ruta RFCE ya trata el mismo caso correctamente: si no puede preguntar, devuelve el error y el *outbox* reintenta más tarde (`dgii.adapter.ts:283-291`).

**Corrección propuesta:** igualar la ruta ordinaria a la RFCE (propagar el error de la consulta en lugar de reenviar). Además, ante un `REJECTED` cuyo mensaje indique duplicado, consultar los Track ID y adoptar el aceptado. Añadir una prueba que simule «consulta falla + reenvío rechazado por duplicado».

**Probabilidad:** baja (requiere un *timeout* tras la recepción y la caída de un segundo servicio). **Impacto:** alto (documento fiscal duplicado o anulado por error). **Gravedad: MEDIA.**

### 11.4 Corrección de H-02 (adenda)

- **`dgii.adapter.ts` (`adoptExistingTrackId`).** Si la consulta de Track ID falla, el comprobante **no se reenvía**. Queda en `CONTINGENCY` y se vuelve a consultar en el siguiente intento, como ya hacía la ruta RFCE. Si la DGII rechaza las credenciales, queda en `NOT_CONFIGURED`.
- **Hallazgo relacionado al corregir.** La DGII publica `consultatrackids` solo en TesteCF y Producción, no en CerteCF (*Descripción Técnica Servicios DGII*, «Consulta TrackIds»). El código lo llamaba igualmente en CerteCF: fallaba y se retransmitía a ciegas en cada reintento.
- **Cambio en `dgii-endpoints.ts`.** `trackIds` es `null` en CerteCF, salvo que el despliegue fije un host, igual que `directory`.
- **Cambio en el transporte.** Distingue tres respuestas:
  - `[]`: la DGII no tiene nada para ese e-NCF;
  - `null`: el ambiente no ofrece la consulta;
  - un error: no se pudo preguntar.

  Solo en el caso `null` (certificación, sin efecto fiscal) se transmite sin preguntar.
- **Pruebas.** Se sustituyó la prueba que fijaba el defecto («transmits anyway when the idempotency lookup itself fails») y se añadieron cinco casos en `dgii.adapter.spec.ts`, uno en `dgii-transport.service.spec.ts` y dos aserciones en `dgii-config.service.spec.ts`.
  - Con el adaptador anterior, los dos casos de H-02 fallan.
  - Con la corrección pasan: Jest `einvoicing` 48 suites y 584 pruebas en verde; `tsc` sin errores; `verify:ecf`, `verify:invoicing` y `verify:boundaries` en verde.
- **Riesgo residual.** Si la consulta respondió «nada» y aun así el reenvío vuelve rechazado por duplicado, el caso queda como rechazo para revisión humana. Solo ocurre si la DGII no es coherente consigo misma.

**Notas:** preparación para facturación electrónica 8/10.

---

## 12. Evaluación como emisor electrónico

**Técnicamente preparado para que una empresa lo use como su sistema emisor**, en el sentido de que hace todo lo que el emisor debe hacer: emitir los 10 tipos, firmar con su certificado, transmitir, consultar, operar contingencia, recibir de proveedores, dar acuse y aprobación comercial, y exponer los servicios que la DGII exige al emisor.

**Requisitos técnicos y operativos que faltan para usarlo legítimamente** (los trámites no se puntúan, pero se listan porque sin ellos no se puede emitir):

| # | Requisito | Tipo | Estado |
|---|---|---|---|
| 1 | Superar el set de pruebas en TesteCF y la certificación en CerteCF | Técnico-operativo (trámite DGII) | **Pendiente** |
| 2 | Certificado digital de un prestador acreditado por INDOTEL, cargado en la bóveda | Operativo | NV |
| 3 | URL pública del receptor (`…/einvoicing/do/receptor/{rnc}/fe`) registrada en la DGII y alcanzable por HTTPS | Operativo | Implementado en código; despliegue NV |
| 4 | Corregir H-02 | Técnico | Pendiente |
| 5 | Despliegue de producción con copias de seguridad, monitoreo y alertas conectadas | Operativo | NV |

**Nota como emisor: 7/10** (lo único que impide más es la ausencia de una sola transmisión real y H-02).

---

## 13. Evaluación como proveedor de servicios de facturación electrónica (PSFE)

Un **sistema emisor** es el software que usa un contribuyente para emitir sus propios e-CF. Un **PSFE** (Ley 32-23; NG 10-21) es una empresa **autorizada por la DGII** para emitir por cuenta de terceros, y responde de la disponibilidad, la seguridad y la conservación de esos comprobantes.

| Requisito de un PSFE | Estado en Virtex |
|---|---|
| Multi-inquilino con certificados de terceros custodiados | **Sí en código** (bóveda por inquilino, RLS) |
| Custodia de claves en HSM/KMS con rotación | **Parcial**: KMS soportado y rotación implementada; despliegue NV |
| Alta disponibilidad, SLA, DR con RPO/RTO probados | **NO demostrado** |
| Monitoreo 24/7, gestión de incidentes, guardias | **NO** (reglas Prometheus escritas; sin despliegue) |
| Prueba de carga para el volumen de muchos emisores | **NO** |
| Separación de *workers* de transmisión y de la aplicación | **NO** (monolito) |
| Segregación de funciones, auditoría de accesos de operadores | **Parcial** (`control-plane`, auditoría) |
| Soporte, contratos, niveles de servicio | **NO** (fuera del software) |
| Autorización legal de la DGII | **NO** (trámite) |

**Capacidad técnica no es autorización.** Hoy Virtex **no debe presentarse como PSFE**. **Nota: 3/10.**

---

## 14. Matriz de puntuaciones

| # | Área | Nota | Justificación | Evidencia | Deficiencias | Riesgo | Recomendación |
|---|---|---|---|---|---|---|---|
| 1 | Completitud funcional | **7** | Núcleo ERP + fiscal completo; módulos periféricos delgados | §5 | IR-1, IR-18, RST, pasarelas, CRM/manufactura | Medio | Priorizar lo fiscal antes que lo periférico |
| 2 | Robustez | **8** | *Outbox*, bloqueos, contingencia, inmutabilidad en BD | §7, §11 | H-02 | Medio | Corregir H-02 |
| 3 | Madurez del producto | **4** | Sin versión, sin cliente, sin transmisión real; ~3 meses de historia | `git tag` vacío | Toda la operación real | Alto | Piloto en TesteCF + *staging* |
| 4 | Arquitectura | **8** | Monolito modular, mercados como *plugins*, puerto fiscal | §7.1 | *Workers* acoplados | Bajo | Separar *workers* si se apunta a PSFE |
| 5 | Calidad del código | **8** | Muy baja deuda, buen tipado y errores | §7.2 | Prettier fuera de CI; revisión humana 0 | Medio | Ruleset y revisión |
| 6 | Seguridad | **7** | Controles sólidos verificados en parte | §8 | Sin pentest/DAST | Medio | Pentest antes de producción |
| 7 | Escalabilidad | **NV** | Diseño favorable, sin medición | §9 | Sin prueba de carga | — | k6 sobre emisión y POS |
| 8 | Rendimiento | **NV** | Sin datos | §9 | — | — | Ídem |
| 9 | Mantenibilidad | **8** | ADR, fronteras en CI, comentarios con contexto | 31 ADR | Volumen alto para un equipo pequeño | Bajo | — |
| 10 | Base de datos | **8** | Migraciones reproducibles, RLS, *triggers*, *backup/restore* en CI | §7.4 | DR real NV; override SQL | Bajo | Ensayo de DR |
| 11 | APIs e integraciones | **7** | DGII completa; resto básico | §7.5 | Pasarelas locales | Medio | Azul/CardNet |
| 12 | DevOps | **6** | CI excelente pero no obligatoria | §7.6, H-01 | Ruleset, IaC, releases | Alto | Ruleset + `v0.1.0` |
| 13 | Calidad contable | **8** | Mayor, cierre, activos, integraciones verificados | §6 | Flujo de efectivo NV | Bajo | Validar con contador |
| 14 | Cumplimiento tributario DO | **7** | ITBIS, ISC, retenciones, Ley 30-26 | §10.1 | RST, percepción ITBIS | Medio | Implementar cuando salga el reglamento |
| 15 | Formularios fiscales | **6** | 5 archivos + 4 borradores + TSS | §10.3 | IR-1, IR-18; nada probado en herramienta DGII | Alto | Pasar 606/607 por la pre-validación |
| 16 | Facturación electrónica | **8** | Todo verificado sin red | §11 | H-02; sin envío real | Alto | TesteCF |
| 17 | Emisor electrónico | **7** | Funciones completas | §12 | Sin certificación | Alto | TesteCF/CerteCF |
| 18 | PSFE | **3** | Base técnica sí, operación no | §13 | Operación completa | Crítico (si se promociona) | No usar la etiqueta |
| 19 | Adaptación al mercado DO | **7** | Español, DOP, RNC/cédula, catálogos DGII, provincias, nómina DO | §10 | Pasarelas locales; bancos locales | Medio | — |
| 20 | Preparación comercial | **4** | Planes Stripe y aprovisionamiento sí; sin despliegue, soporte ni clientes | §15 | Operación | Alto | Piloto acompañado |

**Calificación global: 6,7 / 10** (media de las 18 áreas calificables).
**Preparación técnica para facturar (áreas 2, 14, 15, 16, 17): 7,2 / 10; solo el motor e-CF: 8 / 10.**

---

## 15. Preparación comercial

| Categoría | ¿Comercializable hoy? | Condición |
|---|---|---|
| Software de facturación (serie B) | **Limitado** | La serie B ya no es válida para Grandes Locales y Medianos (Aviso 17-26); a micro y pequeños les quedan meses |
| Sistema administrativo | **Con limitaciones** | Piloto |
| Sistema contable | **Con limitaciones** | Validación por un contador dominicano |
| ERP | **No como ERP completo** | CRM, manufactura y proyectos son embrionarios |
| Software de facturación electrónica | **No todavía** | Tras TesteCF/CerteCF y H-02 |
| Plataforma SaaS empresarial | **No todavía** | Sin despliegue de producción ni SLA |
| PSFE | **No** | §13 |

**Afirmaciones comerciales legítimas hoy:** «genera los 10 tipos de e-CF conforme a los XSD oficiales de la DGII (verificado)»; «firma XMLDSig según la especificación de la DGII»; «contabilidad de partida doble integrada con la facturación»; «genera los formatos 606, 607, 608, 609 y 623»; «multi-empresa con aislamiento en base de datos».

**Afirmaciones que NO deben usarse hasta cumplir el requisito:** «certificado por la DGII», «homologado», «proveedor autorizado de facturación electrónica / PSFE», «cumple 100 % con la DGII», «declaraciones listas para presentar» (son borradores), «ERP completo», «seguro» (sin pentest), «alta disponibilidad».

---

## 16. Análisis de riesgos

| ID | Riesgo | Gravedad | Evidencia | Consecuencia | Prob. | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|---|---|
| R-01 | Primer envío real rechazado por algo que solo se ve en red (TLS, formato de respuesta, certificado acreditado) | **CRÍTICO** para facturar | H-03 | Sin facturación electrónica | Media | Alto | P0 | TesteCF cuanto antes |
| R-02 | Fusiones con CI roja (H-01) | **ALTO** | Job `audit` falla en `d191d34d` | Regresión fiscal que llega a `main` sin detectarse | Alta (ya ocurrió dos veces) | Alto | P0 | Aplicar `.github/rulesets/main.json` |
| R-03 | Documento duplicado o anulado por error (H-02) | **MEDIO** | `dgii.adapter.ts:450` | Incoherencia ERP-DGII-comprador | Baja | Alto | P1 | §11.3 |
| R-04 | 606/607 rechazados por la herramienta DGII | **ALTO** | §10.3 | Declaraciones tardías y multas del cliente | Media | Alto | P1 | Prueba con la pre-validación |
| R-05 | Venta a clientes con RST o que necesitan IR-1/IR-18 | **MEDIO** | §10 | Cliente insatisfecho, trabajo manual | Media | Medio | P2 | Hoja de ruta |
| R-06 | Promoción como PSFE o «certificado» | **CRÍTICO (legal)** | §13 | Infracción y responsabilidad | Baja si se controla | Alto | P0 | Guía de mensajes comerciales |
| R-07 | Pico de carga sin medir | **MEDIO** | §9 | Lentitud en fin de mes | Media | Medio | P2 | Prueba de carga |
| R-08 | Documentación interna desactualizada (`ESTADO_MVP…`) | **BAJO** | §1.3 | Decisiones sobre datos viejos | Media | Bajo | P3 | Marcar como histórico |
| R-09 | Volatilidad normativa (plazos 2027, reglamento RST) | **MEDIO** | §4 | Cambios urgentes | Alta | Medio | P2 | Vigilancia normativa mensual |

---

## 17. Hoja de ruta

Estimaciones preliminares, para un desarrollador sénior que conoce el código; **supuestos**: sin bloqueos de la DGII y con certificado de prueba disponible.

### Fase 1 — Correcciones críticas

| Pri. | Tarea | Problema | Depende de | Complejidad | Criterio de aceptación | Evidencia |
|---|---|---|---|---|---|---|
| P0 | Aplicar el ruleset de `main` («CI required» ligado a GitHub Actions) | H-01 | Administrador del repo | Baja (1 h) | Un PR con CI roja no se puede fusionar | `GET /rulesets` no vacío; job `audit` verde |
| P0 | Corregir H-02 y añadir su prueba | R-03 | — | Baja (4-8 h) | Consulta fallida → no se reenvía; rechazo por duplicado → se adopta el aceptado | Prueba nueva en `dgii.adapter.spec.ts` |
| P0 | Publicar `v0.1.0` y desplegar en *staging* con HTTPS público | H-03 | — | Media (1-2 semanas) | Imágenes firmadas desplegadas; receptor alcanzable | Etiqueta, URL, alertas conectadas |

### Fase 2 — Cumplimiento fiscal y normativo

| Pri. | Tarea | Complejidad | Criterio | Evidencia |
|---|---|---|---|---|
| P0 | Transmitir el set de pruebas a TesteCF con un certificado acreditado | Media (1-3 semanas, depende de la DGII) | Todos los tipos aceptados | Track ID y respuestas archivadas |
| P1 | Cargar 606, 607, 608, 609 generados en la herramienta de pre-validación | Baja (2-3 días) | Sin errores de la herramienta | Capturas y archivos |
| P1 | Validar borradores IT-1/IR-17/IR-2 con un contador sobre un mes real | Media | Casillas iguales a las declaradas | Acta del contador |
| P2 | IR-1 (personas físicas) e IR-18 | Media-alta (3-5 semanas) | Borrador casilla a casilla | Pruebas + revisión contable |
| P2 | RST al publicarse el reglamento | Media | — | — |
| P3 | Percepción de ITBIS (art. 354-1) si el segmento lo necesita | Media | — | — |

### Fase 3 — Robustecimiento tecnológico

Pentest externo (2-3 semanas); prueba de carga reproducible (k6) sobre emisión, POS y reconciliador; ensayo de DR con RPO/RTO medidos; pruebas de caos del transporte DGII (*timeouts* tras recepción, 5xx intermitentes); Prettier en CI.

### Fase 4 — Maduración del producto

Pasarelas Azul/CardNet en POS y cobranza; importación de extractos de bancos dominicanos; flujo de efectivo verificado; e2e en navegador del ciclo de facturación; completar CRM y ventas si el segmento objetivo lo exige.

### Fase 5 — Preparación comercial

*Onboarding* asistido (carga de certificado, rangos e-NCF, registro de la URL del receptor); manual de usuario fiscal; soporte con SLA; guía de mensajes comerciales (§15); piloto con 1-3 empresas durante 2-3 meses antes de la venta abierta.

---

## 18. Matriz de evidencias (requisitos clave)

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| E-01 | e-CF | XML según XSD de los 10 tipos y RFCE | IMP-V | `ecf-xml-builder.service.ts`; `evidencias/xsd-xmllint.txt` | XSD v1.0 DGII | — | Bajo |
| E-02 | e-CF | Firma XMLDSig | IMP-V | `ecf-signer.service.ts`; `evidencias/firma-xmlsec1.txt` | *Firmado de e-CF* | — | Bajo |
| E-03 | e-CF | Tolerancia y redondeo | IMP-V | `lineItbis`, `totals`; recálculo propio | *Informe Técnico* §12-13 | — | Bajo |
| E-04 | e-CF | Servicios y rutas DGII | IMP-V (cotejo) | `dgii-endpoints.ts` | *Descripción Técnica Servicios* | Sin red | Medio |
| E-05 | e-CF | RFCE para E32 < RD$250.000 | IMP-V | `buildRfce`, `transmitConsumoSummary` | *Descripción Técnica Servicios* | — | Bajo |
| E-06 | e-CF | QR y código de seguridad | IMP-P | `timbreUrl`, `securityCode` | *Informe Técnico* §18 | — | Bajo |
| E-07 | e-CF | Contingencia | IMP-P | `fiscal-contingency.service.ts`; `verify:invoicing` | Decreto 587-24 arts. 40-43 | — | Medio |
| E-08 | e-CF | Idempotencia de reintentos | ERR parcial | `dgii.adapter.ts:423-453` | Buena práctica / Estándares DGII | H-02 | Medio |
| E-09 | e-CF | Servicios del receptor | IMP-P | `dgii-receptor.controller.ts` | *Descripción Técnica Emisores* | — | Bajo |
| E-10 | e-CF | Entrega a comprador electrónico | IMP-P | `dgii-counterparty-delivery.service.ts` | NG 01-20 | — | Bajo |
| E-11 | Fiscal | Tasas ITBIS con vigencia | IMP-V | Tabla `statutory_tax_rates` | Ley 11-92 art. 341; Ley 253-12 | — | Bajo |
| E-12 | Fiscal | 606/607/608/609/623 | IMP-P | `markets/do/returns/*` | NG 07-2018, 05-2019, 10-18 | Sin pre-validación | Alto |
| E-13 | Fiscal | Dispensa 607/608 a emisores 100 % e-CF | IMP-P | `electronic-issuer-dispensation.ts` | Criterio DGII, nov-2026 | Criterio, no norma [PC] | Bajo |
| E-14 | Fiscal | RST | NO | — | Ley 30-26 art. 290 | Falta | Medio |
| E-15 | Fiscal | IR-1 / IR-18 | NO | — | Código Tributario | Falta | Medio |
| E-16 | Contable | Partida doble, cierre | IMP-V | `verify:ledger`, `verify:journal-api` | NIIF / práctica | — | Bajo |
| E-17 | Contable | Factura → asiento | IMP-V | `verify:invoicing` | — | — | Bajo |
| E-18 | Seguridad | Aislamiento por inquilino | IMP-V | `verify:rls`, `verify:tenancy` | OWASP A01 | — | Bajo |
| E-19 | Seguridad | Custodia de certificados | IMP-P | `certificate-vault.service.ts`, `signing-keyring.ts` | Ley 126-02 (buena práctica) | KMS no desplegado | Medio |
| E-20 | Seguridad | Dependencias | IMP-V | `npm audit` | OWASP A06 | 49 moderadas | Bajo |
| E-21 | DevOps | CI como puerta obligatoria | **NO efectivo** | `rulesets` = `[]`; job `audit` rojo | Buena práctica | H-01 | Alto |
| E-22 | DevOps | Releases firmados | IMP-P (sin uso) | `release.yml` | SLSA | Nunca ejecutado | Medio |
| E-23 | Integración | Pasarelas de cobro locales | NO | — | — | H-05 | Medio |

---

## 19. Conclusión y dictamen final

**Qué tan listo está para facturar.** El motor de facturación electrónica de Virtex está **completo y es correcto en todo lo que se puede verificar sin transmitir a la DGII**. Lo comprobé con mis propios documentos y con herramientas que no pertenecen al producto: estructura, firma, cuadratura y servicios coinciden con la documentación oficial vigente. Es la parte más sólida del sistema y está por encima de lo habitual en productos de su etapa.

**Qué le falta.** Lo que separa el software de facturar a un cliente real **no es código de facturación**:

1. una primera transmisión real (TesteCF);
2. una puerta de CI que funcione de verdad (H-01);
3. un defecto acotado de idempotencia (H-02);
4. una versión publicada y desplegada.

En lo fiscal, faltan IR-1, IR-18 y RST, y ningún formato se ha pasado por la herramienta de la DGII.

**Clasificación comercial: MVP EN DESARROLLO (avanzado).** Está en el umbral de **COMERCIALIZABLE CON LIMITACIONES**: pasaría a esa categoría para un **piloto acompañado** en cuanto supere TesteCF y se cierren H-01 y H-02. No es «listo para comercialización» porque no hay ninguna operación real demostrada, y la regla 20 de esta auditoría prohíbe declararlo con impedimentos críticos abiertos (R-01, R-02).

**Capacidad técnica ≠ autorización.** Nada de lo anterior autoriza a operar como emisor certificado ni como PSFE. Eso lo otorga la DGII tras sus procesos, que quedaron fuera del alcance de esta auditoría.

| Indicador | Valor |
|---|---|
| Calificación global | **6,7 / 10** |
| Motor de facturación electrónica | **8 / 10** |
| Como emisor electrónico | **7 / 10** |
| Como PSFE | **3 / 10** |
| Clasificación | **MVP EN DESARROLLO (avanzado)** |

---

### Anexo — Evidencias de esta auditoría (`evidencias/`)

- `xml-firmados/`: los 12 documentos generados y firmados (certificado autofirmado de prueba incluido; **no tiene valor fiscal**).
- `scripts/generar-ecf.ts`: el script que los generó, con el constructor y el firmante reales.
- `xsd-xmllint.txt`: resultado de `xmllint --schema` (e-CF 31 y RFCE con el parche mínimo documentado en §11.1).
- `firma-xmlsec1.txt`: resultado de `xmlsec1 --verify`.
- `verificaciones-e2e.txt`: códigos de salida de las 12 verificaciones de extremo a extremo.
