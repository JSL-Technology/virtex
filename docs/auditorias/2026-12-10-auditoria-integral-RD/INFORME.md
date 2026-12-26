# Auditoría integral de Virtex — Preparación técnica, fiscal, contable y comercial para la República Dominicana

| Campo | Valor |
|---|---|
| Objeto auditado | Repositorio `JSL-Technology/virtex`, commit `11a739e8` (HEAD de `main` al 2026-12-09) |
| Fecha de la auditoría | 2026-12-10 |
| Fecha de corte normativa | **9 de diciembre de 2026** |
| Tipo de auditoría | Técnica, fiscal, contable, de seguridad y comercial, basada en evidencia (código, base de datos real, ejecución de pruebas y documentación oficial) |
| Naturaleza del dictamen | Técnico. **No es una opinión jurídica ni un dictamen fiscal firmado.** Lo normativo debe ser confirmado por un contador público autorizado y un abogado tributarista dominicanos antes de decisiones vinculantes. |

> **Cómo leer este informe.** Cada afirmación lleva su evidencia: ruta de archivo y línea, comando ejecutado y su resultado, o documento oficial con su URL. Cuando algo no se pudo verificar, se dice. Las pruebas que produjeron resultados nuevos en esta auditoría son reproducibles: ver `evidencias/`.

---

## Índice

1. [Resumen ejecutivo](#1-resumen-ejecutivo)
2. [Alcance y limitaciones](#2-alcance-y-limitaciones)
3. [Metodología](#3-metodología)
4. [Marco normativo vigente al 9-dic-2026](#4-marco-normativo-vigente-al-9-dic-2026)
5. [Inventario de módulos](#5-inventario-de-módulos)
6. [Auditoría funcional por módulo](#6-auditoría-funcional-por-módulo)
7. [Auditoría de facturación electrónica (e-CF)](#7-auditoría-de-facturación-electrónica-e-cf)
8. [Evaluación como emisor electrónico](#8-evaluación-como-emisor-electrónico)
9. [Evaluación como proveedor de servicios de facturación electrónica](#9-evaluación-como-proveedor-de-servicios-de-facturación-electrónica-psfe)
10. [Auditoría fiscal dominicana (impuestos y formularios)](#10-auditoría-fiscal-dominicana)
11. [Auditoría contable](#11-auditoría-contable)
12. [Auditoría técnica (arquitectura, código, BD, rendimiento, DevOps)](#12-auditoría-técnica)
13. [Auditoría de seguridad](#13-auditoría-de-seguridad)
14. [Preparación para el mercado dominicano y evaluación comercial](#14-preparación-para-el-mercado-dominicano-y-evaluación-comercial)
15. [Matriz de cumplimiento normativo](#15-matriz-de-cumplimiento-normativo)
16. [Matriz de evidencias](#16-matriz-de-evidencias)
17. [Matriz de puntuaciones](#17-matriz-de-puntuaciones)
18. [Análisis de riesgos](#18-análisis-de-riesgos)
19. [Roadmap de correcciones](#19-roadmap-de-correcciones)
20. [Calificación global, clasificación comercial y dictamen final](#20-calificación-global-clasificación-comercial-y-dictamen-final)
21. [Fuentes consultadas](#21-fuentes-consultadas)
22. [Inventario de lo revisado y lo pendiente](#22-inventario-de-lo-revisado-y-lo-pendiente)

---

## 1. Resumen ejecutivo

### Diagnóstico en una frase

Virtex es un ERP SaaS con **ingeniería de plataforma seria** (multi-inquilino con RLS verificada contra la base de datos, autenticación robusta, 236 migraciones reproducibles, más de 4.000 pruebas automatizadas), pero **su facturación electrónica dominicana —la pieza que la ley hace obligatoria para todos los contribuyentes desde el 15-nov-2026— no produce comprobantes válidos según los esquemas oficiales de la DGII**, y su motor tributario **no incorpora los cambios normativos de 2026** (Ley 30-26, Norma General 02-2026). Hoy **no puede venderse responsablemente como software de facturación ni como ERP para República Dominicana**.

### Respuestas directas a las 15 preguntas

| # | Pregunta | Respuesta | Evidencia clave |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está realmente? | **Mucho en volumen y en plataforma; menos en la última milla fiscal.** ~223.000 líneas TS de backend, ~108.000 de frontend, 77 módulos de backend, 134 controladores, 239 entidades, 236 migraciones, 679 archivos de prueba. | §5, §12 |
| 2 | ¿Qué tan completo está? | **Parcial.** Núcleo comercial-contable completo en superficie; nómina dominicana existe pero con parámetros ficticios; IT-1, IR-17, IR-3, IR-2, 623 no existen; el lado **receptor** del e-CF no existe. | §6, §10 |
| 3 | ¿Qué tan robusto y maduro es? | **Madurez media (≈5/10).** La propia auditoría interna del 7-nov-2026 lo situó en ≈46/100 y "no listo para producción en ningún país"; el CI de `main` está en rojo en el último commit (2026-12-09). | §12.6, `docs/auditorias/2026-11-07-…/00-resumen-ejecutivo.md` |
| 4 | ¿Qué tan seguro es? | **Buen diseño de seguridad, no probado ofensivamente.** RLS verificada en vivo (190 tablas con política), MFA/WebAuthn/step-up, CSRF `__Host-`, certificados cifrados AES-256-GCM. 2 vulnerabilidades altas en dependencias de producción (`unzipper` vía `exceljs`). No se hizo pentest: **no se declara "seguro"**. | §13 |
| 5 | ¿Puede escalar como SaaS? | **Arquitectónicamente sí a escala PYME; sin evidencia a escala media/grande.** Monolito modular NestJS + Postgres compartido con RLS + Redis/BullMQ. Sin pruebas de carga reales, sin réplicas, sin IaC, sin métricas/alertas, sin respaldos probados. | §12.4–12.6 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Parcialmente y con desfase normativo.** Buen modelado (RNC/cédula con dígito verificador, ITBIS 18/16/0/exento, NCF/e-NCF, 606–609), pero **no refleja la Ley 30-26 (jun-2026) ni la NG 02-2026 (sep-2026)**, y el POS emite solo NCF tipo B. | §10 |
| 7 | ¿Cumple las exigencias actuales de la DGII? | **No.** Los e-CF generados **fallan la validación contra los 10 XSD oficiales**; no implementa el Resumen de Factura de Consumo (RFCE); usa un host incorrecto para el servicio de Factura de Consumo; no expone los servicios obligatorios de receptor ni emite acuses de recibo. | §7 |
| 8 | ¿Está preparado para generar los formularios fiscales? | **Solo los formatos de envío 606, 607, 608 y 609** (estructura alineada con la herramienta oficial; sin evidencia de aceptación por la OFV). **No genera IT-1, IR-17, IR-3, IR-2, IR-1, IR-18 ni 623.** El archivo de la TSS (SUIR) es, según el propio código, un formato no validado. | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **No.** Ciclo implementado en código (firma, token, envío, estado, aprobación comercial) pero el documento que firma y envía no es válido según la DGII. | §7 |
| 10 | ¿Puede operar como emisor electrónico? | **No, hoy.** No superaría la etapa de set de pruebas de la certificación de la DGII. | §8 |
| 11 | ¿Puede operar como proveedor de servicios de FE? | **No.** Ni técnica ni legalmente: falta la autorización de la DGII (Norma General 10-21, Decreto 587-24) y faltan capacidades técnicas y operativas básicas. | §9 |
| 12 | ¿Está listo para venderse en RD? | **No.** | §14, §20 |
| 13 | ¿Qué impide su comercialización? | (1) e-CF inválido frente a los XSD; (2) sin RFCE ni receptor/acuse; (3) POS sin e-CF; (4) normativa 2026 no incorporada; (5) ~~nómina con salario mínimo cotizable ficticio~~ (falso positivo, ver errata C-08); (6) sin certificación DGII; (7) CI en rojo y sin respaldos/observabilidad de producción. | §18 |
| 14 | ¿Qué debe corregirse primero? | Validación XSD obligatoria en el pipeline de emisión y corrección del constructor e-CF; RFCE y enrutamiento por umbral; servicios de receptor y ARECF; e-CF en POS; Ley 30-26 y NG 02-2026; CI verde. | §19 Fase 1 |
| 15 | ¿Calificación global? | **4,5 / 10** (ponderada; media simple 4,8) — **MVP EN DESARROLLO**. | §17, §20 |

### Hallazgos críticos (bloqueantes)

| ID | Hallazgo | Evidencia |
|---|---|---|
| **C-01** | **Ningún e-CF generado valida contra el XSD oficial de la DGII** (tipos 31, 32, 33, 34, 41, 43, 44, 45, 46 y 47). Errores estructurales reproducibles: `IndicadorEnvioDiferido=0` (el XSD solo admite `1`), `CorreoEmisor` dentro de `InformacionesAdicionales`, `Paginacion` mal estructurada, `FechaVencimientoSecuencia` en E32/E34 (prohibido), ausencia de `IndicadorNotaCredito` en E34, estructura de E41/E47 sin bloque `Retencion`, `SubDescuentoPorcentaje` vacío. | `evidencias/xsd/resultado-validacion.txt`; `ecf-xml-builder.service.ts:219, 262, 324, 413` |
| **C-02** | **Códigos de provincia/municipio incompatibles con el XSD**: el catálogo produce códigos de 2 y 4 dígitos y el validador los exige así; el XSD exige códigos de 6 dígitos enumerados (`010000`, `010101`…). Un emisor correctamente configurado es **rechazado por el propio validador** del producto. | `dgii-catalogues.ts:20-60`, `ecf-validator.service.ts:131,137`; XSD `e-CF 31 v.1.0.xsd:772-780` |
| **C-03** | **Factura de Consumo Electrónica (E32) mal transmitida**: se envía el e-CF completo (no el **RFCE**), a un host incorrecto (`ecf.dgii.gov.do` en lugar de `fc.dgii.gov.do`), y **todas** las E32 van al servicio de FC aunque superen RD$250.000 (que deben ir a Recepción ordinaria). No existe constructor de RFCE. | `dgii-transport.service.ts:46,65`, `dgii-endpoints.ts:45-58`; *Descripción Técnica Servicios DGII* (29/05/2026) pp. 15-16 |
| **C-04** | **No existen los servicios obligatorios de receptor electrónico** (`/fe/recepcion/api/ecf`, `/fe/aprobacioncomercial/api/ecf`) ni el **Acuse de Recibo (ARECF)**. La DGII declara su disponibilidad "de carácter obligatorio" y la NG 01-2020 exige acusar recibo. | `einvoicing.controller.ts` (sin rutas de recepción); *Descripción Técnica Emisores Electrónicos* p. 9; NG 01-2020 art. 8, párr. I |
| **C-05** | **La Anulación de e-NCF (ANECF) tiene una estructura distinta a la del XSD oficial** (`Anulacion` en raíz; el XSD exige `Encabezado` + `DetalleAnulacion`). Toda anulación de rangos sería rechazada. | `dgii-event-xml.builder.ts:96-120`; `evidencias/xsd/resultado-validacion.txt` |
| **C-06** | **El punto de venta solo emite NCF tipo B02 (no electrónico)**. Desde el 1-nov-2026 (grandes locales y medianos, Aviso 14-26), el 31-dic-2025 (grandes nacionales, Aviso 25-25) y el 15-nov-2026 (resto, Avisos 14-25 y 06-26) la emisión de e-CF es obligatoria; la serie B queda solo para contingencia declarada. | `markets/do/documents.ts:86` (`tillReceiptType: 'B02'`), `pos/pos.service.ts:402-411` |
| **C-07** | **Normativa de 2026 no incorporada al motor fiscal**: (a) Ley 30-26 (promulgada 18-jun-2026): retención de ISR a personas físicas por servicios pasa al 15 % desde 1-jul-2026 (el producto aplica 10 % sin fecha de fin); reducción de retención a pagos al exterior por software; escala de ISR de asalariados 2027 (exento RD$480.000). (b) NG 02-2026 (16-sep-2026): las retenciones de ITBIS de la NG 02-05 **no se aplican** a personas jurídicas emisoras electrónicas que facturan con e-CF; el producto no modela esta excepción. | `markets/do/taxes.ts:17-61`; NG 02-2026 (en el repo, `09-normativa-complementaria/`); DGII base legal Ley 30-26 |
| **C-08** | **[ERRATA — falso positivo]** La migración `1789390000000-DominicanMinimumContributoryWage2026.ts` ya inserta RD$23.223 vigente desde 1-feb-2026 (y los valores de 2024 y 2025); el valor RD$10.000 de la semilla original quedó superado. El hallazgo se mantiene tachado como registro. ~~**Nómina dominicana con un parámetro ficticio**: el salario mínimo cotizable sembrado es **RD$10.000** ("PLACEHOLDER"); el vigente para topes desde 1-feb-2026 es **RD$23.223** (Resolución TSS 01-2025). Los topes de AFP (20×) y SFS (10×) quedan mal calculados para todo salario superior a RD$100.000.~~ | `database/migrations/1789003000000-PayrollModule.ts:526-533`, superado por `1789390000000-DominicanMinimumContributoryWage2026.ts` |
| **C-09** | **Sin certificación DGII** como emisor electrónico ni como PSFE; no hay evidencia de un solo e-CF aceptado en TesteCF/CerteCF. | Repositorio completo; `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` §G3 |
| **C-10** | **Contradicción documentación ↔ código**: el verificador `npm run verify:ecf` imprime «EL e-CF SE CONSTRUYE, VALIDA Y FIRMA CONFORME AL FORMATO DE LA DGII» sin validar nunca contra el XSD oficial; el comentario de `xml-signature.service.ts` afirma que el perfil DGII está «already in production». Las afirmaciones internas de cumplimiento no son fiables como base comercial. | `tools/verify/ecf-conformance.ts`; ejecución 2026-12-10 |

### Clasificación comercial

**MVP EN DESARROLLO.** Ver justificación en §20. Separadamente: **no está autorizado** por la DGII como emisor electrónico (de ningún contribuyente) ni como Proveedor de Servicios de Facturación Electrónica; capacidad técnica y autorización legal son cosas distintas y aquí faltan ambas.

---

## 2. Alcance y limitaciones

### 2.1 Alcance

- Código fuente completo del monorepo (`apps/backend/api`, `apps/core/client-web`, `apps/pos`, `apps/desktop`, `apps/ai-engine`, `libs/`, `tools/`).
- Migraciones y esquema de base de datos (ejecutados contra PostgreSQL 16 real).
- Configuración de CI/CD (`.github/workflows/*.yml`) y su estado real en GitHub Actions.
- Documentación interna (`README.md`, `docs/*.md`, auditorías previas en `docs/auditorias/`).
- Documentación oficial DGII conservada en `docs/fiscal/do-republica-dominicana/` (descargada el 09/12/2026, con SHA-256), incluidos los **15 XSD oficiales**.
- Investigación en Internet de normativa vigente al 9-dic-2026.

### 2.2 Limitaciones (declaradas expresamente)

| Limitación | Efecto en el dictamen |
|---|---|
| **No se transmitió nada a la DGII** (no hay certificado digital real ni credenciales de TesteCF/CerteCF; además sería inapropiado). | La conformidad de transporte se juzga contra la documentación oficial, no contra respuestas reales. Los defectos de XSD hacen irrelevante esta limitación: un documento inválido es rechazado antes de llegar a lógica de negocio. |
| **No se realizó prueba de penetración** ni análisis dinámico de seguridad (DAST). | La calificación de seguridad es de diseño y código; no se declara el sistema "seguro". |
| **No se realizaron pruebas de carga** propias. Se citan las de la auditoría interna (300 req/endpoint, concurrencia 10). | Rendimiento a escala: no verificable. |
| **No se validaron los TXT 606/607/608/609 en la herramienta de pre-validación de la DGII** (requiere Excel con macros y OFV). | Se contrastó campo por campo contra los instructivos oficiales; la aceptación por la OFV queda pendiente. |
| Ley 32-23 y Decreto 587-24 están en el repo como PDF escaneado (sin capa de texto). | Se citan por fuentes oficiales secundarias (avisos DGII que los transcriben) y se marcan artículos "pendientes de confirmación" donde corresponde. |
| Texto de la Ley 30-26: el PDF oficial de la DGII tiene OCR defectuoso; las cifras se tomaron de respuestas oficiales del foro de ayuda de la DGII y de fuentes secundarias concordantes. | Marcado "confirmar con Gaceta Oficial". |
| Entorno de pruebas propio: `npm ci --ignore-scripts` (el módulo nativo `isolated-vm` no se compiló) y memoria limitada (un worker de Jest murió por OOM). | Los fallos de pruebas atribuibles a esto se separan de los defectos del producto (§12.6). |
| El frontend se revisó estáticamente (rutas, servicios, pantallas fiscales); no se hicieron pruebas de usabilidad. | UX: calificación prudente. |

---

## 3. Metodología

1. **Inventario** del repositorio (6.533 archivos; métricas de tamaño; módulos; controladores; entidades; migraciones; pruebas).
2. **Lectura dirigida del núcleo fiscal dominicano**: `einvoicing/regimes/do/*`, `markets/do/*`, `compliance/*`, `invoices/*`, `pos/*`, `payroll/*`, `localization/*`.
3. **Prueba empírica de conformidad XSD**: se generaron e-CF de los 10 tipos con el **constructor real** del producto (`EcfXmlBuilderService.build`) y la anulación/aprobación con `DgiiEventXmlBuilder`, y se validaron con `xmllint` contra los XSD oficiales (`docs/fiscal/do-republica-dominicana/05-xsd/`). Reproducible con `evidencias/xsd/reproducir.sh`.
4. **Contraste con la documentación técnica oficial** (Descripción Técnica Servicios DGII 29/05/2026; Descripción Técnica Emisores Electrónicos 29/05/2026; Informe Técnico e-CF v1.0; Instructivo de Contingencia 15/10/2026; formatos 606/607/608/609).
5. **Ejecución real**: `npm ci`; `npm run migration:run` contra PostgreSQL 16 (236 migraciones, éxito); `check:schema-drift`, `verify:rls`, `verify:tenancy`, `verify:boot`, `verify:auth-contract`, `verify:ecf` y otros con el entorno de CI replicado; suite Jest del backend.
6. **Consulta del estado real del CI** en GitHub Actions para `main`.
7. **Investigación normativa en Internet**, priorizando dgii.gov.do, tss.gob.do y presidencia.gob.do; fuentes secundarias solo para contrastar.
8. **Triangulación con auditorías internas previas** (`docs/auditorias/2026-11-07-…`), verificando por muestreo que los hallazgos declarados "resueltos" lo estén (PLT-NOT-01, TES-01, FAC-CMP-01: confirmados en código).
9. **Calificación** por área con la escala solicitada; "No verificable" cuando falta evidencia.

Estados usados en las matrices:

| Código | Significado |
|---|---|
| **IMP-V** | Implementado y verificado (prueba ejecutada o evidencia directa) |
| **IMP-SP** | Implementado sin pruebas suficientes o sin verificación externa |
| **PARCIAL** | Parcialmente implementado |
| **ERR** | Existe, con errores o limitaciones que impiden su uso conforme |
| **DOC** | Documentado, sin evidencia de implementación |
| **NO** | Inexistente |
| **NV** | No verificable con los materiales disponibles |

---

## 4. Marco normativo vigente al 9-dic-2026

> Distinción usada: **[LEY]** legislación vigente · **[REG]** reglamento/norma general vigente · **[AVISO]** disposición administrativa vigente · **[TÉC]** documentación técnica obligatoria de facto (la DGII rechaza lo que no la cumple) · **[FUT]** disposición futura ya promulgada · **[DER]** derogado/vencido · **[PC]** pendiente de confirmación.

### 4.1 Facturación electrónica

| Instrumento | Tipo | Fecha | Emisor | Requisito relevante | Afecta al software | ¿Cumple? |
|---|---|---|---|---|---|---|
| Ley 32-23 de Facturación Electrónica | [LEY] | 16-may-2023 | Congreso Nacional | Uso obligatorio de e-CF (art. 2); calendario de implementación (art. 37: 12/24/36 meses según segmento); infracciones (art. 26) y sanciones (arts. 27-29); incentivo (art. 40). | Toda la emisión de ventas debe ser e-CF dentro del calendario. | **No** (C-01…C-06) |
| Decreto 587-24, Reglamento de aplicación de la Ley 32-23 | [REG] | 10-oct-2024 | Poder Ejecutivo | Periodo de voluntariedad, facturador gratuito, envío diferido, **contingencia (cap. IX, art. 40)**, proveedores de servicios (arts. 21 y 31 [PC]), vencimiento de secuencias B (art. 55). | Contingencia, envío diferido, PSFE. | **No** (sin flujo de contingencia conforme) |
| Norma General 01-2020 (emisión y uso de e-CF) | [REG] | 9-ene-2020 | DGII | Acuse de recibo y aprobación/rechazo comercial por el receptor; validez y rechazo de e-CF. | Lado receptor, ACECF, ARECF. | **Parcial** (ACECF sí valida; ARECF y recepción no existen) |
| Norma General 10-21 (certificación de proveedores de servicios de FE) | [REG] | 2021 | DGII | Requisitos de autorización y certificación de PSFE. | Figura PSFE. | **No** |
| Norma General 05-19 (comprobantes especiales) y 06-18 | [REG] | 2019 / 2018 | DGII | Tipos de comprobantes (regímenes especiales, gubernamental, exportación, pagos al exterior, gastos menores, compras). | Catálogo de tipos. | Catálogo **sí**; XML **no** |
| Ley 126-02 de Comercio Electrónico y Firma Digital | [LEY] | 4-sep-2002 | Congreso | Validez de la firma digital con certificado de prestador acreditado. | Firma XMLDSig con certificado del contribuyente. | **Parcial** (firma técnicamente correcta; sin certificado real probado) |
| Aviso 25-25 | [AVISO] | 18-nov-2025 | DGII | Secuencias B de **Grandes Nacionales** vencidas desde **31-dic-2025**: emisión exclusiva de e-CF. | Emisión B solo en contingencia. | **No** (POS B02) |
| Aviso 12-25 | [AVISO] | 2025 | DGII | Prórroga de 6 meses (desde 15-may-2025) para Grandes Locales y Medianos en implementación. | Calendario. | Informativo |
| Aviso 14-26 | [AVISO] | 26-ago-2026 | DGII | **Grandes Locales y Medianos: emisión exclusiva de e-CF desde 1-nov-2026** (serie B solo contingencia). [PC: el PDF oficial del repo carece de capa de texto; contenido confirmado por nota de prensa oficial DGII]. | POS, emisión tradicional. | **No** |
| Aviso 14-25 y Aviso 06-26 | [AVISO] | 2025 / 6-may-2026 | DGII | Pequeños, Micro y No Clasificados: plazo 15-may-2026 + **prórroga automática de 6 meses → 15-nov-2026**. Vencido el plazo, sanciones del art. 27 de la Ley 32-23. | **A la fecha de corte, todos los segmentos están obligados.** | **No** |
| Avisos 15-25 y 19-25 | [AVISO] | ago-2025 | DGII | Certificados digitales gratuitos **solo** para el Facturador Gratuito de la DGII. | Competencia: la DGII ofrece un emisor gratuito. | Contexto comercial |
| Descripción Técnica Servicios DGII | [TÉC] | 29-may-2026 | DGII | URLs y contratos de Autenticación, Recepción, **Recepción FC en `fc.dgii.gov.do`**, Consulta Resultado, TrackIds, Aprobación Comercial, Anulación, Consulta Timbre / Timbre FC. | Transporte. | **Parcial / ERR** (host FC incorrecto) |
| Descripción Técnica Emisores Electrónicos | [TÉC] | 29-may-2026 | DGII | El emisor-receptor **debe exponer** `/fe/recepcion/api/ecf` y `/fe/aprobacioncomercial/api/ecf` (obligatorios) y opcionalmente `/fe/autenticacion/...`; SSL, accesibles desde Internet. | Servicios entrantes. | **No** |
| Formatos XML (e-CF, RFCE, ARECF, ACECF, ANECF) y 15 XSD | [TÉC] | XSD 31-47 v1.0 (16-oct-2025; 33/34 actualizados 01-abr-2026) | DGII | Estructura exacta del documento. | Constructor XML. | **No** (14 de 15 casos fallan; ACECF pasa) |
| Informe Técnico e-CF v1.0 | [TÉC] | 16-oct-2025 | DGII | Representación impresa, QR (Timbre y **Timbre FC en `fc.dgii.gov.do` con 4 parámetros**), código de seguridad. | PDF/QR. | **ERR** (QR FC con host y parámetros incorrectos) |
| Instructivo de Contingencia de FE | [TÉC] | 15-oct-2026 | DGII | Contingencia por conectividad: e-CF offline y envío en ≤72 h con leyenda obligatoria en la RI; imposibilidad de emitir: declarar en OFV y usar serie B ≤15 días. | Modo contingencia. | **Parcial** (reintentos sí; sin plazo 72 h, sin leyenda, sin flujo de serie B declarada) |
| Estándares de Comportamiento Esperado en la Integración | [TÉC] | 06-nov-2026 | DGII | Buenas prácticas de integración (consultas, reintentos, volumen). | Transporte. | **NV** (no evaluado en vivo) |

### 4.2 Tributación general

| Instrumento | Tipo | Fecha | Requisito | Afecta | ¿Cumple? |
|---|---|---|---|---|---|
| Ley 11-92 (Código Tributario) y modificaciones (Ley 253-12) | [LEY] | 1992 / 2012 | ITBIS 18 % general y 16 % reducido; retenciones (art. 309); depreciación por categorías (art. 287). | Motor de impuestos, activos fijos. | **Sí** en tasas base; ver Ley 30-26 |
| **Ley 30-26** (medidas tributarias) | [LEY] + [FUT] | Promulgada 18-jun-2026; Gaceta 19-jun-2026 | Retención ISR por servicios de personas físicas **15 %** (art. 17 que modifica el art. 309) desde **1-jul-2026**; servicios técnicos 2 %→3 % según interpretación DGII; retención a pagos al exterior por software 27 %→15 % (arts. 21-22); nueva categoría de depreciación acelerada (art. 24, art. 287 lit. e num. IX); amnistía transitoria hasta 31-dic-2026; **[FUT] escala ISR asalariados 2027 con exento RD$480.000** y tramo 27 %; ISR 30 % transitorio para empresas con ingresos ≥ RD$1.000 millones (2026-2028); eliminación de anticipos para microempresas desde 2027. **[PC] cifras a confirmar con el texto de la Gaceta Oficial** (el PDF de la DGII tiene OCR defectuoso). | Retenciones, 609, nómina 2027, anticipos. | **No** (nada de la Ley 30-26 está en el código) |
| Norma General 02-05 (agentes de retención ITBIS) y modif. 13-07, 07-09 | [REG] | 2005 | Retención 30 % del ITBIS en servicios profesionales liberales y alquiler de bienes muebles entre sociedades (arts. 1-5); 100 % en comisiones (art. 6). | Retenciones. | **Parcial**: el 30 % entre sociedades no está modelado; la base legal citada para el 100 % a persona física es incorrecta |
| **Norma General 02-2026** | [REG] | 16-sep-2026 | Las sociedades agentes de retención **no efectuarán** las retenciones de la NG 02-05 cuando paguen a una persona jurídica **autorizada como emisora electrónica** y la operación esté amparada en **e-CF**. | Resolución de retenciones en CxP. | **No** |
| Norma General 07-2018 (remisión de informaciones) | [REG] | 9-mar-2018 | Formatos 606, 607, 608, 609 mensuales, a más tardar el día 15. | Reportes. | **Sí en estructura** (sin validación OFV) |
| Guía DGII para nuevos contribuyentes / Presidencia | [AVISO] | 2026 | Quien factura 100 % electrónico **no** remite 607 ni 608 [PC]. | Calendario de obligaciones. | No modelado (riesgo bajo: genera de más, no de menos) |

### 4.3 Seguridad social

| Instrumento | Tipo | Fecha | Requisito | ¿Cumple? |
|---|---|---|---|---|
| Ley 87-01 (SDSS) | [LEY] | 2001 | AFP 2,87 % / 7,10 %; SFS 3,04 % / 7,09 %; SRL ≈1,10 % empleador; INFOTEP 1 % (Ley 116-80). | **Sí** en tasas |
| Resolución TSS 01-2025 | [REG] | Vigente desde 1-feb-2026 | Salario mínimo nacional para topes: **RD$23.223**; tope SFS **RD$232.230**; tope AFP **RD$464.460**; tope SRL **RD$92.892**. | **No** (sembrado RD$10.000) |
| Escala ISR asalariados 2026 (DGII) | [REG] | 2026 | Exento RD$416.220; 15 % hasta 624.329; 20 % hasta 867.123 (+31.216); 25 % (+79.776). | **Sí** |
| Formato SUIR / autodeterminación TSS | [TÉC] | — | Layout oficial del archivo. | **No** (el propio código advierte que el orden de campos no está validado) |

---

## 5. Inventario de módulos

### 5.1 Métricas medidas (2026-12-10)

| Métrica | Valor | Comando |
|---|---|---|
| Módulos de backend (carpetas en `apps/backend/api/src/app`) | 77 | `ls -d */ \| wc -l` |
| Controladores | 134 | `find -name '*.controller.ts'` |
| Entidades TypeORM | 239 | `find -name '*.entity.ts'` |
| Migraciones | 236 (todas aplicadas sin error en PG 16) | `npm run migration:run` |
| Archivos de prueba backend / frontend | 400 / 279 | `find -name '*.spec.ts'` |
| LOC TypeScript backend (sin specs) | ≈222.800 | `wc -l` |
| LOC TypeScript frontend web + POS (sin specs) | ≈108.100 | `wc -l` |
| Rutas declaradas en manifiestos del cliente | ≈170 | `grep path: manifests` |
| Tablas con política RLS (verificado en vivo) | 190 (+31 que heredan, 34 globales, 25 de identidad) | `npm run verify:rls` |

### 5.2 Aplicaciones

| App | Stack | Rol |
|---|---|---|
| `apps/backend/api` | NestJS 11 + Fastify, TypeORM, PostgreSQL 16, Redis/BullMQ | API del ERP |
| `apps/core/client-web` | Angular 20 (zoneless, standalone), Dockview | Portal web |
| `apps/pos` | Angular | Punto de venta independiente |
| `apps/desktop` | Electron 45.2.3 | Envoltorio de escritorio |
| `apps/ai-engine` | Python (Dockerfile propio) | Motor de IA |

### 5.3 Módulos funcionales presentes (verificados por existencia de controlador/servicio/entidades)

CRM/clientes (`customers`, `relationship-map`, `customer-service`), proveedores (`suppliers`), facturación (`invoices`), cotizaciones y ventas (`sales`), compras (`procurement`), inventario y almacenes (`inventory`, `supply-chain`, WMS en cliente), productos/unidades (`units-of-measure`, `price-lists`), CxC (`customers`, `collections`), CxP (`accounts-payable`), bancos/tesorería (`treasury`, `reconciliation`), contabilidad (`accounting`, `journal-entries`, `chart-of-accounts`, `financial-reporting`, `analytical-reporting`, `budgets`, `dimensions`, `consolidation`, `intercompany`, `currencies`), impuestos (`taxes`, `localization`, `compliance`), facturación electrónica (`einvoicing`), nómina (`payroll`), RR.HH. (`hcm`), activos fijos (`fixed-assets`), proyectos (`projects`), manufactura (`manufacturing`), contratos (`contracts`), legal (`legal`), documentos (`documents`, `storage`), reportes/BI/dashboards (`reports`, `bi`, `dashboard`, `overview`), flujos y aprobaciones (`workflows`, `workflow-engine`), usuarios/roles/seguridad (`users`, `roles`, `auth`, `security`, `audit`), multiempresa/SaaS (`organizations`, `saas`, `control-plane`, `payment`), integraciones (`data-transfer`, `inbound-mail`, `extensions`, `push-notifications`, `websockets`), IA (`ai`), POS (`pos`).

> La existencia de un módulo **no** implica que esté completo ni conectado: la auditoría interna del 7-nov-2026 documentó el patrón sistémico «construido pero no conectado» (SP-01). Ver estado por módulo en §6.

---

## 6. Auditoría funcional por módulo

> Fuente combinada: lectura de código en esta auditoría (módulos fiscales y de facturación en profundidad; el resto por muestreo), verificaciones ejecutadas (`verify:invoicing`, `verify:ledger`, `verify:tenancy`, `verify:markets`, `verify:provisioning`), y fichas de la auditoría interna de 7-nov-2026 con su verificación de cierre de 8-nov-2026 (413 hallazgos: 113 resueltos, 15 parciales, **259 pendientes**; 56 de severidad alta pendientes). Los resueltos críticos se muestrearon y se confirmaron (PLT-NOT-01, TES-01, FAC-CMP-01).

| Módulo | Funcionalidades existentes | Faltantes relevantes para RD | Nivel | Integración | Problemas / riesgos | Recomendación |
|---|---|---|---|---|---|---|
| **Facturación (`invoices`)** | Facturas, NC/ND, motor de impuestos de venta, numeración fiscal por rangos (B y E), asiento automático, anulación, listas de precios aplicadas (corregido FAC-PL-01) | e-CF válido (§7); motivos de NC alineados con códigos DGII 1-4 (el código usa 1-3 y el validador admite 1-5) | PARCIAL | Alta (contabilidad, CxC, inventario) | La pieza fiscal que la sustenta no es conforme | Corregir e-CF antes de vender facturación |
| **Facturación electrónica (`einvoicing`)** | Bóveda de certificados (AES-256-GCM), firma XMLDSig RSA-SHA256, token semilla, envío, consulta de estado, TrackIds/idempotencia, outbox de envíos, aprobación comercial (ACECF válido), anulación (ANECF inválido) | RFCE, receptor, ARECF, contingencia conforme, validación XSD | **ERR** | Alta | C-01…C-05 | Fase 1 |
| **POS (`pos`, `apps/pos`)** | Turnos, cobro mixto, tickets, reportes X/Z, anulaciones con supervisor, ventas atómicas e idempotentes | **Emisión de e-CF (E32)**; cobro con tarjeta local (Azul/CardNet) | ERR | Media | C-06 | Integrar POS con el pipeline e-CF |
| **Ventas / cotizaciones (`sales`)** | Cotizaciones, pedidos | — | PARCIAL (auditoría interna: 45/100, NL) | Media | — | — |
| **Compras (`procurement`)** | OC, recepciones, RFQ, cotejo a 3 vías (CMP-01 resuelto), costos de importación | Emisión de E41 válida | PARCIAL | Alta | E41 inválido | — |
| **CxP (`accounts-payable`)** | Facturas de proveedor, ITBIS por línea validado contra tasas vigentes (CMP-02 resuelto), unicidad RNC/NCF (CMP-03 resuelto), atributos fiscales 606 | **Excepción NG 02-2026**; retención 30 % NG 02-05 entre sociedades; recepción de e-CF de proveedores | PARCIAL | Alta | Retenciones desactualizadas | Fase 2 |
| **CxC / cobros (`customers`, `collections`)** | Cobros, aplicación a facturas, rechazo de cobros en moneda distinta (TES-01 resuelto) | Cobros multimoneda reales | PARCIAL | Alta | Multimoneda solo en moneda base | — |
| **Tesorería / bancos (`treasury`, `reconciliation`)** | Cuentas, movimientos, conciliación por importación de extractos | Conexión bancaria directa (no exigible) | PARCIAL | Media | — | — |
| **Contabilidad** | Ver §11 | — | PARCIAL-ALTO | Alta | — | — |
| **Activos fijos (`fixed-assets`)** | Registro, depreciación, categorías fiscales art. 287 (5 %, 25 %, 15 % saldo decreciente), `verify:fixed-assets` en CI | Categoría acelerada Ley 30-26 | PARCIAL | Alta | — | — |
| **Inventario / almacenes** | Existencias, movimientos, valoración, WMS en cliente | — | PARCIAL (interno: 52/100) | Alta | — | — |
| **Nómina (`payroll`) / RR.HH. (`hcm`)** | Motor DO con AFP/SFS/SRL/INFOTEP versionados, escala ISR 2026 correcta, prorrateo, regalía, novedades y autodeterminación TSS | Layout SUIR oficial; IR-3/IR-13; escala 2027 (Ley 30-26). (El salario mínimo cotizable era correcto: errata C-08) | **PARCIAL** | Media | — | Fase 2 |
| **Impuestos / cumplimiento (`taxes`, `localization`, `compliance`)** | Ver §10 | IT-1, IR-17, IR-3, IR-2, 623 | PARCIAL | Media | C-07 | Fase 2 |
| **Reportes / BI / dashboards** | Estados financieros, KPIs (EBITDA corregido IA-B01), comparativos | — | PARCIAL | Media | Interno: 40/100 | — |
| **Usuarios / permisos (`users`, `roles`, `auth`)** | RBAC por inquilino con denegación por defecto (808 handlers según auditoría interna), MFA TOTP, WebAuthn/passkeys, SSO/OIDC, step-up, suplantación auditada | — | **IMP-V** (`verify:auth-contract` OK) | Alta | 1 prueba de gobierno de rutas falla (§12.6) | — |
| **Multiempresa / SaaS (`organizations`, `saas`, `control-plane`, `payment`)** | Inquilinos aislados por RLS, planes y cuotas, alta pagada con Stripe idempotente (`verify:provisioning` OK) | Cobro en pasarelas locales (no exigible para el SaaS) | IMP-V | Alta | Stripe para la suscripción: aceptable | — |
| **Documentos / almacenamiento** | S3 obligatorio fuera de desarrollo, enlaces firmados, validación por bytes de subidas (STO-A/B) | Conservación de e-CF por el plazo legal [PC: plazo exacto a confirmar en Ley 32-23 / Código Tributario] — no hay política de retención verificable | PARCIAL | Media | — | Definir retención |
| **Integraciones / API / extensiones** | API REST, importación/exportación, correo entrante, extensiones firmadas en sandbox `isolated-vm` | Documentación pública OpenAPI para terceros (NV) | PARCIAL | — | Dependencia nativa `isolated-vm` frágil en instalación | — |
| **Manufactura, proyectos, contratos, legal, consolidación, intercompañía** | Presentes | — | PARCIAL / NL según auditoría interna (intercompany 30/100, supply-chain 28/100) | Baja-media | Riesgo de funciones "presentadas como reales" | Ocultar del menú lo no listo |

---

## 7. Auditoría de facturación electrónica (e-CF)

### 7.1 Arquitectura del módulo (lo que está bien hecho)

- Adaptador por régimen (`einvoicing/regimes/do/dgii.adapter.ts`) con fases `build → seal → transmit → checkStatus`, y outbox transaccional de envíos (`einvoicing/services/fiscal-submission.service.ts`): la fila de envío se crea en la misma transacción que la emisión, por lo que **ningún e-NCF asignado queda invisible**.
- **Firma** XMLDSig enveloped, RSA-SHA256, digest SHA-256, C14N inclusiva, `KeyInfo/X509Data` (`ecf-signer.service.ts`), coherente con el instructivo *Firmado de e-CF*. `verify:ecf` comprueba que la firma **verifica criptográficamente** (ejecutado: ✓).
- **Autenticación** semilla → firma → `ValidarSemilla` → bearer token con caché por (inquilino, ambiente) (`dgii-auth.service.ts`).
- **Ambientes** TesteCF / CerteCF / Producción con rutas sobreescribibles por configuración (`dgii-endpoints.ts`, `dgii-config.service.ts`).
- **Idempotencia**: desde el segundo intento consulta TrackIds antes de reenviar (`dgii.adapter.ts`, `adoptExistingTrackId`).
- **Certificados**: cifrado en reposo AES-256-GCM con clave derivada por scrypt; control de vencimiento antes de firmar (`certificate-vault.service.ts`, `dgii.adapter.ts:loadCertificate`).
- **Reloj fiscal** en la zona horaria del emisor (`shared/fiscal-clock.ts`).
- **Aprobación comercial (ACECF)**: el XML generado **valida** contra `ACECF v.1.0.xsd` (único caso conforme).

### 7.2 Prueba de conformidad contra los XSD oficiales (resultado nuevo de esta auditoría)

Procedimiento: `evidencias/xsd/reproducir.sh` (genera con el constructor real y valida con `xmllint`). Resultado íntegro: `evidencias/xsd/resultado-validacion.txt`. XML generados: `evidencias/xsd/xml/`.

| Documento | XSD | Resultado | Errores principales (además de la firma, que se añade después) |
|---|---|---|---|
| E31 Crédito Fiscal (4 variantes: contado, crédito, descuento, USD) | e-CF 31 | **FALLA** | `IndicadorEnvioDiferido=0` no admitido (solo `1`); `CorreoEmisor` en `InformacionesAdicionales`; `PaginaNo` fuera de `Pagina`; con descuento: `SubDescuentoPorcentaje` vacío |
| E32 Consumo | e-CF 32 | **FALLA** | `FechaVencimientoSecuencia` no permitido en E32; `InformacionesAdicionales` mal ubicado; paginación |
| E33 Nota de Débito | e-CF 33 | **FALLA** | `IndicadorEnvioDiferido`; `CorreoEmisor`; paginación |
| E34 Nota de Crédito | e-CF 34 | **FALLA** | Falta `IndicadorNotaCredito` obligatorio; `FechaVencimientoSecuencia` no permitido |
| E41 Compras | e-CF 41 | **FALLA** | Estructura distinta (sin `IndicadorEnvioDiferido`; ítems requieren bloque `Retencion`) |
| E43 Gastos Menores | e-CF 43 | **FALLA** | Estructura distinta de `IdDoc` |
| E44 Regímenes Especiales | e-CF 44 | **FALLA** | `IndicadorMontoGravado` no admitido en E44 |
| E45 Gubernamental | e-CF 45 | **FALLA** | `IndicadorEnvioDiferido`; `CorreoEmisor` |
| E46 Exportaciones | e-CF 46 | **FALLA** | `IndicadorMontoGravado` no admitido; `InformacionesAdicionales` exige datos de exportación |
| E47 Pagos al Exterior | e-CF 47 | **FALLA** | Estructura distinta (`Retencion` en ítems) |
| ANECF Anulación | ANECF | **FALLA** | Raíz `Anulacion` en lugar de `Encabezado` + `DetalleAnulacion`; campos con otros nombres (`RNC` vs `RncEmisor`) |
| ACECF Aprobación Comercial | ACECF | **VALIDA** | — |

Observaciones:

1. El constructor es **único para los 10 tipos** (`ecf-xml-builder.service.ts`), pero los XSD de 41, 43, 44, 46 y 47 tienen secuencias distintas. No puede ser conforme sin variantes por tipo.
2. El propio comentario del validador declara la decisión de **no** validar contra XSD (`ecf-validator.service.ts:47-53`) "porque se desactualiza"; el resultado es que el producto firma y envía documentos que la DGII rechazará por estructura.
3. **Defectos en XSD oficiales** detectados (dato útil para el equipo, no imputable al producto): `e-CF 31 v.1.0.xsd:476` declara el tipo `" IndicadorServicioTodoIncluidoType"` con espacio inicial, y `ACECF v.1.0.xsd` usa grupos no capturantes `(?:` no válidos en XSD; libxml2 no los compila. Un validador XSD en producción debe tolerar o corregir esto de forma controlada.

### 7.3 Evaluación por requisito del ciclo e-CF

| Requisito | Estado | Evidencia | Deficiencia |
|---|---|---|---|
| Tipos de e-CF 31-47 | Catálogo **IMP**; XML **ERR** | `markets/do/documents.ts:7-30`; §7.2 | Ningún tipo válido |
| Estructura XML / XSD | **ERR** | §7.2 | C-01, C-02 |
| Validación previa | PARCIAL | `ecf-validator.service.ts` | Reglas de negocio útiles, pero **contradicen el XSD** (exige `FechaVencimientoSecuencia` a todos; provincia 2 díg., municipio 4 díg.) |
| Firma digital | **IMP-V** | `ecf-signer.service.ts`; `verify:ecf` ✓ | Sin prueba con certificado real de prestador acreditado |
| Certificados digitales (gestión) | IMP-SP | `certificate-vault.service.ts`, `signing-certificate.service.ts` | Clave maestra única por despliegue (`SIGNING_CERT_ENCRYPTION_KEY`); sin HSM/KMS |
| Autenticación con la DGII | IMP-SP | `dgii-auth.service.ts` | Caché en memoria del proceso (no compartida entre réplicas) |
| Envío a Recepción | IMP-SP | `dgii-transport.service.ts:56-100` | Nombre de archivo `eNCF.xml` (estándar DGII: `RNC+eNCF.xml`) |
| **Recepción FC / RFCE** | **ERR/NO** | `dgii-endpoints.ts:52`; `dgii-transport.service.ts:46,65` | Host `ecf.dgii.gov.do` (oficial: `fc.dgii.gov.do`); envía e-CF completo en vez de RFCE; ignora umbral RD$250.000 |
| Track ID y consulta de estado | IMP-SP | `queryStatus`, `queryTrackIds` | — |
| Consulta RFCE (`consultarfce`) | NO | — | — |
| Aprobación comercial (envío) | IMP-V (XSD) | `dgii-document-events.service.ts:142`; ACECF valida | — |
| **Acuse de recibo (ARECF)** | **NO** | `grep ARECF` sin implementación | NG 01-2020 |
| **Servicios de receptor** (`/fe/recepcion`, `/fe/aprobacioncomercial`, `/fe/autenticacion`) | **NO** | Controladores de `einvoicing` sin rutas de recepción | Obligatorio según *Descripción Técnica Emisores* |
| NC/ND electrónicas | ERR | §7.2 (E33/E34) | `IndicadorNotaCredito`; códigos de modificación |
| Anulación de rangos (ANECF) | **ERR** | `dgii-event-xml.builder.ts:96-120` | C-05 |
| Representación impresa | PARCIAL | `invoice-renderer` + QR | QR de FC con host y parámetros incorrectos (`dgii.adapter.ts:303`; oficial `https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RncEmisor&ENCF&MontoTotal&CodigoSeguridad`); sin leyenda de contingencia |
| Código QR (factura ordinaria) | IMP-SP | `dgii.adapter.ts:timbreUrl` | Parámetros conforme al Informe Técnico para E31 |
| Código de seguridad | IMP-SP [PC] | `ecf-signer.service.ts:securityCode` | Toma los 6 primeros caracteres del `SignatureValue`; la DGII lo describe como "seis dígitos del hash del SignatureValue": confirmar interpretación en certificación |
| Contingencia | PARCIAL | `dgii.adapter.ts:contingency` | Reintenta, pero sin control de plazo de 72 h, sin leyenda obligatoria, sin flujo de declaración en OFV ni uso controlado de serie B ≤15 días |
| Reintentos y manejo de errores | IMP-SP | Outbox + 4xx = rechazo, 5xx/timeout = contingencia | Bien diseñado |
| Almacenamiento y conservación | PARCIAL | XML firmado persistido en envíos | Sin política de retención/archivo demostrable |
| Integridad / trazabilidad / auditoría | IMP-SP | `fiscal_submissions`, `fiscal_document_events`, `audit_logs` | — |
| Ambientes pruebas/producción | IMP-SP | `dgii-endpoints.ts:43-46` | FC con host erróneo en los tres |
| Actualización de catálogos | PARCIAL | `dgii-catalogues.ts` en código | Catálogos de provincia/municipio incompatibles con XSD; actualizaciones requieren release |
| Conformidad interna declarada | **Contradicción** | `verify:ecf` → «CONFORME AL FORMATO DE LA DGII» | C-10 |

---

## 8. Evaluación como emisor electrónico

**Pregunta:** ¿puede una empresa dominicana usar Virtex como su sistema emisor de e-CF?

**Respuesta: No, hoy.** El proceso oficial (*Proceso de Certificación para ser Emisor Electrónico*, 19/08/2025, en `docs/fiscal/.../03-certificacion-emisores/`) exige superar un set de pruebas en el que la DGII recibe e-CF de cada tipo que el contribuyente emitirá, RFCE, aprobaciones comerciales y la verificación de los servicios de receptor publicados por el contribuyente. Con el estado actual:

| Etapa de certificación | Estado de Virtex | Bloqueante |
|---|---|---|
| Solicitud (formulario FI-GDF-016) y usuario administrador | Trámite del contribuyente; no depende del software | — |
| Certificado digital de persona física/jurídica de prestador acreditado | Soportado (carga y custodia) | — |
| Set de pruebas de e-CF por tipo | Rechazo esperado por estructura (§7.2) | **Sí** (C-01, C-02) |
| Set de pruebas de Factura de Consumo < RD$250.000 (RFCE) | No existe RFCE; host incorrecto | **Sí** (C-03) |
| Simulación / validación de servicios de receptor (URL publicadas) | No existen | **Sí** (C-04) |
| Aprobación comercial | ACECF conforme | No |
| Representación impresa (revisión de RI) | QR de FC incorrecto; sin leyenda de contingencia | **Sí** (parcial) |
| Declaración de URLs del emisor-receptor en OFV | No hay qué declarar | **Sí** |

**Requisitos faltantes para un uso legítimo como sistema emisor** (técnicos y operativos): (1) constructor e-CF por tipo validado contra XSD con prueba automatizada en CI; (2) catálogos de provincia/municipio de 6 dígitos; (3) RFCE + enrutamiento por umbral + host `fc.dgii.gov.do`; (4) servicios públicos de receptor (recepción, aprobación comercial, autenticación) con TLS, accesibles desde Internet, insensibles a mayúsculas; (5) ARECF; (6) ANECF conforme; (7) contingencia conforme al Instructivo (72 h, leyenda, serie B declarada ≤15 días); (8) e-CF desde el POS; (9) RI conforme a *Modelos ilustrativos*; (10) ejecución completa del set de pruebas en TesteCF y CerteCF con certificado real; (11) procedimiento operativo de soporte y monitoreo de envíos.

**Nota de mercado (hecho, no requisito):** la DGII ofrece un **Facturador Gratuito** y certificados digitales gratuitos para usarlo (Avisos 15-25 y 19-25). Para micro y pequeñas empresas, el umbral de valor que debe ofrecer un software comercial está por encima de "emitir e-CF".

---

## 9. Evaluación como proveedor de servicios de facturación electrónica (PSFE)

**Distinción esencial:** un **emisor electrónico** es el contribuyente autorizado a emitir sus propios e-CF (con software propio o de terceros). Un **Proveedor de Servicios de Facturación Electrónica** es un **emisor electrónico autorizado por la DGII para comercializar servicios de facturación electrónica a terceros**, sujeto a autorización y certificación específicas (Norma General 10-21; Decreto 587-24 [PC: arts. 21 y 31]; trámite *TRA-Facturación-Proveedor-Servicios-FE* y formulario FI-GDF-017, en `06-proveedores/` y `08-formularios/`). La DGII reporta cerca de 195-200 PSFE autorizados (nota de prensa oficial).

| Requisito PSFE | Naturaleza | Estado | Evidencia |
|---|---|---|---|
| Ser emisor electrónico autorizado (la empresa que comercializa Virtex) | Legal | **No consta** | — |
| Solicitud y autorización DGII como PSFE (FI-GDF-017), set de pruebas de proveedor, certificación | Legal | **No consta** | — |
| Software que permita elaborar, emitir, consultar y usar e-CF conforme | Técnico | **No** (§7) | — |
| Emisión **en nombre de múltiples contribuyentes** con delegación de roles (Instructivo de Delegaciones de Roles) | Técnico-operativo | PARCIAL: multi-inquilino con certificado por inquilino; sin flujo de delegación DGII | `signing-certificate.entity.ts` |
| Servicios de receptor multi-contribuyente (una URL por contribuyente bajo el estándar) | Técnico | **No** | — |
| Disponibilidad, continuidad, respaldo y recuperación demostrables | Operativo (buena práctica exigible en certificación [PC]) | **No** (sin respaldos probados, sin métricas ni alertas) | §12.6 |
| Seguridad de custodia de certificados de terceros | Técnico | PARCIAL (AES-GCM con clave única de despliegue; sin HSM/KMS, sin rotación demostrada) | `certificate-vault.service.ts` |
| Soporte, mesa de ayuda, SLA, gestión de incidentes con la DGII | Operativo | **No consta** | — |
| Conservación y entrega de e-CF/RI a clientes y a la DGII | Técnico-legal | PARCIAL | — |

**Conclusión:** Virtex **no puede operar ni anunciarse como PSFE**. Esto no es solo un problema técnico: **ninguna corrección de código sustituye la autorización de la DGII**. La ruta realista es: (1) certificar primero a un cliente piloto como emisor con Virtex; (2) certificar a la propia empresa como emisor; (3) solo después iniciar el trámite de PSFE con la infraestructura operativa exigible.

---

## 10. Auditoría fiscal dominicana

### 10.1 Identificación de contribuyentes

| Requisito | Estado | Evidencia |
|---|---|---|
| RNC 9 dígitos con dígito verificador | IMP-V | `markets/do/identity.ts`, `verify:fiscal-identity` ✓ |
| Cédula 11 dígitos con Luhn | IMP-V | ídem |
| Pasaporte / identificador extranjero (E46/E47, 607 tipo 3) | IMP-SP | `formats.ts:identificationType`; builder `IdentificadorExtranjero` |
| Tipos de contribuyente (persona física/jurídica, régimen, gobierno) | PARCIAL | `taxes.ts` (`payers/payees`); sin clasificación DGII (Grandes Nacionales/Locales/Medianos/Pequeños/Micro) para calendario e-CF |
| Condición de **emisor electrónico** del proveedor (necesaria para NG 02-2026) | **NO** | — |

### 10.2 Impuestos

| Impuesto / tratamiento | Estado | Evidencia | Deficiencia | Norma |
|---|---|---|---|---|
| ITBIS 18 % | IMP-V | `markets/do/taxes.ts`; `statutory_tax_rates` con vigencia | — | Ley 253-12 |
| ITBIS 16 % (tasa reducida) | IMP-V | ídem | — | Ley 253-12 |
| Exento vs. tasa cero (exportación con derecho a deducción) | IMP-V (cálculo) | `ecf-xml-builder.service.ts:computeBuckets` | Distinción correcta en cálculo; XML no válido | Código Tributario |
| Redondeo | IMP-V | `common/money.ts` (minor units, half away from zero) | Duplicado `round2` con `Number.EPSILON` en `markets/do/returns/formats.ts` (la propia doc. de `money.ts` lo declara inerte) | — |
| ITBIS sobre ISC (selectivo) | IMP-SP | builder: ITBIS sobre (monto + ISC) | Confirmar por producto (alcoholes/tabacos) [PC] | Ley 11-92 Título IV |
| Propina legal 10 % | IMP-SP | `serviceChargeRate: 0.1` | — | Ley 16-92 art. 228 |
| Retención ITBIS 100 % servicios de persona física | IMP-SP | `taxes.ts:17` | Base legal citada (NG 02-05 art. 2) **no corresponde**: el art. 2 define servicios profesionales liberales entre sociedades. Corregir cita [PC: base reglamentaria exacta] | — |
| Retención ITBIS 30 % servicios profesionales / alquiler entre sociedades | **NO** | — | No modelado | NG 02-05 arts. 1-5 |
| **Excepción NG 02-2026** (no retener a PJ emisora electrónica con e-CF) | **NO** | — | Se retendría de más a proveedores e-CF | NG 02-2026 |
| Retención ITBIS 30 % del Estado | IMP-SP | `taxes.ts` | — | NG 07-09 |
| Retención ISR por servicios de persona física | **ERR** | `taxes.ts:40` (10 %, `effectiveTo: null`) | **15 % desde 1-jul-2026** | Ley 30-26 art. 17 [PC] |
| Retención ISR 5 % del Estado | IMP-SP | `taxes.ts` | — | Ley 11-92 art. 309 |
| Retención ISR pagos al exterior (609) | PARCIAL | `foreign-609.ts` | Reducción a 15 % por licencias de software (Ley 30-26) no modelada | Ley 30-26 arts. 21-22 [PC] |
| Retenciones de dividendos, alquileres a PF, intereses, premios, otras rentas (IR-17) | **NO** | — | No hay IR-17 | Ley 11-92 arts. 308-309 |
| ISR personas jurídicas (27 %; 30 % transitorio ≥ RD$1.000 MM) | **NO** (no hay IR-2) | — | — | Ley 30-26 |
| Anticipos de ISR | **NO** | — | — | Ley 11-92 art. 314 |
| Impuesto sobre los Activos | **NO** | — | — | Ley 557-05 |
| Impuesto Selectivo al Consumo | PARCIAL | `exciseAmount` en líneas, cuenta contable | Sin tablas de tasas ad-valorem/específicas | Ley 11-92 Título IV |
| Régimen Simplificado de Tributación (RST) | **NO** | — | No modelado | Decreto 265-19 [PC] |
| Operaciones con proveedores informales (E41/B11) | ERR | E41 inválido | — | NG 05-19 |
| Notas de crédito/débito (fiscal) | PARCIAL | 606 empareja NC con NCF modificado (`purchases-606.ts`) | XML E33/E34 inválido | NG 06-18 |
| Ajustes por inflación | IMP (`verify:inflation-adjustment` en CI) | — | Aplicabilidad en RD limitada a activos (art. 327) [PC] | Ley 11-92 |

### 10.3 Formularios y formatos

| Formulario | Genera datos | Calcula | Exporta estructura | Catálogos vigentes | Valida antes | Actualización normativa | Pruebas con estructura oficial | Estado |
|---|---|---|---|---|---|---|---|---|
| **606** Compras | Sí | Sí (ITBIS por adelantar, proporcionalidad, costo) | TXT 23 campos + cabecera `606\|RNC\|AAAAMM\|n` | Sí (tipo de bienes/servicios, forma de pago, retención ISR) | **Sí**: rechaza sin RNC válido, NC sin NCF modificado, compras sin clasificar | No incluye efecto NG 02-2026 | Pruebas unitarias contra el layout; **sin** pre-validación oficial | **IMP-SP** |
| **607** Ventas | Sí | Sí | TXT 23 campos (coincide con instructivo oficial) | Sí | Parcial | Emisores 100 % electrónicos no deben remitirlo [PC] | Pruebas unitarias | **IMP-SP** |
| **608** Anulados | Sí | — | TXT | Códigos de anulación | Parcial | — | Pruebas unitarias | **IMP-SP** |
| **609** Pagos al exterior | Sí | Sí | TXT | Parcial | Parcial | Sin Ley 30-26 | Pruebas unitarias | **PARCIAL** |
| **623** Retenciones del Estado | No | — | — | — | — | — | — | **NO** |
| **IT-1** ITBIS | No (se declaran obligaciones, no se genera) | Los datos existen en 606/607 y libros | — | — | — | — | — | **NO** (declarado en `markets/do/returns.ts:15`) |
| **IR-17** Retenciones | No | — | — | — | — | — | — | **NO** (ídem) |
| **IR-3** Retenciones asalariados | No | Nómina calcula ISR | — | — | — | — | — | **NO** (ídem) |
| **IR-1 / IR-2** Anual PF / sociedades | No | — | — | — | — | — | — | **NO** |
| **IR-18** | No | — | — | — | — | — | — | **NO** |
| Anticipos / Activos | No | — | — | — | — | — | — | **NO** |
| **TSS (SUIR) autodeterminación / novedades** | Sí | Sí (con tope erróneo) | TXT propio | — | — | — | El código advierte que el layout no está validado contra la TSS (`social-security.ts:15-19`) | **ERR** |

> **Advertencia:** que el sistema produzca un TXT no significa que la OFV lo acepte. Ningún archivo generado por Virtex consta como aceptado por la DGII o la TSS.

---

## 11. Auditoría contable

| Área | Estado | Evidencia | Observaciones |
|---|---|---|---|
| Plan de cuentas por país (DO) | IMP-V | `localization/fiscal/coa-builder.ts`; `verify:markets` ✓ (19 mercados) | Plan genérico de 57 cuentas en mercados no DO; DO con cuentas fiscales específicas (ITBIS, TSS, propina, selectivo) |
| Configuración contable | IMP-SP | `accounting`, `markets/do/accounting.ts` | — |
| Asientos automáticos desde facturación | IMP-V | `invoice-posting.service.ts`; `verify:invoicing` ✓ («un inquilino nuevo emite, contabiliza y acredita correctamente») | — |
| Partida doble en unidades menores, sin tolerancia | IMP-V | `common/money.ts`; `verify:journal-api` en CI | Diseño correcto |
| Diario / Mayor / Balanza | IMP-V | `financial-reporting`; prueba de carga interna sobre trial-balance | — |
| Estado de resultados / Balance general | IMP-SP | `financial-reporting.service.ts` | Comparativos existían sin conectar (SP-01), corregido parcialmente |
| Flujo de efectivo | IMP-SP | `cash-flow-statement.spec.ts` | — |
| CxC / CxP | IMP-V parcial | §6 | Multimoneda real limitada |
| Conciliación bancaria | IMP-SP | `reconciliation` | Por importación |
| Activos fijos y depreciación | IMP-V | `verify:fixed-assets` en CI; categorías art. 287 | Falta categoría acelerada Ley 30-26 |
| Inventario y valoración / costos | PARCIAL | `inventory` | Auditoría interna: 52/100 |
| Cierre contable y períodos | IMP-V | `verify:ledger` ✓ («una empresa nueva lleva, reorganiza y cierra sus libros»), revaluación cambiaria a tasa de cierre ✓ | FINB-01 corregido y verificado en esta ejecución |
| Ajustes y reclasificaciones | IMP-SP | `journal-entries` | — |
| Integración contabilidad ↔ facturación | IMP-V | `verify:invoicing` | — |
| Integración contabilidad ↔ impuestos | PARCIAL | Cuentas de ITBIS/retenciones identificables (`invoice-posting.service.ts:137`) | No hay IT-1/IR-17 que se alimenten de ellas |
| Trazabilidad y auditoría de cambios | IMP-SP | `audit_logs` transaccional | Auditoría interna: sin índice compuesto ni retención; lecturas generan filas (PLT-AUD-04) |
| Consolidación | PARCIAL | FINB-30 corregido (eliminación inversión-patrimonio) | Bloqueado por plan en la auditoría interna; no verificado aquí |

**Valoración:** la contabilidad es **la parte funcional más sólida** del producto para RD; las verificaciones ejecutadas contra base real pasan. Su límite está en la integración con las **declaraciones** (no genera IT-1/IR-17/IR-2) y en la multimoneda operativa.

---

## 12. Auditoría técnica

### 12.1 Arquitectura

- **Monolito modular** NestJS (decisión registrada en `docs/arquitectura/adr/0003-monolito-modular.md`) con un **paquete por mercado** (`markets/<país>/{taxes,documents,identity,returns,payroll,accounting,einvoicing}.ts`) bajo contratos comunes (`markets/contracts/*`). Es un diseño adecuado para un ERP multi-país: el país es datos y adaptadores, no ramas `if` dispersas.
- **Reglas fiscales con vigencia** (`statutory_tax_rates`, `effectiveFrom/effectiveTo`, `legal_basis`), introducidas tras SP-03. Correcto en diseño; **la desactualización detectada (C-07; C-08 resultó falso positivo) no es de arquitectura sino de mantenimiento de contenido normativo**, que es justo lo que este diseño debería facilitar.
- **Outbox** para efectos externos (envíos fiscales, correo) e **interruptor de efectos externos** (`config/external-effects`).
- Debilidades: la auditoría interna midió **1.237 violaciones de fronteras de módulo, 14 ciclos y 108 transacciones que cruzan módulos**, y dos motores de flujo con aprobaciones solapadas (`workflows` y `workflow-engine`). La caché de tokens DGII es en memoria de proceso (no compartida entre réplicas).
- Un único constructor e-CF para 10 tipos con esquemas distintos es un **error de diseño del dominio**, no solo de implementación.

### 12.2 Calidad del código

- TypeScript estricto, comentarios de diseño extensos que explican el *porqué*, utilidades centralizadas (dinero en unidades menores, reloj fiscal, mensajes localizados por clave), validaciones de DTO, errores de dominio localizados.
- Puertas de calidad automatizadas propias (más de 40 `verify:*` y `check:*`), `ESTANDAR_DE_INGENIERIA.md` con la regla y la puerta que la sostiene.
- Deuda: duplicaciones de redondeo (`formats.ts:round2`), comentarios que **afirman estados no verificados** ("already in production", "CONFORME AL FORMATO DE LA DGII"), mezcla de inglés y español en identificadores y mensajes de log.
- Volumen alto por desarrollador; riesgo de mantenimiento por amplitud (77 módulos, 19 mercados) frente a profundidad en el mercado objetivo.

### 12.3 Base de datos

| Aspecto | Estado | Evidencia |
|---|---|---|
| Migraciones reproducibles desde cero | IMP-V | 236 migraciones aplicadas en PG 16 sin error (2026-12-10) |
| Deriva esquema ↔ entidades | IMP-V | `npm run check:schema-drift` → EXIT 0 |
| **Identidad de migraciones** | **ERR** | `npm run verify:migration-identities` → *timestamp 1789300000000 compartido por `PasskeyMetadata.ts` y `SameTenantReferences.ts`* (introducido por el merge `11a739e8`); es la primera falla del CI de `main` |
| Integridad referencial, índices únicos parciales por inquilino | IMP-SP | Migraciones `PerTenantUniqueKeys`, claves normalizadas RNC/NCF |
| RLS por inquilino | **IMP-V** | `verify:rls` ✓: 190 tablas con política, 31 heredadas, 34 globales por diseño, 25 de identidad; `verify:tenancy` ✓; el arranque en producción se niega a correr como superusuario (auditoría interna) |
| Transacciones y concurrencia | IMP-V (interno) | 20 operaciones concurrentes sin sobreventa ni doble cobro (auditoría interna) |
| Rendimiento de consultas | PARCIAL | Búsqueda con `ILIKE` sin índice trigram; `audit_logs` sin índice compuesto ni retención (auditoría interna) |
| Copias de seguridad y recuperación | **NO verificable / no evidenciado** | No hay procedimiento de respaldo con restauración probada en el repositorio |

### 12.4 Rendimiento y escalabilidad

- Evidencia disponible: prueba de carga ligera interna (300 peticiones por endpoint, concurrencia 10, 1 proceso): p95 entre 57 y 149 ms, 0 errores, ~540 MB RSS. **No es evidencia de escalabilidad** (volúmenes mínimos; 160 asientos en toda la base).
- Procesamiento asíncrono con BullMQ (correo, envíos); importación **síncrona** hasta 5.000 filas (insuficiente para migrar un cliente mediano, según auditoría interna).
- Multi-tenancy en base compartida con RLS: adecuado para miles de PYMES; para grandes contribuyentes con alto volumen de e-CF (cientos de miles/mes) no hay evidencia de throughput de firma/envío, colas dedicadas por inquilino, ni particionamiento.
- Sin balanceo/autoescalado/IaC en el repositorio (no hay Dockerfile de la API ni manifiestos de despliegue; despliegue documentado manualmente en `docs/DEPLOYMENT.md` y Render).
- **Calificación de rendimiento: No verificable** con la evidencia existente.

### 12.5 APIs e integraciones

- API REST con DTO validados, permisos por ruta con denegación por defecto, idempotencia en operaciones críticas (`Idempotency-Key`), errores localizados.
- Integración DGII: ver §7 (no conforme). Integración TSS: archivo no validado. Integración bancaria: por archivo. Pasarelas locales (Azul/CardNet): no existen. Stripe: solo para la suscripción SaaS.
- Especificación OpenAPI pública para integradores: **NV**.

### 12.6 DevOps, CI/CD y operaciones

| Aspecto | Estado | Evidencia |
|---|---|---|
| CI | IMP con **estado actual rojo** | `.github/workflows/ci.yml` (703 líneas, PG16+Redis reales, 40+ puertas). GitHub Actions: últimos runs de `CI` en `main` → **failure** (commit `11a739e8`, 2026-12-09). Paso fallido inicial: `verify:migration-identities`; también `verify:dependency-advisories`; el resto de pasos dependientes no se ejecutan. CodeQL también en *failure*. |
| Historial | Riesgo | La auditoría interna (7-nov) ya registró `main` en rojo desde 2026-10-13 con fusiones continuas |
| Pruebas backend (esta auditoría, con BD real) | **5.229 / 5.241 pasan**; 401/403 suites | `jest --json`: 11 fallos en `extensions/services/sandbox.service.spec.ts` **atribuibles al entorno** (módulo nativo `isolated-vm` no compilado por `--ignore-scripts`); **1 fallo real**: `security/guards/route-authorisation.spec.ts` (justificación de `@AuthenticatedOnly` en `users.controller.ts` no cumple la regla) |
| Verificaciones ejecutadas con BD real | **Todas OK** | `check:schema-drift`, `verify:rls`, `verify:tenancy`, `verify:boot`, `verify:auth-contract`, `verify:invoicing`, `verify:ledger`, `verify:markets`, `verify:fiscal-identity`, `verify:provisioning`, `verify:ecf` (este último no valida XSD: C-10) |
| CD / despliegue automatizado | **NO** | Sin pipeline de despliegue de API/web; solo release de escritorio (`desktop-release.yml`) |
| Contenedores / IaC | NO (API/web) | Solo `apps/ai-engine/Dockerfile` |
| Ambientes dev/test/prod | PARCIAL | Validación estricta de entorno (`config/env.validation.ts`); no hay staging definido (`NODE_ENV=staging` es rechazado) |
| Monitoreo, métricas, alertas | **NO** utilizable | Logs con correlación; `/metrics` construido pero no conectado (auditoría interna) |
| Backups / DR | **NO evidenciado** | — |
| Gestión de incidentes / rollback | **NO evidenciado** | Sin versionado de releases de API |
| Cadena de suministro | IMP | Puerta de avisos de dependencias, acciones fijadas por SHA, Dependabot, CodeQL |

---

## 13. Auditoría de seguridad

> **Advertencia:** evaluación de diseño y código más verificaciones automatizadas del propio proyecto ejecutadas en esta auditoría. **No se realizó prueba de penetración**. No se declara el sistema "seguro".

| Control (OWASP ASVS / Top 10) | Estado | Evidencia |
|---|---|---|
| Autenticación | Fuerte | Argon2, MFA TOTP, WebAuthn/passkeys, SSO/OIDC, recuperación de cuenta, bloqueo por intentos (`auth/services/*`); `verify:auth-contract` ✓ (cookies httpOnly, CSRF exigido y rotado, rotación de refresh, step-up, paridad de respuestas, revocación inmediata) |
| Autorización / RBAC | Fuerte | Guard único con denegación por defecto (`security/guards`); prueba de gobierno de rutas (1 fallo menor, §12.6) |
| Aislamiento entre empresas | **Verificado** | RLS en 190 tablas + `organizationId`; `verify:rls` y `verify:tenancy` ✓ |
| Protección de información fiscal | Bueno | Certificados cifrados AES-256-GCM (scrypt); permisos específicos (`payroll:view` para archivos TSS) |
| Cifrado en tránsito | Configuración | HSTS en `serve.json`; TLS depende del proxy (no verificable) |
| Cifrado en reposo | PARCIAL | Secretos y certificados cifrados por aplicación; cifrado de disco/BD depende del proveedor (NV) |
| Gestión de secretos | Bueno en arranque | Producción exige todos los secretos; sin KMS/HSM; clave maestra única de certificados por despliegue |
| CSRF | Fuerte | Doble envío con cookie `__Host-` |
| XSS | Bueno (diseño) | CSP declarada (`serve.json`, `@fastify/helmet` en `main.ts:176`); Angular escapa por defecto; servicio de archivos inerte (STO-B) |
| Inyección SQL | Bueno (diseño) | TypeORM parametrizado; consultas crudas con parámetros (`$1`) en los puntos revisados; no se auditaron las 222 k líneas |
| Sesiones | Fuerte | Registro de sesiones, revocación, rotación |
| Contraseñas | Bueno | Política mínima de 12 caracteres en semilla; Argon2 |
| Registro y auditoría | PARCIAL | `audit_logs` transaccional; retención e índices pendientes |
| Abuso / rate limiting | IMP | Throttler por principal (`shared/rate-limit/principal-throttler.guard.ts`), reCAPTCHA v3, guardia anti-abuso SMS |
| Seguridad de archivos | Bueno | Validación por bytes, S3 privado con enlaces firmados (PLT-STO-01..04) |
| SSRF en push | Corregido | `push-endpoint.ts` (lista de servicios permitidos), PLT-NOT-01 |
| Dependencias vulnerables | **2 altas, 49 moderadas** (producción) | `npm audit --omit=dev`: `unzipper` (*Zip Slip*) vía `exceljs`; la puerta `verify:dependency-advisories` falla en el CI actual |
| Escritorio (Electron) | Bueno | Versión fijada 45.2.3, política de seguridad con pruebas |

Clasificación de vulnerabilidades identificadas (sin pentest):

| Sev. | Hallazgo |
|---|---|
| Alta | `unzipper` vulnerable a Zip Slip vía `exceljs` (importaciones de archivos) — mitigación: actualizar o aislar el uso |
| Media | Clave única de cifrado de certificados de todos los inquilinos (`SIGNING_CERT_ENCRYPTION_KEY`) sin KMS ni rotación demostrada: compromiso de la clave + BD = todos los certificados de firma de clientes |
| Media | CI de seguridad (CodeQL, avisos de dependencias) en rojo en `main`: las alertas nuevas no bloquean fusiones en la práctica |
| Baja | `push-notifications.controller.ts:35` borra cualquier suscripción con el mismo `endpoint` antes de reasignarla (requiere conocer la URL de push de otro usuario) |
| Baja | `audit_logs` sin retención: crecimiento ilimitado (disponibilidad) |

---

## 14. Preparación para el mercado dominicano y evaluación comercial

### 14.1 Adaptación al mercado

| Aspecto | Estado |
|---|---|
| Moneda DOP, tasas BCRD | IMP (feed oficial no conectado: `officialExchangeRates.feed: null`) |
| Formatos de fecha/número, idioma español | IMP (i18n con catálogos y verificación; formato regional) |
| RNC / cédula | IMP-V |
| Tipos de contribuyente y clasificación DGII (segmento para calendario e-CF) | PARCIAL / NO |
| Sucursales / establecimientos | PARCIAL (no se verificó vinculación de rangos e-NCF por sucursal) |
| Secuencias fiscales | IMP (rangos con vencimiento, anulación) — e-CF no conforme |
| Reportes financieros | IMP |
| Facturación electrónica / integración DGII | **NO conforme** |
| Nómina TSS | ERR |
| Onboarding / alta | IMP-V (`verify:provisioning`: un alta pagada produce un inquilino operativo; idempotente) |
| Gestión SaaS: planes, cuotas, licencias, multiempresa | IMP-V |
| Soporte técnico, SLA, documentación de usuario | **No evidenciado** (artículos de ayuda de IA en `ai/help/articles`) |
| Pasarelas de pago locales para el negocio del cliente | NO |

### 14.2 ¿Puede comercializarse como…?

| Categoría | ¿Apto hoy? | Justificación |
|---|---|---|
| 1. Software de facturación | **No** | Desde el 15-nov-2026 todo contribuyente está obligado a e-CF; el producto emite B (POS) y e-CF no conformes. Vender "facturación" hoy expone al cliente a las infracciones del art. 26 de la Ley 32-23. |
| 2. Sistema administrativo (compras, inventario, CxC/CxP, tesorería) | **Con limitaciones, en piloto acompañado** | Funciona y está verificado en flujos centrales, siempre que la emisión fiscal de ventas se haga con otro medio autorizado (Facturador Gratuito o PSFE) y se registre aquí. |
| 3. Sistema contable | **Con limitaciones, en piloto acompañado** | Núcleo contable verificado; sin IT-1/IR-17/IR-2; retenciones desactualizadas. Debe comercializarse como "contabilidad y libros", no como "cumplimiento tributario". |
| 4. ERP | **No** | Un ERP dominicano sin facturación conforme ni nómina correcta no cumple la promesa de la categoría. |
| 5. Software de facturación electrónica | **No** | §7-§8. |
| 6. Plataforma SaaS empresarial | **No para producción** | Falta operación: respaldo probado, observabilidad, CD, CI verde. |
| 7. Proveedor de servicios de facturación electrónica | **No** | §9. Además requiere autorización legal. |

### 14.3 Afirmaciones comerciales

| Legítimas hoy | **No deben usarse** hasta cumplir los requisitos |
|---|---|
| "Contabilidad de partida doble multi-empresa con aislamiento de datos verificado" | "Facturación electrónica e-CF lista / certificada por la DGII" |
| "Plan de cuentas, impuestos y activos fijos adaptados a RD (configuración inicial que su contador confirma)" | "Cumple con la Ley 32-23" / "Cumple con todas las exigencias de la DGII" |
| "Genera los formatos 606, 607, 608 y 609 para su revisión antes de enviarlos por la OFV" | "Declaraciones IT-1, IR-17, IR-2 automáticas" |
| "Autenticación con MFA, passkeys y SSO" | "Proveedor autorizado / certificado de facturación electrónica" |
| "Punto de venta con turnos, arqueo y control de inventario" | "POS fiscal" / "POS con facturación electrónica" |
| — | "Nómina con TSS lista para declarar" |
| — | "ERP completo para República Dominicana" |
| — | "Listo para producción" / "seguro" sin pentest y operación demostrada |

---

## 15. Matriz de cumplimiento normativo

| ID | Requisito | Norma | Obligatorio / buena práctica | Estado | Evidencia | Riesgo |
|---|---|---|---|---|---|---|
| N-01 | Emitir e-CF en ventas (todo contribuyente) | Ley 32-23 art. 2 y 37; Avisos 25-25, 14-26, 06-26 | Obligatorio | **NO conforme** | §7.2 | Crítico |
| N-02 | e-CF conforme al XSD de su tipo | Formatos XML y XSD DGII | Obligatorio (rechazo) | **NO** | `evidencias/xsd/` | Crítico |
| N-03 | RFCE para consumo < RD$250.000 al servicio FC; e-CF completo ≥ RD$250.000 a Recepción | Descripción Técnica Servicios DGII pp. 15-16 | Obligatorio | **NO** | `dgii-transport.service.ts:46,65` | Crítico |
| N-04 | Servicios de receptor (recepción y aprobación comercial) | Descripción Técnica Emisores p. 9 | Obligatorio | **NO** | — | Crítico |
| N-05 | Acuse de recibo al emisor | NG 01-2020 art. 8 párr. I | Obligatorio | **NO** | — | Alto |
| N-06 | Aprobación/rechazo comercial | NG 01-2020 | Obligatorio | **Conforme (XSD)** | ACECF valida | — |
| N-07 | Anulación de secuencias (ANECF) | Formato Anulación e-NCF | Obligatorio cuando se anula | **NO** | §7.2 | Alto |
| N-08 | Firma digital XMLDSig con certificado acreditado | Ley 126-02; Firmado de e-CF | Obligatorio | Conforme en técnica | `verify:ecf` | Medio (sin cert. real) |
| N-09 | Representación impresa con QR y código de seguridad | Informe Técnico e-CF | Obligatorio | PARCIAL (FC incorrecto) | `dgii.adapter.ts:296-318` | Alto |
| N-10 | Contingencia (72 h, leyenda, serie B declarada ≤15 días) | Decreto 587-24 art. 40; Instructivo de Contingencia | Obligatorio | PARCIAL | `dgii.adapter.ts:contingency` | Alto |
| N-11 | Serie B solo en contingencia | Aviso 25-25 / 14-26 | Obligatorio | **NO** (POS B02) | `documents.ts:86` | Crítico |
| N-12 | Certificación como emisor electrónico | Proceso de Certificación DGII | Obligatorio para emitir | **No consta** | — | Crítico |
| N-13 | Autorización como PSFE | NG 10-21; Decreto 587-24 | Obligatorio para la figura | **No consta** | — | Crítico (si se ofrece) |
| N-14 | ITBIS 18 %/16 %/exento/tasa cero | Ley 253-12 | Obligatorio | Conforme | `taxes.ts` | — |
| N-15 | Validación RNC/cédula | Prácticas DGII | Obligatorio de facto | Conforme | `verify:fiscal-identity` | — |
| N-16 | Retención ISR servicios PF 15 % desde 1-jul-2026 | Ley 30-26 art. 17 [PC] | Obligatorio | **NO** (10 %) | `taxes.ts:40` | Alto |
| N-17 | No retener ITBIS NG 02-05 a PJ emisoras e-CF | NG 02-2026 | Obligatorio | **NO** | — | Alto |
| N-18 | Retención 30 % ITBIS servicios profesionales/alquiler entre sociedades (casos no exceptuados) | NG 02-05 | Obligatorio | **NO** | — | Medio |
| N-19 | Formatos 606/607/608/609 mensuales | NG 07-2018 | Obligatorio | Estructura conforme; no validado en OFV | `markets/do/returns/*` | Medio |
| N-20 | Formato 623 | Formato oficial | Obligatorio para retenciones del Estado | **NO** | — | Medio |
| N-21 | IT-1, IR-17, IR-3, IR-2, IR-1, anticipos, activos | Ley 11-92 | Obligatorio (del contribuyente; el software facilita) | **NO** | `returns.ts:15` | Alto (comercial) |
| N-22 | Cotizaciones TSS con topes vigentes | Ley 87-01; Res. TSS 01-2025 | Obligatorio | **NO** (tope erróneo) | Migración PayrollModule | Alto |
| N-23 | Archivo SUIR conforme | TSS | Obligatorio | **NO** | `social-security.ts:15-19` | Alto |
| N-24 | Escala ISR asalariados 2027 (exento RD$480.000) | Ley 30-26 [FUT][PC] | Obligatorio desde 1-ene-2027 | **NO** | Migración PayrollModule | Alto (inminente) |
| N-25 | Depreciación fiscal por categorías | Ley 11-92 art. 287 | Obligatorio (fiscal) | Conforme (sin categoría acelerada Ley 30-26) | `markets/do/accounting.ts` | Bajo |
| N-26 | Conservación de comprobantes y registros | Código Tributario [PC plazo] | Obligatorio | PARCIAL | — | Medio |

---

## 16. Matriz de evidencias

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente oficial o técnica | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| E-01 | e-CF | XML E31 conforme | ERR | `ecf-xml-builder.service.ts:219,262,324`; `evidencias/xsd/resultado-validacion.txt` | `e-CF 31 v.1.0.xsd` | IndicadorEnvioDiferido, InformacionesAdicionales, Paginacion | Crítico |
| E-02 | e-CF | XML E32 conforme | ERR | ídem | `e-CF 32 v.1.0.xsd` | FechaVencimientoSecuencia prohibida | Crítico |
| E-03 | e-CF | XML E33/E34 | ERR | ídem | `e-CF 33/34 v.1.0.xsd` (01-abr-2026) | IndicadorNotaCredito ausente | Crítico |
| E-04 | e-CF | XML E41/E43/E44/E45/E46/E47 | ERR | ídem | XSD respectivos | Estructura distinta por tipo | Crítico |
| E-05 | e-CF | Códigos provincia/municipio | ERR | `dgii-catalogues.ts:20-60`; `ecf-validator.service.ts:131,137` | `ProvinciaMunicipioType` (6 díg.) | Validador rechaza el valor correcto | Crítico |
| E-06 | e-CF | RFCE y umbral | NO | `dgii-transport.service.ts:46,65` | Descripción Técnica Servicios DGII §Recepción FC | Sin RFCE; sin umbral | Crítico |
| E-07 | e-CF | Host FC | ERR | `dgii-endpoints.ts:43-58` | `https://fc.dgii.gov.do/{ambiente}/recepcionfc/` | Host incorrecto | Crítico |
| E-08 | e-CF | Receptor | NO | `einvoicing.controller.ts` (rutas: certificates, status, submit, xml, received/approval, sequences/void, messages) | Descripción Técnica Emisores p. 9 | Sin `/fe/recepcion/api/ecf` | Crítico |
| E-09 | e-CF | ARECF | NO | `grep ARECF` (solo comentarios) | Formato Acuse de Recibo v1.0; `ARECF v1.0.xsd` | — | Alto |
| E-10 | e-CF | ANECF | ERR | `dgii-event-xml.builder.ts:96-120` | `ANECF v.1.0.xsd` | Estructura | Alto |
| E-11 | e-CF | ACECF | IMP-V | `dgii-event-xml.builder.ts:68-90` | `ACECF v.1.0.xsd` | — | — |
| E-12 | e-CF | Firma | IMP-V | `ecf-signer.service.ts`; `verify:ecf` ✓ | Firmado de e-CF | Sin cert. real | Medio |
| E-13 | e-CF | QR FC | ERR | `dgii.adapter.ts:303-317` | Informe Técnico e-CF l. 1625 | Host y parámetros | Alto |
| E-14 | e-CF | Nombre de archivo | ERR menor | `dgii-transport.service.ts:72` | "RNC+e-NCF.xml" | Usa solo e-NCF | Bajo |
| E-15 | e-CF | Contingencia | PARCIAL | `dgii.adapter.ts:contingency` | Instructivo Contingencia (15-oct-2026) | Sin 72 h, leyenda, serie B declarada | Alto |
| E-16 | POS | e-CF en POS | NO | `markets/do/documents.ts:86`; `pos.service.ts:402-411` | Avisos 25-25, 14-26, 06-26 | Solo B02 | Crítico |
| E-17 | Fiscal | Ley 30-26 | NO | `grep 30-26` sin resultados en código | DGII base legal 30-26.pdf | — | Alto |
| E-18 | Fiscal | NG 02-2026 | NO | `grep 02-26` sin resultados en código | `09-normativa-complementaria/NormaGeneral02-26…pdf` | — | Alto |
| E-19 | Fiscal | Base legal retención 100 % PF | ERR doc | `taxes.ts:24` | NG 02-05 art. 2 (define otra cosa) | Cita errónea | Bajo |
| E-20 | Formatos | 606 | IMP-SP | `purchases-606.ts`; `returns.spec.ts` | Instructivo Formato 606 | Sin OFV | Medio |
| E-21 | Formatos | 607 | IMP-SP | `sales-607.ts` (23 campos) | Instructivo Formato 607 | Sin OFV | Medio |
| E-22 | Formatos | IT-1/IR-17/IR-3 | NO | `markets/do/returns.ts:15` (`notImplemented`) | Ley 11-92 | — | Alto |
| E-23 | Nómina | Salario mínimo cotizable | **OK (errata: falso positivo)** | `1789003000000-PayrollModule.ts:526-533` | Res. TSS 01-2025 | 23.223 desde 1-feb-2026 en migración 1789390000000 | — |
| E-24 | Nómina | SUIR | ERR | `social-security.ts:15-19` | Layout TSS | No validado | Alto |
| E-25 | Contabilidad | Ciclo emitir→contabilizar→cobrar | IMP-V | `npm run verify:invoicing` ✓ | — | — | — |
| E-26 | Contabilidad | Cierre y revaluación | IMP-V | `npm run verify:ledger` ✓ | — | — | — |
| E-27 | Seguridad | Aislamiento RLS | IMP-V | `npm run verify:rls`, `verify:tenancy` ✓ | OWASP ASVS V4 | — | — |
| E-28 | Seguridad | Contrato de autenticación | IMP-V | `npm run verify:auth-contract` ✓ | OWASP ASVS V2/V3 | — | — |
| E-29 | Seguridad | Dependencias | ERR | `npm audit --omit=dev`: 2 altas, 49 moderadas | OWASP A06 | unzipper | Alto |
| E-30 | BD | Migraciones | IMP-V / ERR | 236 OK; `verify:migration-identities` falla | — | Timestamp duplicado | Medio |
| E-31 | DevOps | CI verde | ERR | GitHub Actions `main` 2026-12-09: failure | — | CI rojo | Alto |
| E-32 | Calidad | Pruebas | IMP-V | 5.229/5.241 OK con BD real | — | 1 fallo real | Bajo |
| E-33 | Proceso | Veracidad del verificador e-CF | ERR | `tools/verify/ecf-conformance.ts` | — | Afirma conformidad sin XSD | Alto |

---

## 17. Matriz de puntuaciones

| # | Área | Nota | Justificación | Evidencias | Deficiencias | Riesgos | Recomendaciones |
|---|---|---|---|---|---|---|---|
| 1 | Completitud funcional | **5** | Amplitud muy alta; huecos en lo que RD exige (e-CF conforme, receptor, IT-1/IR-17, nómina correcta) | §5-§6 | e-CF, declaraciones, POS fiscal | Promesa comercial incumplida | Reducir superficie, completar DO |
| 2 | Robustez | **5** | Buen manejo de errores y outbox; pero el documento fiscal central es inválido y CI está rojo | §7, §12.6 | XSD, CI | Rechazos masivos | Validación XSD en pipeline y CI |
| 3 | Madurez del producto | **5** | Coincide con la auditoría interna (≈46/100); 259 hallazgos internos pendientes | auditoría 2026-11-07, §6 | — | — | Cerrar pendientes altos |
| 4 | Calidad de arquitectura | **7** | Monolito modular con paquetes por mercado, reglas con vigencia, outbox, RLS | §12.1 | 1.237 violaciones de frontera; un constructor e-CF para 10 esquemas | Deuda | Constructores por tipo; hacer cumplir fronteras |
| 5 | Calidad del código | **7** | Tipado, utilidades centralizadas, puertas propias, comentarios de diseño | §12.2 | Afirmaciones no verificadas en comentarios, duplicación de redondeo | Falsa confianza | Política "no afirmar sin prueba" |
| 6 | Seguridad | **7** | Controles fuertes verificados por pruebas propias; sin pentest | §13 | 2 vulnerabilidades altas; clave única de certificados; CodeQL rojo | Compromiso masivo de certificados | Pentest, KMS, actualizar deps |
| 7 | Escalabilidad | **5** | Diseño apto para PYMES; sin evidencia a escala; caché de token en memoria; importación síncrona | §12.4 | Sin réplicas/IaC | Cuellos de botella con grandes emisores | Prueba de carga e-CF, colas por inquilino |
| 8 | Rendimiento | **No verificable** | Solo prueba ligera interna (concurrencia 10, datos mínimos) | §12.4 | — | — | Prueba de carga con volúmenes reales |
| 9 | Mantenibilidad | **6** | Buen estándar documental; amplitud (19 mercados, 77 módulos) vs. equipo; ciclos de módulos | §12.1-12.2 | Ciclos, dos motores de flujo | Coste de cambio | Priorizar DO, retirar esqueletos |
| 10 | Calidad de base de datos | **7** | Migraciones reproducibles, sin deriva, RLS verificada, índices por inquilino | §12.3 | Timestamp duplicado; sin backups probados; auditoría sin retención | Pérdida de datos | Backups con restauración probada |
| 11 | APIs e integraciones | **4** | API interna sólida; integraciones externas críticas (DGII, TSS) no conformes | §12.5, §7 | DGII/TSS | Rechazos | Conformidad DGII primero |
| 12 | Automatización y DevOps | **4** | CI rico pero en rojo; sin CD, IaC, observabilidad ni DR | §12.6 | — | Incidentes sin detección | CI verde obligatorio, CD, métricas, backups |
| 13 | Calidad contable | **7** | Partida doble estricta, cierre, revaluación, activos, verificados con BD real | §11 | Sin declaraciones; multimoneda limitada | Bajo | Conectar con IT-1/IR-17 |
| 14 | Cumplimiento tributario dominicano | **4** | Tasas base correctas; normativa 2026 ausente; retenciones incompletas | §10.2 | C-07 | Retenciones incorrectas | Actualizar motor de reglas |
| 15 | Preparación para formularios fiscales | **4** | 606-609 bien estructurados; faltan IT-1, IR-17, IR-3, IR-2, 623; TSS no válido | §10.3 | — | Trabajo manual del cliente | Fase 2 |
| 16 | Preparación para facturación electrónica | **3** | Ciclo implementado, documento inválido, sin RFCE ni receptor | §7 | C-01…C-05 | Rechazo total | Fase 1 |
| 17 | Preparación como emisor electrónico | **2** | No superaría el set de pruebas | §8 | — | — | Fase 1 + certificación piloto |
| 18 | Preparación como PSFE | **1** | Sin autorización ni capacidades técnicas/operativas | §9 | — | Riesgo legal si se anuncia | No ofrecer la figura |
| 19 | Adaptación al mercado dominicano | **5** | Identidad, moneda, idioma, plan de cuentas bien; fiscal operativo deficiente | §14.1 | — | — | — |
| 20 | Preparación comercial | **3** | No vendible como facturación/ERP; piloto acotado posible en contabilidad | §14.2 | Soporte, SLA, operación | Responsabilidad ante clientes | Fase 5 |

**Calificación global:** media simple de las 19 áreas puntuadas = **4,8 / 10**; ponderada (doble peso a las áreas 14-17, 19 y 20, que deciden la viabilidad en RD) = **4,5 / 10**. Se adopta **4,5 / 10** como calificación global.

---

## 18. Análisis de riesgos

Escala: Probabilidad (P) e Impacto (I) Alta/Media/Baja. Prioridad P1 (inmediata) a P4.

| ID | Sev. | Descripción | Evidencia | Consecuencia | P | I | Prior. | Solución recomendada |
|---|---|---|---|---|---|---|---|---|
| R-01 | **CRÍTICO** | e-CF inválidos frente al XSD | C-01, E-01…E-04 | Rechazo de 100 % de los comprobantes; cliente sin poder facturar; infracciones art. 26 Ley 32-23 | A | A | P1 | Constructores por tipo + validación XSD obligatoria antes de firmar + prueba CI por tipo |
| R-02 | **CRÍTICO** | Catálogo provincia/municipio incompatible | C-02 | Rechazo y bloqueo por el propio validador | A | A | P1 | Catálogo oficial de 6 dígitos (enumeración del XSD) |
| R-03 | **CRÍTICO** | Consumo sin RFCE / host FC erróneo / sin umbral | C-03 | Todas las E32 rechazadas o mal enrutadas; retail inviable | A | A | P1 | Constructor RFCE (XSD `RFCE 32`), host `fc.dgii.gov.do`, regla RD$250.000 |
| R-04 | **CRÍTICO** | Sin servicios de receptor ni ARECF | C-04 | No certificable; incumplimiento como receptor; compras sin acuse | A | A | P1 | Endpoints públicos `/fe/*` multi-inquilino + ARECF firmado |
| R-05 | **CRÍTICO** | POS emite solo B02 | C-06 | Ventas al detalle no conformes para todo contribuyente obligado | A | A | P1 | POS → pipeline e-CF (E32/RFCE), offline con contingencia 72 h |
| R-06 | **CRÍTICO** | Sin certificación DGII | C-09 | Imposible emitir en producción con Virtex | A | A | P1 | Piloto TesteCF→CerteCF con un contribuyente real |
| R-07 | **CRÍTICO** | Afirmaciones internas de conformidad no verificadas | C-10 | Decisiones comerciales y promesas a clientes sobre premisas falsas | A | A | P1 | Reescribir `verify:ecf` con XSD; revisar documentación y marketing |
| R-08 | ALTO | ANECF inválido | C-05 | Rangos no anulables; inconsistencias con 608 | M | A | P1 | Reescribir según XSD |
| R-09 | ALTO | Ley 30-26 no incorporada | C-07 | Retención ISR 10 % en vez de 15 % desde 1-jul-2026; 609 incorrecto; nómina 2027 errónea a partir del 1-ene-2027 | A | A | P1 | Nuevas filas de vigencia en reglas fiscales y nómina |
| R-10 | ALTO | NG 02-2026 no incorporada | C-07 | Retenciones indebidas a proveedores e-CF; reclamos; 606 incorrecto | A | M | P1 | Atributo "emisor electrónico" del proveedor + regla con vigencia 16-sep-2026 |
| R-11 | ~~ALTO~~ RETIRADO (errata C-08) | Salario mínimo cotizable ficticio | C-08 | Cotizaciones TSS mal calculadas; recargos | A | A | P1 | Parámetro vigente RD$23.223 desde 1-feb-2026 con fuente |
| R-12 | ALTO | SUIR no validado | E-24 | Archivo TSS rechazado | A | M | P2 | Implementar layout oficial TSS |
| R-13 | ALTO | Sin IT-1, IR-17, IR-3, IR-2, 623 | E-22 | Producto contable sin declaraciones; trabajo manual | A | M | P2 | Generadores de borrador con conciliación contra libros |
| R-14 | ALTO | Contingencia incompleta | E-15 | Envíos fuera de plazo; RI sin leyenda | M | A | P2 | Control 72 h, leyenda, modo serie B declarada |
| R-15 | ALTO | CI en rojo y fusiones con CI rojo | E-31 | Regresiones no detectadas (p. ej. migraciones duplicadas) | A | A | P1 | Protección de rama: CI verde obligatorio |
| R-16 | ALTO | Sin backups probados ni DR | §12.6 | Pérdida de datos fiscales de clientes (obligación de conservación) | M | A | P1 | Backups PITR, restauración probada trimestral |
| R-17 | ALTO | Vulnerabilidades altas en dependencias | E-29 | Escritura arbitraria de archivos vía ZIP | M | A | P2 | Actualizar/aislar `exceljs`/`unzipper` |
| R-18 | MEDIO | Clave única para certificados | §13 | Compromiso de todos los certificados de clientes | B | A | P2 | KMS/HSM, clave por inquilino, rotación |
| R-19 | MEDIO | Sin observabilidad | §12.6 | Fallos de envío a DGII no detectados | M | M | P2 | Métricas por estado de envío, alertas |
| R-20 | MEDIO | Timestamp de migración duplicado | E-30 | Orden de migraciones ambiguo | M | M | P1 | Renombrar una migración (con cuidado de bases ya migradas) |
| R-21 | MEDIO | Amplitud multi-país sin profundidad | §12.1 | Equipo disperso, DO sin terminar | A | M | P2 | Congelar mercados no DO |
| R-22 | MEDIO | Sin pasarelas de pago locales | §6 | POS limitado a efectivo/transferencia | M | M | P3 | Adaptador Azul/CardNet |
| R-23 | BAJO | Nombre de archivo XML | E-14 | Posible incidencia en gestión DGII | B | B | P3 | `RNC+eNCF.xml` |
| R-24 | BAJO | Cita legal errónea (retención 100 % PF) | E-19 | Confusión del contador | B | B | P4 | Corregir cita |

---

## 19. Roadmap de correcciones

> Estimaciones **preliminares**. Supuestos: 2 desarrolladores senior con conocimiento del código + apoyo de un contador dominicano a tiempo parcial; sin cambios normativos nuevos durante la ejecución; S ≤ 1 semana, M 1-3 semanas, L 3-6 semanas, XL > 6 semanas. Los trámites ante la DGII tienen plazos externos no controlables.

### Fase 1 — Correcciones críticas (bloqueantes para operar o vender)

| # | Prior. | Tarea | Problema que resuelve | Dependencias | Complejidad | Criterio de aceptación | Evidencia de cierre |
|---|---|---|---|---|---|---|---|
| 1.1 | P1 | CI verde obligatorio (protección de rama), corregir migración duplicada y vulnerabilidades altas | R-15, R-20, R-17 | — | S | 10 ejecuciones consecutivas verdes en `main` | Historial de GitHub Actions |
| 1.2 | P1 | Validador XSD oficial dentro del pipeline de emisión (antes de firmar) y en CI, con copia versionada de los XSD y manejo de sus defectos | R-01, R-07 | — | M | Ningún e-CF se firma si no valida; prueba CI por tipo | Prueba automatizada que valida 10 tipos + RFCE + ARECF + ACECF + ANECF |
| 1.3 | P1 | Constructores e-CF por tipo (31, 32, 33, 34, 41, 43, 44, 45, 46, 47) incluyendo `IndicadorNotaCredito`, `Retencion`, datos de exportación, paginación, omisión de `IndicadorEnvioDiferido` salvo envío diferido autorizado | R-01 | 1.2 | L | 100 % de casos de prueba de la DGII validan | `evidencias/xsd/reproducir.sh` sin errores (salvo firma) |
| 1.4 | P1 | Catálogo oficial provincia/municipio (6 díg.) y migración de datos de emisores | R-02 | 1.2 | S | Validador acepta los valores del XSD y rechaza los demás | Prueba unitaria contra enumeración del XSD |
| 1.5 | P1 | RFCE: constructor, umbral RD$250.000, host `fc.dgii.gov.do`, consulta `consultarfce`, QR FC con 4 parámetros | R-03 | 1.2 | M | RFCE valida contra `RFCE 32 v.1.0.xsd`; E32 ≥ 250k va a Recepción | Pruebas + set de pruebas TesteCF |
| 1.6 | P1 | Servicios públicos de receptor multi-inquilino (`/fe/autenticacion`, `/fe/recepcion/api/ecf`, `/fe/aprobacioncomercial/api/ecf`), registro de e-CF recibidos en CxP y ARECF firmado | R-04 | 1.2 | L | Simulación de la DGII de envío al receptor exitosa | Set de pruebas de receptor |
| 1.7 | P1 | ANECF conforme | R-08 | 1.2 | S | Valida contra XSD | Prueba CI |
| 1.8 | P1 | POS emite e-CF (E32/E31) vía outbox, con modo offline y contingencia | R-05 | 1.3, 1.5 | L | Venta en POS produce e-CF aceptado en TesteCF | Registro de trackId aceptado |
| 1.9 | P1 | Rehacer `verify:ecf` con XSD y retirar afirmaciones de conformidad no probadas en código, documentación y materiales | R-07 | 1.2 | S | El verificador falla con los XML actuales | Ejecución de CI |
| 1.10 | P1 | Backups con PITR y restauración probada | R-16 | — | M | Restauración documentada y cronometrada | Acta de prueba de restauración |

### Fase 2 — Cumplimiento fiscal y normativo

| # | Prior. | Tarea | Problema | Dependencias | Complejidad | Aceptación | Evidencia |
|---|---|---|---|---|---|---|---|
| 2.1 | P1 | Ley 30-26: retención ISR 15 % PF desde 1-jul-2026; servicios técnicos; 609 software 15 %; escala ISR 2027; ISR 30 % transitorio; anticipos micro 2027; categoría de depreciación acelerada | R-09 | Confirmación del texto de Gaceta por contador | M | Reglas con `effectiveFrom` y `legal_basis`; pruebas por fecha | Pruebas que cruzan 30-jun/1-jul-2026 y 31-dic-2026/1-ene-2027 |
| 2.2 | P1 | NG 02-2026: atributo "emisor electrónico autorizado" del proveedor (consulta DGII) + excepción de retención para operaciones con e-CF desde 16-sep-2026; retención 30 % NG 02-05 para casos no exceptuados | R-10 | 1.6 | M | CxP no retiene ITBIS a PJ emisora con e-CF | Pruebas + 606 resultante |
| 2.3 | ~~P1~~ Ya cumplido (errata C-08) | Parámetros TSS vigentes (RD$23.223 desde 1-feb-2026) con fuente; revisar SRL por categoría de riesgo | R-11 | — | S | Topes SFS 232.230 / AFP 464.460 | Prueba de nómina con salario 300.000 |
| 2.4 | P2 | Layout SUIR oficial y novedades TSS | R-12 | 2.3 | M | Archivo aceptado por SUIR en piloto | Acuse TSS |
| 2.5 | P2 | Borradores IT-1, IR-17, IR-3, 623 conciliados con libros | R-13 | 2.1, 2.2 | L | Cuadre con mayor; revisión de contador | Declaración de prueba revisada |
| 2.6 | P2 | Contingencia completa (72 h, leyenda, serie B declarada ≤15 días, registro) | R-14 | 1.8 | M | Simulación de caída de DGII | Prueba end-to-end |
| 2.7 | P2 | Pre-validación de 606/607/608/609 con la herramienta oficial DGII y aceptación en OFV de un piloto | — | — | S | Archivos aceptados | Acuse OFV |
| 2.8 | P1 | **Certificación DGII como emisor** con un cliente piloto (TesteCF → CerteCF → Producción) | R-06 | 1.x | XL (plazos DGII) | Autorización de emisor del piloto | Comunicación DGII |
| 2.9 | P2 | Proceso de vigilancia normativa (avisos, normas, XSD) con responsable y SLA de actualización | C-07 | — | S | Revisión mensual registrada | Registro de cambios normativos |

### Fase 3 — Robustecimiento tecnológico

| # | Prior. | Tarea | Complejidad | Aceptación |
|---|---|---|---|---|
| 3.1 | P2 | Observabilidad: métricas por estado de envío fiscal, latencias, colas; alertas | M | Alerta ante envíos pendientes > N min |
| 3.2 | P2 | CD con entornos (staging/prod), versionado de releases, rollback | M | Despliegue reproducible y reversible |
| 3.3 | P2 | KMS/HSM para certificados; clave por inquilino; rotación | M | Rotación sin interrupción |
| 3.4 | P2 | Pentest externo (OWASP ASVS L2) | M | Informe sin críticos/altos abiertos |
| 3.5 | P2 | Prueba de carga de emisión (firma + envío) a volumen de gran contribuyente; caché de token compartida (Redis) | M | Throughput objetivo documentado |
| 3.6 | P3 | Reducir violaciones de fronteras y ciclos; unificar motores de flujo | L | Ciclos = 0 |
| 3.7 | P3 | Retención e índices de `audit_logs`; búsqueda con trigram | S | — |

### Fase 4 — Maduración del producto

| # | Prior. | Tarea | Complejidad |
|---|---|---|---|
| 4.1 | P3 | Retirar o marcar del menú módulos no listos (consolidación, intercompañía, supply-chain…) | S |
| 4.2 | P3 | Pasarelas locales (Azul, CardNet) para POS/cobros | M |
| 4.3 | P3 | Feed oficial de tasas BCRD | S |
| 4.4 | P3 | Importación asíncrona masiva para migraciones de clientes | M |
| 4.5 | P3 | Representación impresa por tipo conforme a *Modelos ilustrativos* | M |
| 4.6 | P4 | Clasificación DGII del contribuyente y calendario de obligaciones por segmento | S |

### Fase 5 — Preparación comercial

| # | Prior. | Tarea | Complejidad |
|---|---|---|---|
| 5.1 | P2 | Materiales comerciales revisados por legal (solo afirmaciones de §14.3 "legítimas") | S |
| 5.2 | P2 | Mesa de ayuda, SLA, base de conocimiento, procedimiento de incidentes con la DGII | M |
| 5.3 | P2 | Contratos: responsabilidad por cálculos fiscales, custodia de certificados, conservación de datos, protección de datos personales | M |
| 5.4 | P3 | Onboarding fiscal guiado (certificado, rangos e-NCF, URLs de receptor, delegaciones) | M |
| 5.5 | P4 | Evaluar trámite PSFE **solo** tras Fases 1-3 y certificación de emisor | XL (externo) |

**Horizonte preliminar:** Fase 1 ≈ 8-12 semanas de desarrollo; Fase 2 ≈ 8-10 semanas en paralelo parcial, más los plazos de certificación DGII. Un piloto controlado en RD es razonable al cierre de 1.1-1.9 y 2.1-2.3 con certificación de emisor del piloto.

---

## 20. Calificación global, clasificación comercial y dictamen final

### 20.1 Calificación

**4,5 / 10** (ponderada; media simple 4,8). Ver §17.

### 20.2 Clasificación comercial: **MVP EN DESARROLLO**

Justificación:

- **No es un prototipo:** tiene plataforma multi-inquilino verificada contra base de datos real, contabilidad de partida doble que pasa verificaciones de extremo a extremo, más de 5.200 pruebas que pasan, y un pipeline e-CF cuya *arquitectura* (firma, token, outbox, idempotencia) es sólida.
- **No es "comercializable con limitaciones":** la limitación sería la facturación, y en RD, a 9-dic-2026, **facturar es emitir e-CF para todo contribuyente**. El producto no produce e-CF válidos, su POS emite serie B, y su motor tributario no refleja la normativa de 2026. Venderlo como facturación o ERP expondría a los clientes a sanciones de la Ley 32-23 y a retenciones incorrectas.
- Un **piloto acompañado**, gratuito o con descuento y por contrato, limitado a contabilidad/administración con la emisión fiscal hecha por otro medio autorizado, es la única forma responsable de uso inmediato.

### 20.3 Capacidad técnica vs. autorización legal

| Figura | Capacidad técnica | Autorización legal |
|---|---|---|
| Sistema de emisión de e-CF de un contribuyente | **No** (Fase 1) | Requiere certificación del contribuyente ante la DGII (**no consta**) |
| Proveedor de Servicios de Facturación Electrónica | **No** | Requiere autorización DGII como PSFE (**no consta**) |

### 20.4 Dictamen

Con base en la evidencia reunida —incluida la validación empírica contra los esquemas oficiales de la DGII, que el proyecto no había realizado— **se emite dictamen DESFAVORABLE para el lanzamiento comercial de Virtex en la República Dominicana como software de facturación, facturación electrónica, ERP o plataforma SaaS empresarial a la fecha de corte (9-dic-2026)**, y **FAVORABLE CONDICIONADO** a un piloto controlado de contabilidad y gestión administrativa sin emisión fiscal, bajo contrato que lo declare.

La distancia hasta un producto comercializable **no requiere reescritura**: la plataforma es buena y la arquitectura fiscal admite las correcciones. Requiere, en orden: (1) disciplina de verificación contra las fuentes oficiales (XSD en CI, CI verde obligatorio); (2) completar el ciclo e-CF del emisor-receptor (tipos, RFCE, receptor, ARECF, ANECF, POS, contingencia); (3) actualizar el contenido normativo 2026; (4) certificar un emisor piloto ante la DGII; (5) operación de producción (respaldo, observabilidad, CD, soporte).

> Este dictamen es técnico. Las conclusiones normativas marcadas [PC] deben ser confirmadas por un contador público autorizado y un abogado tributarista dominicanos.

---

## 21. Fuentes consultadas

Fecha de consulta de las fuentes en línea: **10-dic-2026**. Documentos locales: descargados de la DGII el 09-dic-2026 (hashes en `docs/fiscal/do-republica-dominicana/SHA256SUMS.txt`).

### Oficiales (en el repositorio)

| Documento | Institución | Fecha | Ruta local / URL |
|---|---|---|---|
| Ley 32-23 de Facturación Electrónica | Congreso Nacional | 16-may-2023 | `07-marco-legal/Ley32-23_facturacion-electronica.pdf` |
| Decreto 587-24 (Reglamento Ley 32-23) | Poder Ejecutivo | 10-oct-2024 | `07-marco-legal/Decreto587-24.pdf`; Aviso 20-24 |
| Norma General 01-2020 | DGII | 9-ene-2020 | `07-marco-legal/NormaGeneral01-20_emision-uso-eCF.pdf` |
| Norma General 10-21 | DGII | 2021 | `07-marco-legal/NormaGeneral10-21_certificacion-proveedores.pdf` |
| Norma General 02-05 (y 13-07, 07-09) | DGII | 17-ene-2005 | `09-normativa-complementaria/NormaGeneral02-05_retenciones-ITBIS.pdf` |
| **Norma General 02-2026** | DGII | 16-sep-2026 | `09-normativa-complementaria/NormaGeneral02-26_retenciones-ITBIS-emisores.pdf` — https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20(ITBIS)/Norma02-26.pdf |
| Avisos 12-25, 14-25, 15-25, 19-25, 25-25, 06-26, 14-26 | DGII | 2025-2026 | `07-marco-legal/` — https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/06-26.pdf (y análogos) |
| Descripción Técnica Servicios DGII | DGII | 29-may-2026 | `01-tecnica/Descripcion Tecnica Servicios DGII.pdf` |
| Descripción Técnica Emisores Electrónicos | DGII | 29-may-2026 | `01-tecnica/Descripcion Tecnica Emisores Electronicos.pdf` |
| Informe Técnico e-CF v1.0 | DGII | 16-oct-2025 | `01-tecnica/Informe Técnico e-CF v1.0.pdf` |
| Instructivo de Contingencia de FE | DGII | 15-oct-2026 | `02-instructivos/Instructivo de Contingencia de FE.pdf` |
| Proceso de Certificación para ser Emisor Electrónico | DGII | 19-ago-2025 | `03-certificacion-emisores/` |
| XSD e-CF 31-47, RFCE 32, ARECF, ACECF, ANECF, Semilla | DGII | 2020-2026 | `05-xsd/` |
| Instructivos Formatos 606, 607, 608, 609 | DGII | — | `10-formatos-envio/core/` |

### Oficiales (en línea)

- DGII — Ley 30-26 (base legal): https://dgii.gov.do/transparencia/baseLegal/Documents/Leyes/30-26.pdf
- DGII — Foro de ayuda oficial, retenciones con la Ley 30-26: https://ayuda.dgii.gov.do/conversations/discusiones/retenciones-de-otras-rentas-ir17-con-la-ley-3026/6a70bb7e5abd10d18b526d5a y https://ayuda.dgii.gov.do/conversations/discusiones/consulta-sobre-la-vigencia-de-la-retencin-del-2-para-servicios-tcnicos-luego-de-la-ley-nm-3026/6a553e4824898d6239375893
- DGII — Noticia: emisión exclusiva de e-CF para Grandes Locales y Medianos desde noviembre: https://dgii.gov.do/noticias/Paginas/DGII-informa-emision-exclusiva-de-facturas-electronicas-para-Grandes-Locales-y-Medianos-contribuyentes-desde-noviembre.aspx
- DGII — Listados de contribuyentes obligados: https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/Listados-contribuyentes-obligados-implementar-facturacion-electronica.aspx
- DGII — Guía básica Proveedor de Servicios de FE: https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/Guia-Basica-Proveedor-de-Servicios-de-Facturacion-Electronica.pdf
- DGII — Impuesto sobre la Renta (escala): https://dgii.gov.do/cicloContribuyente/obligacionesTributarias/principalesImpuestos/Paginas/impuestoSobreRenta.aspx
- TSS — Resolución 01-2025 (topes de cotización): https://www.tss.gob.do/assets/reso01-2025.pdf
- Presidencia — TSS informa nuevos topes: https://presidencia.gob.do/noticias/tss-informa-nuevos-topes-de-cotizacion-del-regimen-contributivo-del-sdss
- Presidencia — DGII emisión exclusiva Grandes Locales y Medianos: https://presidencia.gob.do/noticias/dgii-informa-emision-exclusiva-de-facturas-electronicas-para-grandes-locales-y-medianos

### Secundarias (solo para contraste)

- Siempre al Día — Reforma Ley 30-26: https://siemprealdia.co/republica-dominicana/impuestos/reforma-al-codigo-tributario-ley-30-26/
- Alegra — Ley 30-26: https://blog.alegra.com/republica-dominicana/ley-30-26-en-republica-dominicana/
- Revista Mercado — Escala ISR 2027: https://revistamercado.do/money-invest/daily-news/nueva-escala-del-isr-desde-cuanto-pagaras-impuesto-sobre-la-renta-en-rd-a-partir-de-2027/
- KPMG RD — Emisión exclusiva e-CF: https://kpmg.com/do/es/tendencias/flashes-fiscales/dgii-informa-sobre-la-emision-exclusiva-de-comprobantes-fiscales-electronicos-para-grandes-contribuyentes-locales-y-medianos.html
- Siempre al Día — Reglamento 587-24: https://siemprealdia.co/republica-dominicana/impuestos/reglamentacion-de-la-ley-de-facturacion-electronica/

---

## 22. Inventario de lo revisado y lo pendiente

| Elemento | Revisión |
|---|---|
| `einvoicing/regimes/do/*` (builder, validator, adapter, transport, auth, signer, endpoints, event builder, catálogos) | **Completa** |
| `markets/do/*` (taxes, documents, returns 606-609 y TSS, payroll engine, accounting) | **Completa** |
| `pos/pos.service.ts` (numeración), `push-notifications`, `customers/customer-payments` | Dirigida |
| `compliance`, `invoices`, `payroll` migración de semillas, `financial-reporting` | Dirigida |
| Auth/seguridad | Dirigida + `verify:auth-contract` |
| Base de datos | Migraciones completas ejecutadas + `verify:rls`, `verify:tenancy`, `check:schema-drift` |
| Pruebas | Suite completa del backend con BD (403 suites) |
| CI | Estado real de GitHub Actions |
| Documentación oficial DGII del repo | Técnica, instructivos, certificación, marco legal, NG 02-26, formatos 606-609 |
| **Pendiente / no cubierto** | Frontend en profundidad (UX, accesibilidad), `apps/desktop`, `apps/ai-engine`, módulos de manufactura/proyectos/legal/contratos/consolidación (se apoyó en la auditoría interna), prueba de penetración, prueba de carga, validación de TXT en herramientas DGII/TSS, transmisión real a TesteCF, texto oficial íntegro de Ley 32-23, Decreto 587-24 y Ley 30-26 (escaneados/OCR defectuoso) |

---

## Errata (2026-12-10, seguimiento)

- **C-08 es un falso positivo de esta auditoría.** Se citó solo la semilla de `1789003000000-PayrollModule.ts`
  (RD$10.000, «PLACEHOLDER»), sin advertir que `1789390000000-DominicanMinimumContributoryWage2026.ts` inserta el
  salario mínimo cotizable vigente (RD$23.223 desde 1-feb-2026) y que la base contiene además los valores de
  2024-02-01 (19.351,50) y 2025-04-01 (21.674,80). Los topes de AFP y SFS se calculan con el valor vigente.
  E-23, R-11 y la acción 2.3 quedan retirados. La nota global no se recalcula aquí; el avance se registra en
  `seguimiento/`.
