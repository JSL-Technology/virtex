# Re-auditoría integral de Virtex: preparación técnica, fiscal, contable y comercial para la República Dominicana

| Campo | Valor |
|---|---|
| Objeto auditado | Repositorio `JSL-Technology/virtex`, commit **`48d9edbd`** (HEAD de `main` al 2026-12-12; incluye el PR #197 con las correcciones posteriores a la auditoría del 10-dic) |
| Fecha de la auditoría | 2026-12-12 |
| Fecha de corte normativa | **9 de diciembre de 2026**, con una nota sobre hechos posteriores que constan en fuentes oficiales |
| Auditoría anterior | `docs/auditorias/2026-12-10-auditoria-integral-RD/` (commit `11a739e8`, calificación 4,5/10, «MVP EN DESARROLLO») |
| Tipo | Técnica, fiscal, contable, de seguridad y comercial. Se apoya en el código, en la ejecución contra PostgreSQL real, en la validación con `xmllint` nativo contra los XSD oficiales y en la documentación oficial. |
| Naturaleza del dictamen | Técnico. **No es una opinión jurídica ni un dictamen fiscal firmado.** Antes de decisiones vinculantes, un contador público autorizado y un abogado tributarista dominicanos deben confirmar lo normativo. |

> **Cómo leer este informe.** Cada afirmación remite a su evidencia: ruta y línea, comando y resultado, o documento oficial. Lo que no se pudo verificar se dice. Las pruebas nuevas son reproducibles desde `evidencias/`. Las afirmaciones de la auditoría anterior y de su seguimiento se trataron como **hipótesis por verificar**, no como hechos.

---

## Índice

1. [Resumen ejecutivo](#1-resumen-ejecutivo)
2. [Alcance y limitaciones](#2-alcance-y-limitaciones)
3. [Metodología](#3-metodología)
4. [Marco normativo vigente y hechos posteriores](#4-marco-normativo-vigente-y-hechos-posteriores)
5. [Inventario de módulos](#5-inventario-de-módulos)
6. [Auditoría funcional por módulo](#6-auditoría-funcional-por-módulo)
7. [Auditoría de facturación electrónica (e-CF)](#7-auditoría-de-facturación-electrónica-e-cf)
8. [Evaluación como emisor electrónico](#8-evaluación-como-emisor-electrónico)
9. [Evaluación como proveedor de servicios de facturación electrónica](#9-evaluación-como-proveedor-de-servicios-de-facturación-electrónica-psfe)
10. [Auditoría fiscal dominicana](#10-auditoría-fiscal-dominicana)
11. [Auditoría contable](#11-auditoría-contable)
12. [Auditoría técnica](#12-auditoría-técnica)
13. [Auditoría de seguridad](#13-auditoría-de-seguridad)
14. [Preparación para el mercado dominicano y evaluación comercial](#14-preparación-para-el-mercado-dominicano-y-evaluación-comercial)
15. [Matriz de cumplimiento normativo](#15-matriz-de-cumplimiento-normativo)
16. [Matriz de evidencias](#16-matriz-de-evidencias)
17. [Matriz de puntuaciones](#17-matriz-de-puntuaciones)
18. [Análisis de riesgos](#18-análisis-de-riesgos)
19. [Roadmap](#19-roadmap)
20. [Calificación global, clasificación y dictamen final](#20-calificación-global-clasificación-y-dictamen-final)
21. [Fuentes](#21-fuentes)
22. [Inventario de lo revisado y lo pendiente](#22-inventario-de-lo-revisado-y-lo-pendiente)
23. [Remediación posterior (rama `claude/happy-cerf-tosa3h`)](#23-remediación-posterior-rama-claudehappy-cerf-tosa3h)

---

## 1. Resumen ejecutivo

### Diagnóstico en una frase

En dos días Virtex pasó de producir **e-CF que ningún XSD oficial aceptaba** a un núcleo de facturación electrónica dominicana **completo en código y conforme a los esquemas**: los 10 tipos, el RFCE, el ACECF, el ANECF y el ARECF validan; existen el receptor, la contingencia y el e-CF en el POS; y la Ley 30-26 y la NG 02-2026 están en el motor. **Ese salto es real y se verificó de forma independiente.** Aun así, el producto **sigue sin poder venderse responsablemente** en la República Dominicana por cuatro motivos:

1. **No hay un solo e-CF aceptado por la DGII.** No se ha certificado ningún contribuyente y no hay ninguna transmisión real a TesteCF o CerteCF.
2. **El CI de `main` está en rojo** en el commit auditado. Una de las causas es una **deriva esquema↔entidades** que introdujo el último commit.
3. **No existe operación de producción demostrable**: ni respaldos con restauración probada, ni métricas, alertas, IaC o despliegue automatizado.
4. **Hay dos defectos nuevos en el receptor e-CF público**: acepta firmas de cualquier certificado, y un solo atacante sin autenticar puede saturar la API.

### Respuestas directas a las 15 preguntas

| # | Pregunta | Respuesta | Evidencia |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está? | **Muy desarrollado en volumen y en el núcleo fiscal DO.** ≈233.600 líneas TS de backend y ≈109.600 de frontend/POS; 77 módulos, 137 controladores, 243 entidades, 249 migraciones, 426 + 282 archivos de prueba. | §5 |
| 2 | ¿Qué tan completo está? | **Alto en lo comercial-contable-fiscal DO.** Faltan IR-1, IR-18, RST, impuesto a los activos como declaración propia, pasarelas locales y verificación del estado de los e-CF recibidos ante la DGII. IT-1, IR-17, IR-3 e IR-2 son **borradores** para digitar en la OFV. | §6, §10 |
| 3 | ¿Qué tan robusto y maduro es? | **Madurez media (≈5/10).** El diseño es robusto y las verificaciones contra la base real pasan, pero el CI de `main` falla, el último commit dejó deriva de esquema y no hay historial de operación real. | §12.6 |
| 4 | ¿Qué tan seguro es? | **Diseño sólido, no probado ofensivamente.** RLS verificada en vivo; autenticación fuerte (`verify:auth-contract` ✓); 0 vulnerabilidades altas o críticas en dependencias de producción. **Nuevos:** el receptor no valida la cadena del certificado del emisor ni lo vincula al RNC (**ALTO**), y cada petición pública descifra el certificado de forma síncrona, ≈85 ms (**ALTO**, DoS). Sin pentest: **no se declara "seguro"**. | §13 |
| 5 | ¿Puede escalar como SaaS? | **Diseño apto para PYMES; sin evidencia a escala.** No hay pruebas de carga, réplicas, IaC ni métricas conectadas (`MetricsModule` sin controlador ni registro en `app.module.ts`). | §12.4 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Sí en lo esencial, con puntos pendientes de confirmar.** RNC/cédula, ITBIS 18/16/0/exento, retenciones por fecha (Ley 30-26, NG 02-2026), e-NCF, 606–609 y 623. Pendientes: RST, IR-1/IR-18, el conflicto de reglas en las retenciones del Estado a personas físicas (§10.2) y confirmación por un contador. | §10 |
| 7 | ¿Cumple las exigencias actuales de la DGII? | **En estructura documental sí (23/23 XML validan). En aceptación, no consta.** Validar contra el XSD no equivale a la aceptación de la DGII, que solo se demuestra en certificación. | §7, §8 |
| 8 | ¿Genera los formularios fiscales? | **606, 607, 608, 609 y 623** como archivos con el layout de las herramientas oficiales, sin evidencia de aceptación por la OFV. **IT-1, IR-17, IR-3 e IR-2** como borradores casilla por casilla para digitar. **TSS AM y Novedades** en formato de la plantilla oficial. **No:** IR-1, IR-18, RST. | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **Técnicamente casi sí**: el ciclo completo existe y es conforme al esquema. **Operativamente no**: nunca se transmitió a la DGII. | §7 |
| 10 | ¿Puede operar como emisor electrónico? | **Puede iniciar la certificación; no puede operar hasta superarla.** Antes debe corregir los dos defectos del receptor. | §8 |
| 11 | ¿Puede operar como PSFE? | **No.** Falta la autorización de la DGII (NG 10-21, Decreto 587-24) y faltan capacidades operativas: SLA, disponibilidad, respaldos, soporte y custodia de certificados de terceros con KMS o HSM. | §9 |
| 12 | ¿Está listo para venderse en RD? | **No, salvo un piloto controlado** con uno o dos clientes acompañados durante su certificación. | §14, §20 |
| 13 | ¿Qué impide su comercialización? | (1) ningún e-CF aceptado por la DGII y ningún cliente certificado; (2) CI rojo y deriva de esquema; (3) sin respaldos, DR ni monitoreo; (4) el receptor confía en cualquier firma; (5) DoS en los endpoints públicos; (6) borradores fiscales sin validar por un contador; (7) sin contratos, SLA, soporte ni política de conservación de e-CF. | §18 |
| 14 | ¿Qué corregir primero? | CI verde (migración que alinee `pos_offline_numbers`); confianza y vinculación del certificado en el receptor; caché del certificado descifrado y límites globales; respaldos con restauración probada; piloto de certificación en TesteCF. | §19 Fase 1 |
| 15 | ¿Calificación global? | **5,6 / 10** (ponderada; media simple 5,9). Antes: 4,5. | §17, §20 |

### Qué cambió desde el 10-dic (verificado, no asumido)

| Hallazgo previo | Estado hoy | Cómo se verificó |
|---|---|---|
| C-01/C-02: e-CF inválidos frente al XSD; códigos territoriales | **Resuelto** | 23/23 XML generados por el constructor real validan con `xmllint` 2.9.14 nativo (`evidencias/resultado-validacion.txt`); validación XSD obligatoria antes de firmar (`dgii.adapter.ts:127`) |
| C-03: RFCE, host FC y umbral | **Resuelto** | RFCE validan (3 casos); `dgii-endpoints.ts:49` `FC_HOST = 'https://fc.dgii.gov.do'`; umbral en `dgii.adapter.ts:202-265`; `verify:ecf` ✓ firma y valida el RFCE |
| C-04: receptor y ARECF | **Resuelto en funcionalidad, con 2 defectos de seguridad nuevos** | `dgii-receptor.controller.ts`, `dgii-receptor.service.ts`; ver H-02 y H-03 |
| C-05: ANECF | **Resuelto** | `verify:ecf`: «la anulación firmada valida contra ANECF v.1.0.xsd» |
| C-06: POS sin e-CF | **Resuelto** | `markets/do/documents.ts:92-95`; serie B condicionada a contingencia declarada (`pos.service.ts:428-433`) |
| C-07: Ley 30-26, NG 02-2026 | **Resuelto en lo modelado**; se detectó una ambigüedad nueva (§10.2) | `markets/do/taxes.ts`, cotejado con `Ley30-26_texto-publicado.txt` art. 17 |
| C-08 | Falso positivo (errata ya registrada) | — |
| C-09: certificación DGII | **Sin cambio**: no se resuelve con código | — |
| C-10: afirmaciones de conformidad sin prueba | **Resuelto**: `verify:ecf` declara qué no cubre («Sin cubrir aquí: la transmisión real») | Ejecución 2026-12-12 |
| CI en rojo | **Sigue en rojo, por causas nuevas** | GitHub Actions run `48917130042` (commit `48d9edbd`): falla `api:test` y `check:schema-drift` |

### Hallazgos nuevos de esta re-auditoría

| ID | Sev. | Hallazgo | Evidencia |
|---|---|---|---|
| **H-01** | **ALTO** | **Deriva esquema↔entidades en `main`**: la migración `PosOfflineNumbers1790060000000` crea `FK_pos_offline_numbers_branch` y `FK_pos_offline_numbers_sale`, que la entidad no declara. `check:schema-drift` falla localmente y en el CI. | `evidencias/verificaciones.txt`; `database/migrations/*PosOfflineNumbers*.ts:44,46`; run `48917130042` |
| **H-02** | **ALTO** | **El receptor acepta un e-CF o un ACECF firmado con cualquier certificado.** `EcfSignerService.verify` usa el certificado incrustado en el propio documento y solo comprueba la integridad criptográfica: no valida la cadena hacia las CA autorizadas ni vincula el certificado al `RNCEmisor`. Cualquiera puede fabricar un e-CF «recibido» de un proveedor real (que luego se ofrece como factura de proveedor) o un **rechazo comercial falso** de una factura propia. El intercambio de semilla sí valida la cadena; el documento no. | `ecf-signer.service.ts:66-81`; `dgii-receptor.service.ts:118,171`; comparar con `dgii-receptor-auth.service.ts:195` |
| **H-03** | **ALTO** | **DoS sin autenticación en el receptor público.** Cada petición a cualquiera de las 4 rutas `/fe/...` con un RNC de cliente busca y **descifra** el certificado (`vault.load`: 2 × `scryptSync` + `pkcs12FromAsn1`) en el hilo principal **antes** de validar nada. Coste medido: ≈85 ms síncronos por petición. Con los límites por ruta e IP (60+120+120+30 = 330/min), una sola IP consume ≈28 s de CPU por minuto, y dos o tres IP saturan un proceso Node que atiende a **todos** los inquilinos. | `certificate-vault.service.ts:64,157`; `dgii-receptor.service.ts:284-303`; `evidencias/verificaciones.txt` |
| **H-04** | **MEDIO** | **Los e-CF recibidos no se verifican ante la DGII** (consulta de estado o timbre) antes de convertirse en factura de proveedor y en crédito de ITBIS (606/IT-1). Un e-CF que la DGII rechazó o nunca recibió daría lugar a un crédito indebido. | `accounts-payable/received-bills.service.ts` (sin consulta a la DGII) |
| **H-05** | **MEDIO** | **La caja sin conexión no implementa la contingencia por conectividad del Instructivo** (e-CF firmado sin conexión y enviado en ≤72 h): como el certificado solo vive en el servidor, la caja usa la serie B, que exige contingencia **declarada en la OFV**. Si no se declaró, la venta se rechaza **al sincronizar**, cuando el ticket ya está en manos del cliente. | `pos/pos-offline-numbers.service.ts:15-40`; `pos.service.ts:428-433` |
| **H-06** | **MEDIO** | **Posible conflicto de reglas en las retenciones del Estado a personas físicas.** El art. 309 modificado (Ley 30-26, art. 17, lit. e) fija **5 %** a los pagos del Estado «a personas físicas y jurídicas» por bienes y servicios. El producto aplica 5 % solo a personas jurídicas y **15 %** cuando el Estado paga servicios a una persona física (`DO-ISR-15-SERV-PF` incluye `GOVERNMENT` como pagador). [PC: confirmar con la DGII cuál literal prevalece.] | `markets/do/taxes.ts` (regímenes `DO-ISR-15-SERV-PF`, `DO-ISR-5-ESTADO`); `Ley30-26_texto-publicado.txt:571-635` |
| **H-07** | **MEDIO** | **Sin política de conservación de e-CF** ni archivo a largo plazo verificable; tampoco respaldos con restauración probada. [PC: plazo legal de conservación; el Código Tributario exige 10 años para libros y documentos.] | §12.3; `einvoicing/entities` (sin retención) |
| **H-08** | **BAJO** | **Contradicción entre declaración y código**: la cobertura del mercado DO dice `notImplemented('IR-2 …')`, pero existe el borrador IR-2 (`income-tax-ir2.ts`, commit `e4939731`). | `markets/do/returns.ts:15` |
| **H-09** | **BAJO** | **Enumeración de clientes**: los endpoints públicos responden 404 o 200 según el RNC sea cliente de Virtex con certificado activo, lo que revela la cartera de clientes. | `dgii-receptor.service.ts:284-306` |
| **H-10** | **BAJO** | El guion de evidencia `seguimiento/fase-1/reproducir.sh` de la auditoría anterior falla con los RFCE que hoy genera el spec (intenta validarlos contra un inexistente `e-CF rf v.1.0.xsd`). La evidencia vieja ya no es reproducible tal cual. | Ejecución 2026-12-12 |

### Clasificación comercial

**MVP EN DESARROLLO (avanzado)**, en el límite superior de la categoría. La justificación está en el §20. Completar la Fase 1 y **certificar al menos un cliente piloto** como emisor electrónico lo llevaría a **COMERCIALIZABLE CON LIMITACIONES**. La empresa que comercializa Virtex **no está autorizada** como PSFE, y nada en el código lo sustituye.

---

## 2. Alcance y limitaciones

### 2.1 Alcance

- Monorepo completo en el commit `48d9edbd`: `apps/backend/api`, `apps/core/client-web`, `apps/pos`, `apps/desktop`, `apps/ai-engine`, `libs/` y `tools/`.
- Lectura en profundidad: `einvoicing/**`, `markets/do/**`, `pos/**`, `accounts-payable/received-bills*` y `einvoicing/services/certificate-*`. El resto se revisó por muestreo y con las verificaciones automáticas.
- Base de datos: 249 migraciones aplicadas sobre PostgreSQL 16 vacío.
- Documentación oficial archivada en `docs/fiscal/do-republica-dominicana/`: **226/226 archivos con SHA-256 correcto** (`sha256sum -c SHA256SUMS.txt`).
- CI real en GitHub Actions: runs de `main` y de la rama del PR #197.
- Investigación en Internet de los hechos normativos de noviembre y diciembre de 2026.

### 2.2 Limitaciones

| Limitación | Efecto |
|---|---|
| **No se transmitió nada a la DGII**: no hay certificado real ni credenciales de TesteCF/CerteCF. | La aceptación por la DGII queda **no verificable**. Validar contra el XSD es condición necesaria, no suficiente. |
| Sin pentest ni DAST. | La seguridad se califica por diseño, código y verificaciones. H-02 y H-03 salen de la lectura de código y de una medición de coste. No se lanzó un ataque real contra un servidor levantado. |
| Sin pruebas de carga propias, salvo el microbenchmark de H-03. | Rendimiento: **No verificable**. |
| Los TXT 606/607/608/609/623 no se cargaron en las herramientas Excel con macros de la DGII ni en la OFV. | Estructura comparada con la documentación; aceptación pendiente. |
| La suite completa de Jest del backend se ejecutó en local. A mitad de la primera pasada se cayó el PostgreSQL local, lo que produjo 1.136 fallos `ECONNREFUSED`. Las 125 suites afectadas se repitieron con la base levantada. En GitHub, el registro de `api:test` muestra 4 suites `PASS` y luego termina **sin resumen ni prueba fallida**. | Local: **429/429 suites en verde**. La causa del fallo de `api:test` en CI queda **sin determinar** (posible terminación del proceso: memoria o tiempo). Ver §12.6. |
| `npm ci --ignore-scripts`: el módulo nativo `isolated-vm` no se compila. | Los fallos del sandbox de extensiones son del entorno. |
| El texto oficial de la Ley 30-26 se leyó de la copia archivada (`Ley30-26_texto-publicado.txt`, no oficial según el propio índice). | Cifras marcadas [PC] donde corresponde. |

---

## 3. Metodología

1. Lectura crítica de la auditoría del 10-dic y de su seguimiento, para convertir cada «resuelto» en una hipótesis por verificar.
2. Inventario del HEAD (métricas en §5).
3. **Validación XSD independiente**: los e-CF y RFCE se regeneraron con el constructor real (`ecf-xsd-conformance.spec.ts`, `ECF_XSD_DUMP_DIR`) y se validaron con **`xmllint` nativo**, distinto del motor wasm del producto, sobre los XSD oficiales. Solo se corrigieron en una copia temporal los defectos de los XSD de la DGII que libxml2 no compila (espacio inicial en un nombre de tipo del e-CF 31; grupos `(?:` del RFCE). Son los mismos que corrige el producto (`dgii-xsd.ts:57-66`). Reproducible con `evidencias/reproducir.sh`.
4. **Ejecución con base real**: `migration:run` y 19 verificaciones (`check:schema-drift`, `verify:rls`, `verify:tenancy`, `verify:boot`, `verify:markets`, `verify:provisioning`, `verify:auth-contract`, `verify:ecf`, `verify:invoicing`, `verify:ledger`, `verify:purchasing`, `verify:collections`, `verify:fixed-assets`, `verify:fiscal-identity`, `verify:country-neutrality`, `verify:dependency-advisories`, `verify:upgrade-path`, `verify:tenant-scope`, `verify:boundaries`) con el entorno de `ci.yml`.
5. Pruebas Jest de los módulos fiscales: `einvoicing`, `markets/do`, `pos`, `accounts-payable` y `compliance`.
6. Revisión de seguridad dirigida a la superficie nueva y pública: receptor e-CF y autenticación de contrapartes.
7. Cotejo de reglas tributarias con los textos archivados (Ley 30-26 art. 17 y siguientes; NG 02-2026).
8. Investigación en Internet de los hechos posteriores al 15-nov-2026 (calendario e-CF), priorizando dgii.gov.do y presidencia.gob.do.
9. Calificación con la escala pedida; «No verificable» cuando falta evidencia.

Estados: **IMP-V** implementado y verificado · **IMP-SP** implementado sin verificación suficiente o externa · **PARCIAL** · **ERR** con errores · **DOC** solo documentado · **NO** inexistente · **NV** no verificable · **[PC]** pendiente de confirmación normativa.

---

## 4. Marco normativo vigente y hechos posteriores

Leyenda: [LEY] legislación vigente · [REG] reglamento o norma general · [AVISO] disposición administrativa · [TÉC] documentación técnica obligatoria de hecho · [FUT] promulgada con vigencia futura · [PC] pendiente de confirmación · [HECHO] anuncio oficial sin instrumento normativo.

### 4.1 Facturación electrónica

| Instrumento | Tipo | Fecha | Emisor | Requisito | Efecto en el software | ¿Cumple? |
|---|---|---|---|---|---|---|
| Ley 32-23 de Facturación Electrónica | [LEY] | 16-may-2023 | Congreso Nacional | e-CF obligatorio; calendario de 12/24/36 meses (art. 37); infracciones y sanciones (arts. 26-29) | Toda venta en e-CF dentro del calendario | **Técnicamente sí en estructura**; aceptación NV |
| Decreto 587-24, Reglamento | [REG] | 10-oct-2024 | Poder Ejecutivo | Contingencia (arts. 40-43); **prórroga única de máx. 6 meses (art. 8, párr. II)**; proveedores de servicios | Contingencia, serie B | **Sí** en código (`FiscalContingencyService`); H-05 |
| NG 01-2020 | [REG] | 9-ene-2020 | DGII | Acuse de recibo y aprobación/rechazo comercial | Receptor | **Sí** funcionalmente; **H-02** |
| NG 10-21, certificación de proveedores | [REG] | 2021 | DGII | Autorización de PSFE | Figura PSFE | **No** |
| Ley 126-02, Firma Digital | [LEY] | 4-sep-2002 | Congreso | Firma con certificado de prestador acreditado | Firma y verificación | Firma propia **sí**; verificación de terceros **no** valida la cadena (H-02) |
| Aviso 25-25 | [AVISO] | 18-nov-2025 | DGII | Grandes Nacionales: solo e-CF desde 31-dic-2025 | — | Sí (decide por el rango autorizado) |
| **Aviso 14-26** | [AVISO] | 26-ago-2026 | DGII | **Grandes Locales y Medianos: solo e-CF desde 1-nov-2026**; serie B solo en contingencia | POS y facturación | **Sí** (C-06 resuelto). Confirmado por nota oficial DGII y presidencia.gob.do |
| **Aviso 06-26** | [AVISO] | 6-may-2026 | DGII | Pequeños, Micro y No Clasificados: prórroga automática de 6 meses hasta **15-nov-2026**; después, sanciones del art. 27 Ley 32-23 | Calendario | Informativo |
| **Comunicado DGII posterior al 15-nov-2026** | [HECHO] | 16/17-nov-2026 | DGII | **No aplicará «por el momento» multas, penalidades ni bloqueos** a quienes no completaron su incorporación. No hay nueva prórroga general, porque el Decreto 587-24 no la permite. | El mercado PYME que debía estar obligado desde el 15-nov sigue, en la práctica, sin sanción | Contexto comercial |
| **Anuncio de nuevos plazos para micro, pequeños y colmados** | [HECHO] [PC] | 17-30-nov-2026 | DGII / Poder Ejecutivo | Por instrucción del Ejecutivo, la DGII **ampliará** el plazo para micro y pequeños. Al 30-nov informó que dará los nuevos plazos en el **primer trimestre de 2027**. El director declaró que los colmados no están incluidos en la obligatoriedad. | **Al corte no existe instrumento normativo publicado.** Afecta la urgencia comercial del segmento micro y pequeño, no los requisitos técnicos | Contexto comercial |
| Descripción Técnica Servicios DGII / Emisores Electrónicos | [TÉC] | 29-may-2026 | DGII | URLs, contratos y servicios obligatorios del receptor | Transporte, receptor | **Sí** en código |
| XSD e-CF 31-47, ACECF, ANECF, ARECF, RFCE, Semilla v1.0 | [TÉC] | 16-oct-2025; 33/34 rev. 01-abr-2026 | DGII | Estructura | Constructor | **Sí** (23/23 validan). Coherente con la alerta de abril de 2026 sobre los XSD de notas de débito y crédito |
| Instructivo de Contingencia de FE | [TÉC] | 15-oct-2026 | DGII | Conectividad: e-CF sin conexión, ≤72 h y leyenda. Imposibilidad: declarar en la OFV y usar serie B ≤15 días; reemplazo en 30 días | Contingencia | **Sí** en servidor; **H-05** en la caja sin conexión |
| Informe Técnico e-CF v1.0 | [TÉC] | 16-oct-2025 | DGII | Representación impresa, QR, código de seguridad | PDF, ticket | IMP-SP (QR FC de 4 parámetros corregido) |

### 4.2 Tributación general

| Instrumento | Tipo | Fecha | Requisito | ¿Cumple? |
|---|---|---|---|---|
| Ley 11-92 (CT) y Ley 253-12 | [LEY] | 1992/2012 | ITBIS 18 % y 16 %; retenciones (art. 309); depreciación (art. 287) | **Sí** |
| **Ley 30-26** | [LEY] + [FUT] | Promulgada 18-jun-2026 | Art. 17 (CT art. 309): **15 %** a alquileres de personas físicas, **15 %** a servicios de personas físicas, **5 %** a pagos del Estado a personas físicas y jurídicas, **15 %** a otras rentas. Art. 15 (CT art. 297): 27 % y 30 % transitorio 2026-2028 con ingresos ≥ RD$1.000 MM. Arts. 20-22: pagos al exterior (305, 305-1, 305-2). Art. 23: anticipos desde 2027. Art. 24: depreciación acelerada. Escala ISR de asalariados 2027 | **Sí** en lo modelado (`taxes.ts`, `withholdings-ir17.ts`, `income-tax-advances.ts`, migración `1789950000000`); **H-06** [PC] |
| NG 02-05 y modificaciones 07-09, 13-07 | [REG] | 2005-2009 | Retención de ITBIS entre sociedades: 30 % / 100 % por tipo de servicio | **Sí** (`taxes.ts`, regímenes `DO-ITBIS-30-*`, `DO-ITBIS-100-*`) |
| **NG 02-2026** | [REG] | 16-sep-2026 | No retener las de la NG 02-05 a una persona jurídica emisora electrónica cuando factura con e-CF | **Sí** (`waivedForElectronicCompanyPayee`, desde 2026-09-16) |
| NG 07-2018 | [REG] | 2018 | Formatos 606, 607, 608 y 609 mensuales | **Sí** en estructura; aceptación por la OFV NV |
| Decreto 265-19 (RST) [PC] | [REG] | 2019 | Régimen Simplificado de Tributación | **No** modelado |
| Ley 557-05 (impuesto a los activos) | [LEY] | 2005 | 1 % de los activos | **Parcial**: hoja Activo del borrador IR-2; sin liquidación propia |

### 4.3 Seguridad social

| Instrumento | Requisito | ¿Cumple? |
|---|---|---|
| Ley 87-01 | AFP 2,87/7,10 %; SFS 3,04/7,09 %; SRL ≈1,10 %; INFOTEP 1 % | **Sí** |
| Resolución TSS 01-2025 | Salario mínimo cotizable RD$23.223 desde 1-feb-2026; topes SFS 10×, AFP 20×, SRL 4× | **Sí** (migración `1789390000000`) |
| Instructivo AM/Novedades v2.0 y plantillas TSS | Formato de archivos | **IMP-SP** (siguen las plantillas oficiales; sin carga real en el SUIR) |

---

## 5. Inventario de módulos

### 5.1 Métricas medidas el 2026-12-12

| Métrica | Valor | Variación desde el 10-dic |
|---|---|---|
| Módulos backend | 77 | = |
| Controladores | 137 | +3 |
| Entidades | 243 | +4 |
| Migraciones | 249 (todas aplicadas sin error; identidades únicas) | +13 |
| Archivos de prueba backend / frontend | 426 / 282 | +26 / +3 |
| LOC TS backend (sin specs) | ≈233.600 | +≈10.800 |
| LOC TS frontend web + POS (sin specs) | ≈109.600 | +≈1.500 |
| Documentos oficiales DO archivados con hash correcto | 226/226 | — |

### 5.2 Aplicaciones

API NestJS 11 + Fastify + TypeORM + PostgreSQL 16 + Redis/BullMQ; portal Angular 20; POS Angular independiente con modo sin conexión (IndexedDB); escritorio Electron; motor de IA en Python.

### 5.3 Módulos presentes

Los mismos que el 10-dic (ver el informe anterior §5.3). Las novedades del periodo son el **receptor e-CF** (`einvoicing/regimes/do/dgii-receptor*`), los **documentos recibidos → facturas de proveedor** (`accounts-payable/received-bills*`), la **contingencia** (`fiscal-contingency.*`), los **números sin conexión del POS** (`pos-offline-numbers.*`), las **devoluciones del POS** con E34 y las **declaraciones DO**: `itbis-it1`, `withholdings-ir17`, `payroll-ir3`, `income-tax-ir2`, `income-tax-advances` y `state-withholdings-623`.

---

## 6. Auditoría funcional por módulo

| Módulo | Existe | Falta | Nivel | Integración | Problemas / riesgos | Recomendación |
|---|---|---|---|---|---|---|
| **Facturación** | Facturas, NC/ND, motor de ITBIS, numeración B/E por rango, asiento automático, NC tardía sin ITBIS (> 30 días) | Aceptación DGII demostrada | IMP-V (`verify:invoicing` ✓) | Alta | E34 tardío con `IndicadorFacturacion`=4: interpretación por confirmar en certificación | Certificar |
| **Facturación electrónica** | 10 tipos XSD-válidos, firma, token, envío, RFCE, estado, TrackIds, ACECF, ANECF, ARECF, receptor, contingencia | Transmisión real; verificación de cadena en recepción; consulta DGII de recibidos | IMP-V (estructura) / NV (aceptación) | Alta | H-02, H-03, H-04 | Fase 1 |
| **POS** | E32/E31 en caja, B solo en contingencia declarada, sin conexión con números reservados, devoluciones con E34/B04, QR y código de seguridad en el ticket | e-CF sin conexión (firma local); pasarelas Azul/CardNet | IMP-SP | Alta | H-05 | Fase 2 |
| **Compras / CxP** | OC, recepción, cotejo, ITBIS por línea, 606, retenciones por tipo y fecha, NG 02-2026, e-CF recibido → factura | Verificación DGII del e-CF recibido | IMP-V (`verify:purchasing` ✓) | Alta | H-04 | Fase 1 |
| **CxC / cobros** | Cobros, aplicación, retenciones sufridas (623) | Multimoneda real | IMP-V (`verify:collections` ✓) | Alta | — | — |
| **Contabilidad** | §11 | — | IMP-V (`verify:ledger` ✓) | Alta | — | — |
| **Activos fijos** | Categorías del art. 287 y aceleradas (`DO-2-ACC`, `DO-3-ACC`) | Lista de bienes de la DGII (no publicada) | IMP-V (`verify:fixed-assets` ✓) | Alta | — | — |
| **Impuestos / declaraciones** | §10 | IR-1, IR-18, RST | PARCIAL-ALTO | Alta | H-06, H-08 | Fase 2 |
| **Nómina / TSS** | Motor DO versionado, escala 2026 y 2027, AM y Novedades en formato oficial, conciliación IR-3 | Carga real en el SUIR; IR-13 | IMP-SP | Media | — | Pilotar con TSS |
| **Inventario, ventas, reportes, proyectos, manufactura, consolidación, intercompañía** | Presentes | Según auditoría interna del 7-nov (40-52/100 en varios) | PARCIAL | Media | Funciones presentadas como reales sin terminar (patrón SP-01) | No anunciar lo no listo |
| **Usuarios / permisos / seguridad** | RBAC con denegación por defecto, MFA, WebAuthn, SSO, step-up | — | IMP-V (`verify:auth-contract` ✓) | Alta | — | — |
| **Multiempresa / SaaS** | RLS, planes, alta pagada idempotente | Facturación local de la suscripción con e-CF propio | IMP-V (`verify:provisioning`, `verify:tenancy` ✓) | Alta | La suscripción SaaS que Virtex cobra a clientes dominicanos debe facturarse con e-CF propio [PC] | Fase 5 |

---

## 7. Auditoría de facturación electrónica (e-CF)

### 7.1 Conformidad estructural (resultado nuevo, reproducible)

`evidencias/reproducir.sh` → `evidencias/resultado-validacion.txt` (xmllint 2.9.14, commit `48d9edbd`):

| Documento | Casos | Resultado |
|---|---|---|
| E31 Crédito fiscal | 9: contado, crédito, descuento global, ISC específico, propina legal, retenciones ITBIS e ISR, USD, tasas mixtas con descuento por línea y cantidades fraccionarias, reemplazo de un B01 en contingencia | **9/9 validan** |
| E32 Consumo | 3: con comprador, anónimo, reemplazo de un B02 | **3/3** |
| E33 Nota de débito / E34 Nota de crédito | 1 + 1 | **2/2** |
| E41, E43, E44, E45, E46, E47 | 1 cada uno | **6/6** |
| RFCE (resumen de consumo) | 3: con comprador, anónimo, tasas mixtas con ISC | **3/3** |
| ACECF / ANECF firmados | `verify:ecf` (motor wasm) | **validan** |
| ARECF | Validado antes de firmar en cada respuesta del receptor (`dgii-receptor.service.ts`, `assertValidUnsigned`) | IMP-SP |

**Total: 23/23 XML generados por el producto validan con un motor independiente.** El 10-dic eran 0/10 tipos.

### 7.2 Ciclo de vida por requisito

| Requisito | Estado | Evidencia | Deficiencia |
|---|---|---|---|
| Estructura XSD de los 10 tipos | **IMP-V** | §7.1 | — |
| Validación XSD obligatoria antes de firmar | **IMP-V** | `dgii.adapter.ts:127`, `:264` | — |
| Reglas de negocio más allá del XSD | PARCIAL | `ecf-validator.service.ts` | Cuadres con tolerancia, montos contra el e-CF modificado: solo en parte. Lo demuestra la certificación |
| Firma XMLDSig (propia) | **IMP-V** | `verify:ecf`: firma y verifica; firmado valida contra el XSD | Sin certificado real de prestador acreditado |
| **Verificación de firmas de terceros** | **ERR** | `ecf-signer.service.ts:66-81` | **H-02**: sin cadena ni vínculo con el RNC |
| Autenticación con la DGII (semilla) | IMP-SP | `dgii-auth.service.ts`; token compartido entre instancias (commit `0c4651c1`) | Sin prueba real |
| Envío a Recepción, Track ID, estado | IMP-SP | `dgii-transport.service.ts`, `dgii.adapter.ts` | Sin prueba real |
| RFCE < RD$250.000 a `fc.dgii.gov.do` | **IMP-V** (estructura) | `dgii-endpoints.ts:49`; §7.1 | Sin prueba real |
| Aprobación comercial (emitir ACECF) | IMP-V (estructura) | `verify:ecf` | — |
| **Servicios de receptor** (recepción, aprobación comercial, autenticación) | **IMP-SP** | `dgii-receptor.controller.ts`; pruebas HTTP sobre Fastify real e integración con PostgreSQL | **H-02, H-03, H-09** |
| ARECF | IMP-SP | Motivos 1-4 | — |
| Anulación de rangos (ANECF) | IMP-V (estructura) | `verify:ecf` | — |
| NC/ND electrónicas | IMP-V (estructura) | §7.1 | E34 tardío: interpretación a confirmar |
| Representación impresa y QR | IMP-SP | QR `ConsultaTimbreFC` de 4 parámetros; ticket con QR ≥ 22 mm | Sin revisión de la DGII |
| Código de seguridad | IMP-SP [PC] | 6 primeros caracteres del `SignatureValue` (`ecf-signer.service.ts:87-90`) | Confirmar en certificación |
| Contingencia | IMP-SP | `FiscalContingencyService`; serie B con plazo y reemplazo | **H-05** en la caja |
| Reintentos y outbox | IMP-SP | `fiscal-submission.service.ts`, reconciliador | — |
| Conservación | **PARCIAL** | XML firmado persistido | **H-07** |
| e-CF recibido → compra | IMP-SP | `received-bills.service.ts` | **H-04** |
| Ambientes TesteCF / CerteCF / producción | IMP-SP | `dgii-endpoints.ts` | — |
| Catálogos (territoriales, unidades, formas de pago) | IMP-V | 582 códigos de 6 dígitos con prueba de deriva contra los XSD | Se actualizan solo con un *release* |

### 7.3 Contradicciones documentación ↔ código

- `markets/do/returns.ts:15` declara el IR-2 como no implementado, pero el borrador existe (H-08).
- El seguimiento del 10-dic dice «CI en rojo: corregido en código». En `main` sigue rojo por causas nuevas (H-01 y `api:test`).
- La evidencia `seguimiento/fase-1/reproducir.sh` ya no se puede reproducir (H-10).
- `verify:ecf` es hoy **honesto**: declara qué no cubre. La C-10 anterior queda corregida.

---

## 8. Evaluación como emisor electrónico

**¿Puede una empresa usar Virtex como su sistema emisor de e-CF?**

**Respuesta: puede iniciar con Virtex el proceso de certificación de la DGII. No puede emitir legítimamente hasta superarlo.** Además, conviene corregir H-02 y H-03 antes de publicar sus URLs de receptor.

| Etapa (Proceso de Certificación, `03-certificacion-emisores/`) | Estado | ¿Bloquea? |
|---|---|---|
| Solicitud FI-GDF-016 y usuario administrador | Trámite del contribuyente | No (no depende del software) |
| Certificado digital de prestador acreditado | Carga, custodia cifrada y validación de cadena del certificado **propio** (`signing-certificate.service.ts:110`) | No |
| Set de pruebas de e-CF por tipo | Estructura conforme (§7.1) | **Probablemente no**; aceptación NV |
| Set de pruebas RFCE | Estructura conforme; host correcto | Probablemente no; NV |
| Servicios de receptor publicados y accesibles | Existen; URLs mostradas en Ajustes > Fiscal | **Sí, hasta corregir H-02 y H-03** (riesgo de seguridad, no de certificación) |
| Aprobación comercial | Conforme | No |
| Revisión de la representación impresa | IMP-SP | NV |
| Declaración jurada final | Trámite | — |

**Lo que falta para un uso legítimo:**

1. Ejecutar el set de pruebas completo con un contribuyente real en TesteCF y luego en CerteCF.
2. Corregir H-02 y H-03.
3. Verificar los e-CF recibidos ante la DGII (H-04).
4. Leyenda y flujo de contingencia en la caja, o firma en el borde (H-05).
5. Definir la conservación (H-07).
6. Tener un procedimiento operativo para envíos fallidos y su monitoreo.

**Nota de mercado.** La DGII ofrece un Facturador Gratuito con certificados gratuitos (Avisos 15-25 y 19-25). Además, al corte, **no sanciona por el momento** a quienes no se incorporaron y aplazó al primer trimestre de 2027 los plazos de micro y pequeños. La urgencia de compra del segmento micro y pequeño **bajó**. La de grandes y medianos, ya obligados, **no**.

---

## 9. Evaluación como proveedor de servicios de facturación electrónica (PSFE)

Un **emisor** emite sus propios e-CF. Un **PSFE** es un emisor electrónico **autorizado por la DGII** para prestar el servicio a terceros (NG 10-21; Decreto 587-24; trámite y formulario FI-GDF-017 en `06-proveedores/` y `08-formularios/`).

| Requisito | Naturaleza | Estado |
|---|---|---|
| La empresa comercializadora es emisor electrónico autorizado | Legal | **No consta** |
| Solicitud, set de pruebas y autorización PSFE | Legal | **No consta** |
| Software conforme | Técnico | Estructura sí; aceptación NV |
| Emisión para múltiples contribuyentes, certificado por inquilino | Técnico | **Sí** (certificado por inquilino; receptor por RNC) |
| Flujo de delegación de roles (Instructivo de Delegaciones) | Operativo | **No** modelado |
| Custodia de certificados de terceros | Técnico | PARCIAL: AES-256-GCM con una sola clave de despliegue, sin KMS/HSM ni rotación demostrada |
| Disponibilidad, continuidad, respaldo y DR demostrables | Operativo | **No** |
| Monitoreo, alertas e incidentes | Operativo | **No** (métricas sin conectar) |
| Soporte, SLA, mesa de ayuda | Operativo | **No consta** |
| Seguridad del receptor multiinquilino | Técnico | **ERR** (H-02, H-03) |

**Conclusión: Virtex no puede operar ni anunciarse como PSFE.** Ruta realista: (1) certificar un cliente piloto como emisor; (2) certificar a la propia empresa como emisor (y facturar su suscripción con e-CF); (3) montar la operación (DR, KMS, SLA, soporte); (4) solicitar la autorización de PSFE.

---

## 10. Auditoría fiscal dominicana

### 10.1 Identificación

| Requisito | Estado | Evidencia |
|---|---|---|
| RNC (9) y cédula (11) con dígito verificador | IMP-V | `verify:fiscal-identity` ✓ |
| Identificador extranjero (E46/E47, 607) | IMP-SP | Constructor |
| Persona jurídica emisora electrónica (NG 02-2026) | IMP-SP | La exención se aplica a beneficiario sociedad con documento electrónico (`markets/queries/taxes.ts`) |
| Clasificación DGII por tamaño (para calendario y anticipos) | PARCIAL | El borrador de anticipos pide el tamaño MIPYMES; no hay atributo maestro |

### 10.2 Impuestos

| Tratamiento | Estado | Evidencia | Observación | Norma |
|---|---|---|---|---|
| ITBIS 18 % / 16 % / exento / tasa 0 | IMP-V | `taxes.ts`; `verify:invoicing` | — | Ley 253-12 |
| Propina legal 10 % (código 001) | IMP-SP | `serviceChargeRate` | Codificación a confirmar en certificación | Ley 16-92 |
| ISC | PARCIAL | El constructor emite el código de la Tabla I; las líneas sin código se rechazan | Sin tablas de tasas | CT Título IV |
| NC fuera de 30 días sin ITBIS | IMP-SP | `creditNoteTaxRefundWindowDays` | Consultas DGII 18-2024 y 5-2025 archivadas | Regl. 293-11 arts. 8, 28 |
| Retención ITBIS 30 % / 100 % entre sociedades por tipo de servicio | IMP-SP | `DO-ITBIS-30-PROF`, `-ALQ`, `DO-ITBIS-100-SEG`, `-COM` | — | NG 02-05, 07-09, 13-07 |
| Excepción NG 02-2026 | IMP-SP | `waivedForElectronicCompanyPayee` desde 2026-09-16 | — | NG 02-2026 |
| Retención ITBIS 100 % a personas físicas | IMP-SP [PC] | `DO-ITBIS-100-PF` | La base legal ya se corrigió; confirmar | Regl. 293-11 art. 25 |
| Retención ITBIS 30 % del Estado | IMP-SP | `DO-ITBIS-30-ESTADO` | — | Ley 253-12 |
| Retención ISR servicios de persona física 10 % → 15 % desde 1-jul-2026 | **IMP-V** contra el texto | `DO-ISR-10-SERV-PF` (hasta 2026-06-30), `DO-ISR-15-SERV-PF` | Coincide con el art. 17 lit. b (`Ley30-26_texto-publicado.txt:583-586`) | Ley 30-26 art. 17 |
| Retención ISR alquileres de persona física 15 % | PARCIAL | La casilla 1 del IR-17 lo conoce (`withholdings-ir17.ts:217`); el motor automático solo tiene el régimen de *servicios* | Si el alquiler se clasifica como servicio, el 15 % coincide; no hay régimen explícito | Ley 30-26 art. 17 lit. a |
| **Retención ISR del Estado** | **ERR [PC]** | `DO-ISR-5-ESTADO` (solo personas jurídicas) frente a `DO-ISR-15-SERV-PF` (incluye `GOVERNMENT`) | **H-06**: el lit. e dice 5 % «a personas físicas y jurídicas» | Ley 30-26 art. 17 lit. e |
| Pagos al exterior por concepto (27/15/30/2,7/10 %) | IMP-SP | `FOREIGN_REGIMES` | 30 % solo en el concepto general (interpretación declarada) | CT 305, 305-1, 305-2 |
| ISR de sociedades 27 % / 30 % transitorio | IMP-SP | `corporateIncomeTaxRate` | — | Ley 30-26 art. 15 |
| Anticipos (régimen 2026 y 2027) | IMP-SP | `income-tax-advances.ts` | No calcula la base de comisiones ni la reducción a solicitud | CT art. 314 |
| Impuesto a los activos | PARCIAL | Hoja Activo del IR-2 | Sin liquidación propia | Ley 557-05 |
| Depreciación fiscal y acelerada | IMP-V | `verify:fixed-assets` ✓ | Lista de bienes pendiente de la DGII | CT art. 287 |
| RST | **NO** | — | Un cliente en RST no puede usar el producto para su régimen | Decreto 265-19 [PC] |
| Recargos e interés indemnizatorio | **NO** (por diseño) | Los borradores avisan; remiten a la calculadora de la DGII | Aceptable | Ley 30-26 arts. 6-7 |

### 10.3 Formularios y formatos

| Formulario | Genera | Calcula | Estructura | Catálogos | Valida | Normativa 2026 | Prueba oficial | Estado |
|---|---|---|---|---|---|---|---|---|
| **606** | Sí | Sí | TXT, cotejado con las macros oficiales | Sí | Sí | NG 02-2026 | Unitarias e integración; **no** OFV | IMP-SP |
| **607** | Sí | Sí | TXT; tipo de ingreso = el del e-CF | Sí | Parcial | — | Ídem | IMP-SP |
| **608** | Sí | — | TXT | Sí | Parcial | — | Ídem | IMP-SP |
| **609** | Sí | Sí | 13 campos de la herramienta oficial | Países de la herramienta | Sí | Conceptos Ley 30-26 | Ídem | IMP-SP |
| **623** | Sí | Sí | Posicional, cabecera 50 y líneas 120, CRLF | — | Sí | — | `state-withholdings-623.spec.ts` | IMP-SP |
| **IT-1 + Anexo A** | Borrador | Sí | Casillas del instructivo 2020, ed. 21-jul-2026 | — | Rechaza lo que no sabe | Recargos Ley 30-26 avisados | `itbis-it1.spec.ts` (16 casos a mano) | **IMP-SP (borrador)** |
| **IR-17** | Borrador | Sí | Plantilla 2026, casillas 1-37 | — | Señala tasas no vigentes | Sí | `withholdings-ir17.spec.ts` | IMP-SP (borrador) |
| **IR-3** | Conciliación | Sí | La OFV lo arma desde el SUIR | — | — | — | `payroll-ir3.spec.ts` | IMP-SP |
| **IR-2** | Borrador | Casillas A, B, 1-33 y hoja Activo | Plantilla 2026 | — | Rechaza si el catálogo no está clasificado | 27/30 % | `income-tax-ir2.spec.ts` | IMP-SP (borrador); **H-08** |
| **Anticipo ISR** | Borrador | Sí | — | — | — | Regímenes 2026 y 2027 | `income-tax-advances.spec.ts` | IMP-SP |
| **IR-1** | No | — | — | — | — | — | — | **NO** |
| **IR-18** | No | — | — | — | — | — | — | **NO** |
| **TSS AM / Novedades** | Sí | Sí | Según las plantillas oficiales v5.5/v5.3 e instructivo v2.0 | — | Rechaza trabajadores sin identificación | Topes 2026 | Unitarias; **sin carga real** | IMP-SP |

> Generar un TXT o un borrador no equivale a una declaración válida. **Ningún archivo consta como aceptado por la DGII o la TSS**, y los borradores requieren revisión de un contador.

---

## 11. Auditoría contable

| Área | Estado | Evidencia |
|---|---|---|
| Plan de cuentas DO, diarios, períodos | IMP-V | `verify:markets` ✓ (19 mercados), `verify:provisioning` ✓ |
| Partida doble en unidades menores | IMP-V | `common/money.ts`; `verify:journal-api` en CI |
| Asientos automáticos (ventas, compras, cobros, caja, devoluciones) | IMP-V | `verify:invoicing`, `verify:purchasing`, `verify:collections` ✓ |
| Diario, mayor, balanza, estados financieros | IMP-V / IMP-SP | `verify:ledger` ✓ («UNA EMPRESA NUEVA LLEVA, REORGANIZA Y CIERRA SUS LIBROS») |
| Revaluación cambiaria (no realizada / realizada) | IMP-V | `verify:ledger` ✓ |
| Activos fijos y depreciación | IMP-V | `verify:fixed-assets` ✓ |
| Inventario y costo (kárdex, devoluciones al costo) | PARCIAL | Devoluciones del POS al costo del kárdex; auditoría interna 52/100 |
| Conciliación bancaria | IMP-SP | Por importación |
| Cierre y períodos | IMP-V | `verify:ledger` |
| Integración contabilidad ↔ impuestos | **IMP-SP (mejoró)** | IT-1, IR-17 e IR-2 leen libros y documentos guardados |
| Trazabilidad / auditoría de cambios | IMP-SP | `audit_logs` transaccional; retención e índices pendientes (auditoría interna) |

**Valoración:** sigue siendo la parte más sólida. Ahora alimenta las declaraciones. El límite está en la multimoneda operativa y en que un contador valide los borradores.

---

## 12. Auditoría técnica

### 12.1 Arquitectura

- Monolito modular con **paquete por mercado** y contratos comunes. Las correcciones de estos días (receptor, contingencia, NG 02-2026) entraron sin romper la neutralidad por país (`verify:country-neutrality` ✓, `verify:boundaries` ✓ con su línea base).
- El constructor e-CF ya no es «uno para todos»: el orden y la presencia de los elementos **se derivan del XSD de cada tipo** (`dgii-xsd.ts`). Con eso se corrige el error de diseño señalado el 10-dic.
- **Debilidad de diseño (H-05):** la firma vive solo en el servidor. Eso impide la contingencia por conectividad que prevé la DGII (e-CF firmado sin conexión) y obliga a usar la serie B.
- **Debilidad de diseño (H-03):** un secreto caro de derivar (scrypt) se recalcula en cada uso, incluso desde endpoints públicos. Lo correcto es derivar una vez por registro y guardar en caché el material descifrado, con tiempo de vida, o usar un KMS.

### 12.2 Calidad del código

TypeScript estricto. Comentarios que explican el *porqué* con cita normativa. Utilidades centralizadas. Escáner XML lineal (`xml-scan.ts`) contra ReDoS, y límite de 2 MB por documento recibido (`upload-policy.ts:183`). Se nota deuda de velocidad: en dos días entraron decenas de miles de líneas y el último commit dejó deriva de esquema. Hay 484 y 464 advertencias de lint en dos proyectos (log de CI).

### 12.3 Base de datos

| Aspecto | Estado | Evidencia |
|---|---|---|
| Migraciones desde cero | IMP-V | 249 aplicadas; `verify:migration-identities` ✓ |
| Ruta de actualización | IMP-V | `verify:upgrade-path` ✓ |
| **Deriva esquema ↔ entidades** | **ERR** | **H-01** |
| RLS | IMP-V | `verify:rls` ✓; tablas nuevas (`received_fiscal_documents`, `pos_offline_numbers`) con política |
| Guardas «mismo inquilino» en FK | IMP-V | Migración `SameTenantGuardsTillAndContingency`; `virtex_install_same_tenant_guards()` |
| Respaldos y DR | **NO evidenciado** | Ni `pg_dump`/PITR ni procedimiento de restauración en el repositorio o en `DEPLOYMENT.md` |
| Conservación de documentos fiscales | **NO** | H-07 |

### 12.4 Rendimiento y escalabilidad

- Sin pruebas de carga nuevas. La única medición es la de H-03 (≈85 ms síncronos por petición pública).
- La validación XSD cuesta ≈50 ms por documento, según el propio servicio, en el hilo principal. A gran volumen de emisión o recepción hacen falta *workers* dedicados.
- `MetricsModule` y `MetricsService` existen, pero no hay controlador ni registro: **sin métricas expuestas**.
- **Rendimiento: No verificable. Escalabilidad: diseño apto para PYMES, sin evidencia a escala.**

### 12.5 APIs e integraciones

REST con DTO validados e idempotencia. **Integración DGII**: completa en código, sin prueba real. **TSS**: formato oficial, sin carga real. **Pasarelas locales**: no existen. **OpenAPI pública**: NV (Swagger declarado en los controladores).

### 12.6 DevOps y CI/CD

| Aspecto | Estado | Evidencia |
|---|---|---|
| **CI de `main`** | **ROJO** | Run `48917130042` (commit `48d9edbd`, 2026-12-12): fallan `nx run-many … api:test` y `npm run check:schema-drift`. Los runs de la rama del PR quedaron cancelados uno tras otro y el único completo (`637a309e`) falló en `api:test` y en `verify:fixed-assets`. **Se fusionó a `main` sin un CI verde.** |
| CodeQL | Verde | Run del mismo commit: *success* |
| Verificaciones locales con base real | 18/19 OK | Solo falla `check:schema-drift` (`evidencias/verificaciones.txt`) |
| Pruebas fiscales locales | 749/749 (62 suites) | einvoicing, markets/do, pos, accounts-payable, compliance |
| Suite completa del backend (local) | **429/429 suites en verde** (304 en la primera pasada; las 125 restantes, 1.175 pruebas, repetidas tras reiniciar el PostgreSQL local) | `evidencias/verificaciones.txt` |
| `api:test` en CI | **Falla sin resumen**: 4 suites `PASS` y el proceso termina | El registro no permite atribuirlo a una prueba. Es compatible con una terminación del proceso de Jest (memoria o tiempo) en el *runner*. Hay que reproducirlo en CI con `--logHeapUsage` y `-w` acotado |
| Dependencias de producción | 0 críticas, 0 altas, 49 moderadas | `npm audit --omit=dev`; `verify:dependency-advisories` ✓ con aceptaciones documentadas |
| CD / IaC / contenedores API y web | **NO** | Solo `apps/ai-engine/Dockerfile` y `docker-compose.test.yml` |
| Monitoreo y alertas | **NO** | §12.4 |
| Backups / DR / rollback | **NO evidenciado** | — |

**Hallazgo de proceso:** el PR #197 se fusionó a `main` con el CI cancelado o en rojo. Es la misma práctica que la auditoría interna del 7-nov ya había señalado.

---

## 13. Auditoría de seguridad

> Evaluación de diseño y código, con las verificaciones del propio proyecto ejecutadas. **Sin pentest. No se declara el sistema seguro.**

| Control | Estado | Evidencia |
|---|---|---|
| Autenticación de usuarios | Fuerte | `verify:auth-contract` ✓ (cookies httpOnly, CSRF rotado, refresh rotado, step-up, paridad de respuestas, revocación) |
| Autorización / RBAC | Fuerte | Guard con denegación por defecto; rutas públicas del receptor marcadas `@Public` y `@SkipCsrf` de forma explícita y justificada |
| Aislamiento entre inquilinos | Verificado | `verify:rls`, `verify:tenancy`, `verify:tenant-scope` ✓; el receptor resuelve el inquilino por RNC y opera dentro de `withTenant` |
| **Autenticidad de documentos recibidos** | **Deficiente** | **H-02** |
| **Disponibilidad ante abuso** | **Deficiente** | **H-03**; *throttling* por ruta e IP sin límite global |
| Autenticación de contrapartes (semilla) | Buena | HMAC con TTL 5 min, uso único en Redis, cadena de CA, JWT de 1 h con clave HKDF (`dgii-receptor-auth.service.ts`) |
| XML externo (XXE, ReDoS, tamaño) | Bueno | Validador libxml2 en wasm (sin acceso a archivos); escaneo lineal; 2 MB máx. |
| Custodia de certificados | Parcial | AES-256-GCM + scrypt con sal por registro; clave única por despliegue; sin KMS/HSM |
| Gestión de secretos | Buena en arranque | Producción exige todos los secretos |
| Inyección SQL | Bueno (diseño) | Consultas parametrizadas en los puntos revisados (`dgii-receptor.service.ts:286-289`) |
| XSS / CSRF / sesiones / archivos | Bueno | Sin cambios desde el 10-dic |
| Enumeración | Bajo | **H-09** |
| Dependencias | Bueno | 0 altas o críticas en producción |

| Sev. | Vulnerabilidades identificadas (sin pentest) |
|---|---|
| ALTA | H-02 (confianza en cualquier firma), H-03 (DoS sin autenticación) |
| MEDIA | H-04 (crédito de ITBIS sobre e-CF no verificado), H-07 (conservación y respaldo) |
| BAJA | H-09 (enumeración de clientes por RNC) |

---

## 14. Preparación para el mercado dominicano y evaluación comercial

### 14.1 Adaptación

| Aspecto | Estado |
|---|---|
| Español, DOP, formatos de fecha y número, reloj fiscal en la zona del emisor | IMP-V |
| RNC/cédula, tipos de comprobante B y E, secuencias por rango y vencimiento | IMP-V |
| e-CF (emisión, recepción, contingencia, POS) | IMP-V en estructura; NV en aceptación |
| Formatos DGII y TSS | IMP-SP |
| Onboarding fiscal (alta con plan DO, impuestos, diarios, períodos) | IMP-V (`verify:provisioning`) |
| Ajustes > Fiscal (URLs del receptor, autenticación declarada) | IMP-SP |
| Soporte, SLA, documentación de usuario en RD, contratos, política de privacidad conforme a la Ley 172-13 [PC] | **No consta** |
| Facturación de la propia suscripción con e-CF | **No consta** |

### 14.2 ¿Como qué puede venderse?

| Categoría | Veredicto hoy | Condición para vender |
|---|---|---|
| Software de facturación | **No**, salvo piloto | En RD la facturación de un contribuyente obligado es electrónica: hace falta al menos un cliente certificado |
| Sistema administrativo | **Piloto controlado** | CI verde, respaldos y DR |
| Sistema contable | **Piloto controlado, con contador** | Validación de los borradores IT-1, IR-17 e IR-2 por un contador |
| ERP | **No** | Además, cerrar los módulos «construidos y no conectados» de la auditoría interna |
| Software de facturación electrónica | **No todavía** | Certificación de un piloto en CerteCF; corregir H-02 a H-04 |
| Plataforma SaaS empresarial | **No** | Operación demostrable: DR, métricas, alertas, SLA |
| PSFE | **No**: ni técnica ni legalmente | Autorización de la DGII |

### 14.3 Afirmaciones comerciales

| Se puede decir (con evidencia) | No debe decirse hasta cumplir |
|---|---|
| «Genera los 10 tipos de e-CF, el RFCE y los eventos (ACECF, ANECF, ARECF) conforme a los esquemas XSD oficiales de la DGII» | «Certificado por la DGII», «homologado», «aprobado por la DGII» |
| «Incluye los servicios de receptor que exige la Descripción Técnica» | «Proveedor autorizado de facturación electrónica» o «PSFE» |
| «Formatos 606, 607, 608, 609 y 623 con el diseño de las herramientas oficiales» | «Declaraciones listas para presentar», «IT-1 / IR-17 / IR-2 automáticos» |
| «Borradores de IT-1, IR-17, IR-2 e IR-3 para revisión del contador» | «Cumple el 100 % de la normativa dominicana» |
| «Incorpora la Ley 30-26 y la NG 02-2026» | «Seguro», «alta disponibilidad», «respaldos garantizados» |
| «Aislamiento por empresa verificado en base de datos» | «Escalable para grandes contribuyentes» |

---

## 15. Matriz de cumplimiento normativo

| ID | Norma | Artículo / sección | Requisito | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|---|
| N-01 | Ley 32-23 | art. 2, 37 | Emitir e-CF en calendario | IMP-V (estructura) / NV (aceptación) | §7.1 | Sin certificación |
| N-02 | Decreto 587-24 | arts. 40-43 | Contingencia | IMP-SP | `FiscalContingencyService` | H-05 |
| N-03 | NG 01-2020 | art. 8 | Acuse de recibo y aprobación comercial | IMP-SP | Receptor | H-02 |
| N-04 | Descripción Técnica Emisores | servicios receptor | Exponer recepción y aprobación comercial | IMP-SP | Controlador | H-03 |
| N-05 | Descripción Técnica Servicios DGII | FC | RFCE a `fc.dgii.gov.do` < RD$250.000 | IMP-V (estructura) | `dgii-endpoints.ts:49` | Sin prueba real |
| N-06 | XSD v1.0 | — | Estructura | IMP-V | 23/23 | — |
| N-07 | Ley 126-02 | — | Firma con certificado acreditado; verificar la de terceros | PARCIAL | `ecf-signer.service.ts:66-81` | H-02 |
| N-08 | Aviso 14-26 | — | Solo e-CF desde 1-nov-2026 (GL/M) | IMP-V | POS y facturación | — |
| N-09 | Ley 30-26 | art. 17 (CT 309) | 15 % servicios y alquileres PF; 5 % del Estado | PARCIAL [PC] | `taxes.ts` | H-06 |
| N-10 | Ley 30-26 | arts. 15, 20-24 | ISR 27/30 %, exterior, anticipos, depreciación | IMP-SP | `income-tax-advances.ts`, `taxes.ts` | — |
| N-11 | NG 02-2026 | artículo único | Exención de retenciones a PJ con e-CF | IMP-SP | `taxes.ts` | — |
| N-12 | NG 02-05, 07-09, 13-07 | — | Retenciones ITBIS entre sociedades | IMP-SP | `taxes.ts` | — |
| N-13 | NG 07-2018 | — | 606/607/608/609 | IMP-SP | `markets/do/returns/` | Sin OFV |
| N-14 | Instructivo IT-1 2020 (ed. 21-jul-2026) | — | Casillas IT-1 | IMP-SP | `itbis-it1.ts` | Borrador |
| N-15 | Plantilla IR-17 2026 | — | Casillas 1-37 | IMP-SP | `withholdings-ir17.ts` | Borrador |
| N-16 | Resolución TSS 01-2025 | — | Topes 2026 | IMP-V | Migración `1789390000000` | — |
| N-17 | Ley 87-01 | — | Aportes SDSS | IMP-SP | Nómina | Sin SUIR real |
| N-18 | CT art. 50 [PC] | — | Conservación de documentos (10 años) | NO | — | H-07 |
| N-19 | NG 10-21 | — | Autorización PSFE | NO | — | — |
| N-20 | Decreto 265-19 [PC] | — | RST | NO | — | — |

---

## 16. Matriz de evidencias

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente oficial o técnica | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| E-01 | e-CF | 10 tipos validan contra el XSD | IMP-V | `evidencias/resultado-validacion.txt` (18 e-CF) | `05-xsd/e-CF 31…47 v.1.0.xsd` | — | — |
| E-02 | e-CF | RFCE valida | IMP-V | Ídem (3 RFCE); `verify:ecf` (firmado) | `RFCE 32 v.1.0.xsd` | — | — |
| E-03 | e-CF | ACECF y ANECF firmados validan | IMP-V | `verify:ecf` | `ACECF v.1.0.xsd`, `ANECF v.1.0.xsd` | — | — |
| E-04 | e-CF | XSD obligatorio antes de firmar | IMP-V | `dgii.adapter.ts:127,264` | — | — | — |
| E-05 | e-CF | Firma propia verifica | IMP-V | `verify:ecf` | Firmado de e-CF (`02-instructivos/`) | — | — |
| E-06 | Receptor | Verificar autenticidad del emisor | ERR | `ecf-signer.service.ts:66-81`; `dgii-receptor.service.ts:118,171` | Ley 126-02; NG 01-2020 | Sin cadena ni RNC | ALTO |
| E-07 | Receptor | Disponibilidad | ERR | `certificate-vault.service.ts:64,157`; `dgii-receptor.service.ts:284-303`; benchmark | OWASP API4:2023 | 85 ms síncronos sin autenticar | ALTO |
| E-08 | Receptor | Autenticación opcional | IMP-SP | `dgii-receptor-auth.service.ts:195` | Descripción Técnica Emisores | — | — |
| E-09 | CxP | e-CF recibido → factura | IMP-SP | `received-bills.service.ts` | — | Sin consulta a la DGII | MEDIO |
| E-10 | POS | E32/E31 en caja | IMP-SP | `markets/do/documents.ts:92-95`; `pos.service.ts:428-433` | Aviso 14-26 | — | — |
| E-11 | POS | Contingencia sin conexión | PARCIAL | `pos-offline-numbers.service.ts` | Instructivo de Contingencia | Sin e-CF sin conexión | MEDIO |
| E-12 | Impuestos | ISR PF 15 % desde 1-jul-2026 | IMP-V vs texto | `taxes.ts` (`DO-ISR-15-SERV-PF`) | `Ley30-26_texto-publicado.txt:583` | — | — |
| E-13 | Impuestos | ISR del Estado 5 % a PF y PJ | ERR [PC] | `taxes.ts` | `Ley30-26_texto-publicado.txt:607-616` | H-06 | MEDIO |
| E-14 | Impuestos | NG 02-2026 | IMP-SP | `taxes.ts` (`NG_02_2026`) | `NormaGeneral02-26_…pdf` | — | — |
| E-15 | Formularios | 606-609, 623 | IMP-SP | `markets/do/returns/*.ts`; suites Jest | `10-formatos-envio/core/` | Sin OFV | MEDIO |
| E-16 | Formularios | IT-1, IR-17, IR-2, IR-3 | IMP-SP (borrador) | `itbis-it1.ts`, `withholdings-ir17.ts`, `income-tax-ir2.ts`, `payroll-ir3.ts` | `12-declaraciones/` | Revisión de contador | MEDIO |
| E-17 | Formularios | Declaración de cobertura coherente | ERR | `markets/do/returns.ts:15` | — | H-08 | BAJO |
| E-18 | BD | Esquema = entidades | ERR | `check:schema-drift` rc=1 | — | H-01 | ALTO |
| E-19 | BD | RLS | IMP-V | `verify:rls` ✓ | — | — | — |
| E-20 | Contabilidad | Libros y cierre | IMP-V | `verify:ledger` ✓ | — | — | — |
| E-21 | Integración | Ventas → libros | IMP-V | `verify:invoicing` ✓ | — | — | — |
| E-22 | Integración | Compras y cobros → libros | IMP-V | `verify:purchasing`, `verify:collections` ✓ | — | — | — |
| E-23 | Seguridad | Contrato de autenticación | IMP-V | `verify:auth-contract` ✓ | OWASP ASVS V2/V3 | — | — |
| E-24 | Dependencias | Sin altas o críticas en producción | IMP-V | `npm audit --omit=dev` | — | 49 moderadas | BAJO |
| E-25 | DevOps | CI verde en `main` | ERR | Run `48917130042` | — | Fusión sin verde | ALTO |
| E-26 | DevOps | Métricas | DOC | `metrics/` sin controlador | — | — | MEDIO |
| E-27 | DevOps | Respaldo y DR | NO | — | — | H-07 | CRÍTICO para SaaS |
| E-28 | Documental | Integridad del archivo normativo | IMP-V | `sha256sum -c` 226/226 | `SHA256SUMS.txt` | — | — |
| E-29 | Certificación | e-CF aceptado por la DGII | NO | — | Proceso de Certificación (`03-…`) | C-09 | CRÍTICO |

---

## 17. Matriz de puntuaciones

| # | Área | 10-dic | **Hoy** | Justificación y evidencias | Deficiencias y riesgos | Recomendación |
|---|---|---|---|---|---|---|
| 1 | Completitud funcional | 5 | **7** | Ciclo e-CF completo, receptor, contingencia, POS electrónico, declaraciones DO (§6, §10) | IR-1, IR-18, RST; módulos no conectados | Cerrar los faltantes DO |
| 2 | Robustez | 5 | **6** | 18/19 verificaciones con base real; 749/749 pruebas fiscales | CI rojo; H-01; H-05 | CI obligatorio para fusionar |
| 3 | Madurez del producto | 4 | **5** | Diseño maduro | Cero clientes certificados; sin operación real | Piloto |
| 4 | Arquitectura | 7 | **7** | Paquetes por mercado; XSD como fuente del constructor | Firma solo en servidor; derivación de claves en cada uso | §19 |
| 5 | Calidad del código | 7 | **7** | Estricto, documentado, citas normativas | Velocidad > control (H-01); ≈950 advertencias de lint | Revisión obligatoria |
| 6 | Seguridad | 7 | **6** | RLS, autenticación y dependencias bien | H-02, H-03 en superficie pública nueva; sin pentest | Fase 1 y pentest |
| 7 | Escalabilidad | 5 | **5** | Diseño apto para PYMES | Sin evidencia; XSD y firma en el hilo principal | *Workers* y carga |
| 8 | Rendimiento | NV | **No verificable** | Solo el microbenchmark de H-03 | Sin pruebas de carga | Pruebas de carga |
| 9 | Mantenibilidad | 7 | **7** | Reglas con vigencia, verificaciones propias | Amplitud (19 mercados) | Priorizar DO |
| 10 | Base de datos | 7 | **6** | 249 migraciones, RLS, guardas de inquilino | H-01; sin DR | Migración correctiva; PITR |
| 11 | APIs e integraciones | 5 | **6** | DGII completa en código | Sin transmisión real; sin pasarelas | Certificación |
| 12 | DevOps | 3 | **3** | CI rico en puertas | Rojo; sin CD, IaC, métricas, DR | Fase 1 y 3 |
| 13 | Calidad contable | 7 | **7** | `verify:ledger/invoicing/purchasing/collections` ✓ | Multimoneda; validación por contador | — |
| 14 | Cumplimiento tributario DO | 4 | **6** | Ley 30-26 y NG 02-2026 modeladas | H-06; RST; sin validación profesional | Contador |
| 15 | Formularios fiscales | 4 | **6** | 606-609 y 623 archivos; IT-1, IR-17, IR-2 e IR-3 borradores | IR-1, IR-18; sin OFV | Pruebas OFV |
| 16 | Facturación electrónica | 2 | **7** | 23/23 XSD; ciclo completo | Sin aceptación de la DGII; H-02 a H-04 | Certificación |
| 17 | Preparación como emisor | 2 | **5** | Puede iniciar la certificación | No certificado | Piloto TesteCF/CerteCF |
| 18 | Preparación como PSFE | 1 | **2** | Multiinquilino con certificado por inquilino | Sin autorización ni operación | Ruta §9 |
| 19 | Adaptación al mercado DO | 5 | **7** | §14.1 | Soporte, contratos, Ley 172-13 | Fase 5 |
| 20 | Preparación comercial | 3 | **4** | Afirmaciones legítimas disponibles (§14.3) | Impedimentos de §18 | Fases 1-5 |

**Media simple** (19 áreas calificadas): **5,9**. **Ponderada** (doble peso a 2, 6, 12, 14, 16, 17 y 20, que condicionan una venta legal y segura): **5,6 / 10**.

---

## 18. Análisis de riesgos

| ID | Sev. | Descripción | Evidencia | Consecuencia | Prob. | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|---|---|
| R-01 | **CRÍTICO** | Ningún e-CF aceptado por la DGII; ningún cliente certificado | E-29 | El cliente no puede emitir legalmente con Virtex | Cierta | Muy alto | 1 | Piloto TesteCF → CerteCF |
| R-02 | **CRÍTICO** | Sin respaldo, DR ni conservación de documentos fiscales en un SaaS | E-27, H-07 | Pérdida irrecuperable de libros y e-CF; incumplimiento de conservación | Media | Muy alto | 1 | PITR, restauración probada, retención de 10 años [PC] |
| R-03 | ALTO | Receptor confía en cualquier firma | H-02 | Compras falsas, rechazos comerciales falsos | Media | Alto | 1 | Cadena de CA DO, vínculo del certificado con el `RNCEmisor`, rechazo con motivo 2 |
| R-04 | ALTO | DoS sin autenticación | H-03 | Caída de la API para todos los inquilinos | Media-alta | Alto | 1 | Caché del certificado descifrado con TTL; validar el formato antes de cargar nada; límite global; *worker* aparte para el receptor |
| R-05 | ALTO | CI rojo; fusión sin verde; deriva de esquema | H-01, E-25 | Regresiones en producción; migraciones divergentes | Cierta | Alto | 1 | Migración correctiva; protección de rama con checks obligatorios |
| R-06 | MEDIO | Crédito de ITBIS sobre e-CF recibidos no verificados | H-04 | Ajustes fiscales y recargos | Media | Medio | 2 | Consultar estado/timbre en la DGII antes de habilitar «Registrar factura» |
| R-07 | MEDIO | Caja sin conexión sin contingencia declarada | H-05 | Tickets entregados que el servidor rechaza | Media | Medio | 2 | Bloquear la venta sin conexión si no hay contingencia declarada vigente, o firma en el borde |
| R-08 | MEDIO | Retenciones del Estado a personas físicas | H-06 | Retención de más (15 % frente a 5 %) | Media | Medio | 2 | Confirmar con la DGII o un contador; régimen explícito por pagador |
| R-09 | MEDIO | Borradores fiscales sin validación profesional | E-16 | Declaraciones erróneas del cliente | Media | Medio | 2 | Validación por contador y casos reales |
| R-10 | MEDIO | Sin métricas ni alertas | E-26 | Fallos de envío a la DGII no detectados | Alta | Medio | 2 | Conectar métricas y alertas de la outbox fiscal |
| R-11 | MEDIO | Cambios de calendario e-CF para micro y pequeños (1T-2027) | §4.1 | Planes comerciales mal dimensionados | Alta | Medio | 3 | Seguir los avisos DGII; enfocar en grandes y medianos |
| R-12 | BAJO | Enumeración de clientes por RNC | H-09 | Fuga de la cartera | Media | Bajo | 4 | Respuesta uniforme o rutas con identificador opaco |
| R-13 | BAJO | Contradicciones de documentación | H-08, H-10 | Pérdida de confianza en las afirmaciones internas | Alta | Bajo | 4 | Corregir |

---

## 19. Roadmap

> Las estimaciones son **preliminares**. Suponen un equipo de 2-3 desarrolladores con experiencia en el código y un contador dominicano a tiempo parcial. No incluyen los tiempos de respuesta de la DGII.

### Fase 1: Correcciones críticas (2-4 semanas)

| # | Prior. | Tarea | Problema | Depende de | Complejidad | Criterio de aceptación | Evidencia de cierre |
|---|---|---|---|---|---|---|---|
| 1.1 | P0 | Migración que alinee `pos_offline_numbers` con su entidad (o relaciones en la entidad) y reparar `api:test` | H-01, CI rojo | — | Baja (≤1 día) | `check:schema-drift` rc=0; CI de `main` verde | Run verde enlazado |
| 1.2 | P0 | Protección de `main`: checks requeridos, prohibido fusionar en rojo o cancelado | Proceso | 1.1 | Baja | Configuración de rama | Captura de la regla |
| 1.3 | P0 | Verificación de firmas de terceros: cadena a `SIGNING_TRUSTED_CA_BUNDLE_DO`, vigencia en la fecha de firma, RNC del certificado = `RNCEmisor` (ACECF: = `RNCComprador`) | H-02 | — | Media (3-5 días) | Prueba: un e-CF firmado con certificado autofirmado devuelve ARECF motivo 2; un ACECF de un tercero se rechaza | Spec y prueba HTTP |
| 1.4 | P0 | Receptor resistente al abuso: validar RNC y forma antes de cargar el certificado; caché del material descifrado con TTL; `scrypt` asíncrono o derivación una vez por registro; límite global; opcionalmente proceso aparte | H-03 | — | Media (3-5 días) | p99 del hilo principal < 10 ms por petición rechazada; prueba de carga de 1.000 req/min sin degradar otras rutas | Informe de carga |
| 1.5 | P0 | Respaldo PITR y restauración probada, con RPO/RTO definidos | R-02 | Infraestructura | Media | Restauración completa ensayada y cronometrada | Acta del ensayo |
| 1.6 | P0 | Piloto de certificación con un contribuyente real (TesteCF → CerteCF) | R-01 | 1.3, 1.4 | Alta (4-8 semanas calendario) | Set de pruebas superado; autorización como emisor | Constancia DGII |

### Fase 2: Cumplimiento fiscal y normativo (4-8 semanas)

| # | Prior. | Tarea | Criterio de aceptación |
|---|---|---|---|
| 2.1 | P1 | Consulta de estado/timbre en la DGII de los e-CF recibidos antes de registrar la compra (H-04) | Un e-CF desconocido por la DGII no se puede registrar como crédito |
| 2.2 | P1 | Resolver H-06 con la DGII o un contador; régimen explícito para alquileres de personas físicas | Caso documentado con su fuente |
| 2.3 | P1 | Caja sin conexión: bloquear o advertir sin contingencia declarada; evaluar firma en el borde (H-05) | Ninguna venta sin conexión se rechaza al sincronizar sin aviso previo |
| 2.4 | P1 | Validación por contador de IT-1, IR-17, IR-2 e IR-3 con 3 empresas reales | Acta firmada por el contador |
| 2.5 | P1 | Carga de 606-609 y 623 en las herramientas oficiales y en la OFV de prueba | Acuses de la OFV |
| 2.6 | P1 | Carga de AM y Novedades en el SUIR | Acuse TSS |
| 2.7 | P2 | RST, IR-1 e IR-18 si el segmento objetivo los necesita | Borradores con pruebas |
| 2.8 | P2 | Política de conservación de e-CF y documentos (H-07) | Política aprobada por un abogado; implementación con pruebas |
| 2.9 | P2 | Corregir H-08 y H-10 | Cobertura coherente; evidencia reproducible |

### Fase 3: Robustecimiento tecnológico (6-10 semanas)

Contenedores e IaC de la API y la web; despliegue automatizado con *rollback*; métricas conectadas (`MetricsModule`) con alertas de la outbox fiscal (envíos pendientes, rechazados, contingencias abiertas); validación XSD y firma en *workers*; KMS o HSM para la clave de certificados con rotación; pentest externo; pruebas de carga con volumen de grandes contribuyentes.

### Fase 4: Maduración del producto (8-12 semanas)

Cerrar los módulos «construidos y no conectados» de la auditoría interna; multimoneda en CxC/CxP; pasarelas locales (Azul, CardNet); tablas de ISC; flujo de delegación de roles DGII; importación masiva asíncrona.

### Fase 5: Preparación comercial (paralela a las fases 3-4)

Contratos y SLA; política de privacidad (Ley 172-13 [PC]); mesa de ayuda con procedimiento de incidentes ante la DGII; manuales de usuario en RD; facturación de la suscripción con e-CF propio; certificación de la empresa como emisor; solo después, si se busca, el trámite de PSFE (FI-GDF-017).

---

## 20. Calificación global, clasificación y dictamen final

### Calificación global

**5,6 / 10** ponderada (media simple 5,9). El 10-dic era 4,5.

### Clasificación comercial

**MVP EN DESARROLLO (avanzado).**

Por qué no **PROTOTIPO**: el núcleo fiscal dominicano está implementado, conforme a los esquemas oficiales y verificado contra una base de datos real. No es una maqueta.

Por qué no **COMERCIALIZABLE CON LIMITACIONES**: persisten impedimentos críticos (§18):

- R-01: ningún e-CF aceptado por la DGII, en un mercado donde la emisión electrónica es obligatoria para grandes y medianos.
- R-02: sin respaldo ni conservación en un SaaS que custodiará libros y comprobantes fiscales.
- R-03 y R-04: dos vulnerabilidades altas en la superficie pública que el propio cumplimiento obliga a exponer.
- R-05: CI rojo en `main`.

Con la Fase 1 completa (en especial **un cliente certificado** y **DR probado**), el producto pasaría razonablemente a **COMERCIALIZABLE CON LIMITACIONES** para PYMES y medianas empresas, con acompañamiento contable.

### Dictamen

1. **Técnicamente**, Virtex es hoy un ERP con facturación electrónica dominicana **completa en código y conforme a los XSD oficiales**, verificado con un motor independiente, y con un motor tributario actualizado a la Ley 30-26 y la NG 02-2026. La mejora desde el 10-dic es sustancial y está **demostrada**, no solo afirmada.
2. **Fiscalmente**, el producto **no ha demostrado** que la DGII acepte sus comprobantes ni que la OFV y el SUIR acepten sus archivos. Los borradores de declaraciones son útiles, pero deben pasar por un contador.
3. **Operativamente**, **no está listo para custodiar información fiscal de terceros**: faltan respaldos y DR probados, monitoreo y un CI que impida fusionar en rojo.
4. **Legalmente**, **no está autorizado como PSFE**, y la empresa no debe presentarse así. Que un cliente use Virtex como su sistema emisor depende de que **ese cliente** supere la certificación de la DGII.
5. **Comercialmente**, lo razonable hoy es un **piloto controlado** con uno o dos clientes medianos, ya obligados a emitir e-CF, acompañados en la certificación, con contrato de piloto y sin las afirmaciones de la columna derecha del §14.3. El lanzamiento general no es razonable antes de cerrar la Fase 1.

---

## 21. Fuentes

### 21.1 Oficiales archivadas en el repositorio (integridad verificada: `sha256sum -c`, 226/226)

| Documento | Institución | Fecha | Ruta | Uso |
|---|---|---|---|---|
| Ley 32-23 de Facturación Electrónica | Congreso Nacional | 16-may-2023 | `07-marco-legal/Ley32-23_facturacion-electronica.pdf` | Obligatoriedad, calendario |
| Decreto 587-24 | Poder Ejecutivo | 10-oct-2024 | `07-marco-legal/Decreto587-24.pdf` | Contingencia, prórroga única |
| NG 01-2020; NG 10-21; NG 05-19; NG 06-18 | DGII | 2018-2021 | `07-marco-legal/` | e-CF, PSFE, tipos |
| Avisos 25-25, 14-25, 06-26, 14-26 | DGII | 2025-2026 | `07-marco-legal/` | Calendario |
| Ley 30-26 (texto oficial y texto publicado) | Congreso Nacional | 18-jun-2026 | `09-normativa-complementaria/Ley30-26_*` | Retenciones, ISR, anticipos |
| NG 02-2026 | DGII | 16-sep-2026 | `09-normativa-complementaria/NormaGeneral02-26_*` | Exención de retenciones |
| NG 02-05, 07-09, 01-11, 08-04, 07-07; Reglamento 293-11 | DGII / PE | 2004-2011 | `09-normativa-complementaria/` | Retenciones ITBIS |
| Descripción Técnica Servicios DGII; Emisores Electrónicos | DGII | 29-may-2026 | `01-tecnica/` | Transporte, receptor |
| XSD v1.0 (15 esquemas) | DGII | 16-oct-2025; 33/34 01-abr-2026 | `05-xsd/` | Estructura |
| Instructivo de Contingencia de FE | DGII | 15-oct-2026 | `02-instructivos/` | Contingencia |
| Proceso de Certificación (emisor y PSFE) | DGII | 2025 | `03-certificacion-emisores/` | §8, §9 |
| Formatos 606, 607, 608, 609, 623 | DGII | varias | `10-formatos-envio/core/` | §10.3 |
| Instructivo IT-1 2020 (ed. 21-jul-2026); IR-17 2026; IR-2 2026; IR-3 2026 | DGII | 2026 | `12-declaraciones/` | §10.3 |
| Instructivo AM/Novedades v2.0 y plantillas TSS | TSS | 2026 | `13-seguridad-social/` | Nómina |

### 21.2 Web, consultadas el 2026-12-12

| Fuente | Tipo | Dato |
|---|---|---|
| [DGII: emisión exclusiva para Grandes Locales y Medianos desde noviembre](https://dgii.gov.do/noticias/Paginas/DGII-informa-emision-exclusiva-de-facturas-electronicas-para-Grandes-Locales-y-Medianos-contribuyentes-desde-noviembre.aspx) | Oficial | Aviso 14-26: solo e-CF desde 1-nov-2026 |
| [Presidencia: misma noticia](https://presidencia.gob.do/noticias/dgii-informa-emision-exclusiva-de-facturas-electronicas-para-grandes-locales-y-medianos) | Oficial | Confirmación |
| [DGII: prórroga de 6 meses a Pequeños, Micro y No Clasificados](https://dgii.gov.do/noticias/Paginas/DGII-otorga-prorroga-seis-meses-Peque%C3%B1os-Micros-y-no-clasificados.aspx) | Oficial | Aviso 06-26: 15-nov-2026, automática |
| [DGII: acompañamiento sin aplicar por el momento multas ni bloqueos](https://dgii.gov.do/noticias/Paginas/DGII-mantendra-acompa%C3%B1amiento-Facturacion-Electronica-sin-aplicar-multas-bloqueos.aspx) | Oficial | Posterior al 15-nov: sin sanciones por ahora; sin nueva prórroga general |
| [Presidencia: misma noticia](https://presidencia.gob.do/noticias/dgii-mantendra-acompanamiento-para-facturacion-electronica-sin-aplicar-por-el-momento) | Oficial | Confirmación |
| [Diario Libre, 30-nov-2026: nuevos plazos en el primer trimestre de 2027](https://www.diariolibre.com/economia/finanzas/2026/11/30/facturacion-electronica-en-republica-dominicana-nuevos-plazos-anuncia/3735693) | Secundaria | Calendario de micro, pequeños y colmados pendiente |
| [Listín Diario, 17-nov-2026](https://listindiario.com/la-republica/20261117/dgii-anuncia-nuevo-plazo-facturacion-electronica-micro-pequenos-contribuyentes_930430.html) | Secundaria | Anuncio de ampliación por instrucción del Ejecutivo |
| [Noticias SIN, 17-nov-2026](https://noticiassin.com/pais/pais-economia/2026/11/17/dgii-amplia-plazo-y-no-sancionara-a-colmados-por-facturacion-electronica-2172025/) | Secundaria | Colmados |
| [KPMG: emisión exclusiva para GL y medianos](https://kpmg.com/do/es/tendencias/flashes-fiscales/dgii-informa-sobre-la-emision-exclusiva-de-comprobantes-fiscales-electronicos-para-grandes-contribuyentes-locales-y-medianos.html) | Secundaria | Contraste del Aviso 14-26 |
| [EY: prórroga de 6 meses](https://www.ey.com/es_ce/technical/tax/tax-alerts/republica-dominicana-dgii-otorga-prorroga-de-seis-meses-a-contribuyentes-identificados-como-pequenos-micros-y-no-clasificados-para-la-implementacion-de-fe) | Secundaria | Contraste del Aviso 06-26 |
| [Thomson Reuters: actualizaciones regulatorias RD](https://europe.thomsonreuters.com/no/compliance/regulatory-updates/dominican-republic) | Secundaria | Alerta de abril de 2026 sobre los XSD de notas de débito y crédito |
| [Documentación e-CF de la DGII](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx) | Oficial | Origen de los XSD archivados |

Las fuentes de la auditoría del 10-dic y de `VIGENCIA.md` siguen siendo válidas para lo que allí se cita.

---

## 22. Inventario de lo revisado y lo pendiente

| Material | Revisión |
|---|---|
| `einvoicing/**` (DO), `markets/do/**`, `pos/**`, `accounts-payable/received-bills*`, `einvoicing/services/certificate-*` | **Profunda** |
| Resto del backend | Muestreo y verificaciones automáticas |
| Frontend y POS (Angular) | Estática (rutas y pantallas fiscales); sin pruebas de usabilidad |
| Migraciones (249) | Ejecutadas; deriva verificada |
| CI (`ci.yml`, runs de GitHub) | Revisado; log de `main` analizado |
| Documentos oficiales DO (226) | Integridad verificada; lectura dirigida (Ley 30-26 art. 15-24; NG 02-2026; XSD) |
| Auditorías internas previas | Usadas como contexto; sus afirmaciones se verificaron por muestreo |
| **Pendiente**: transmisión real a la DGII; carga en la OFV y el SUIR; pentest; pruebas de carga; revisión de un contador y un abogado; revisión completa de los ≈343.000 LOC | Fuera del alcance verificable de esta auditoría |

### Evidencias de esta re-auditoría

- `evidencias/reproducir.sh`: regenera los e-CF y RFCE con el constructor real y los valida con `xmllint` nativo.
- `evidencias/resultado-validacion.txt`: 23/23 *validates* (commit `48d9edbd`).
- `evidencias/xml/`: los 23 documentos.
- `evidencias/verificaciones.txt`: resultado de las 19 verificaciones con base real, salida de la deriva de esquema, resumen de Jest, `npm audit` y el microbenchmark de H-03.

---

## 23. Remediación posterior (rama `claude/happy-cerf-tosa3h`)

> Las secciones 1 a 22 califican el commit auditado, `48d9edbd`, y **no se reescriben**. Esta sección registra qué se corrigió después, en qué commit y con qué prueba. La puntuación de la §20 solo puede cambiarla una nueva auditoría independiente sobre el commit resultante. Una autoevaluación del equipo que corrige no la sustituye.

### 23.1 Estado por hallazgo

| ID | Estado | Qué se hizo | Commit | Prueba |
|---|---|---|---|---|
| H-01 | **Corregido** | La entidad `PosOfflineNumber` declara ambas FK de la migración (`IssuedAtBranch`; `PosSale` con `RESTRICT`). En el CI, la suite de la API corre en su propio paso, con memoria y *workers* acotados, para que un proceso agotado no se pierda en la salida de Nx. | `85e1cd18`, `4b714538` | `check:schema-drift` en verde; 432 suites, 5589 pruebas |
| H-02 | **Corregido** | El receptor verifica quién firma, mediante `signer-identity.ts`: el certificado debe encadenar a las CA de `SIGNING_TRUSTED_CA_BUNDLE_DO` en la `FechaHoraFirma`, y su titular debe ser el RNC emisor, o una persona física que lo represente cuando el certificado lo declara. Si no, un e-CF se rechaza con motivo 2 y un ACECF se rechaza como firmado por un tercero. | `49033d8d` | `dgii-receptor` (integración): impostor, representante, almacén de confianza, ACECF |
| H-03 | **Corregido** | Hay tres capas de defensa. (1) El certificado se carga perezosamente, después de validar lo barato. (2) Una caché LRU del certificado descifrado (512 entradas; TTL `SIGNING_CERT_CACHE_TTL_SECONDS`) y una derivación scrypt memoizada. (3) Un límite global por minuto (`RECEPTOR_GLOBAL_LIMIT_PER_MINUTE`, 600), que responde 429, sumado a los límites por IP. | `49033d8d` | `certificate-vault.cache.spec.ts`; specs del receptor |
| H-04 | **Corregido** | Antes de proponer una compra a partir de un e-CF recibido, se hace la consulta de estado e-CF a la DGII (`/consultaestado/api/consultas/estado`). La respuesta se guarda en `authority_status`, `authority_checked_at` y `authority_response`. Lo rechazado, lo inexistente y lo aceptado con otro monto se bloquea. Compras pregunta mediante el contrato `ReceivedDocumentVerifierRegistry`, sin depender de facturación electrónica. | `d5056e2b`, `4b714538` | `received-document-verification.integration.spec.ts`; `received-bills.integration.spec.ts` |
| H-05 | **Corregido** | La caja no imprime un comprobante de la serie B sin una contingencia declarada. El servidor informa hasta cuándo la cubre (`contingencyCoveredUntil`). Si no hay contingencia, el cajero debe registrar la referencia declarada en la OFV antes de tomar el número, y la venta en cola conserva esa constancia. | `0d504dbb` | `till.store.spec.ts`; `pos-offline-numbers` (integración) |
| H-06 | **Corregido; ver §23.2** | El 5 % de ISR del Estado se aplica a personas físicas y jurídicas inscritas, con dispensa al proveedor que emite e-CF desde el 16-may-2023. Para personas físicas no inscritas: 10 % hasta el 30-jun-2026 y 15 % desde el 1-jul-2026. El Estado deja de ser pagador en los regímenes del 10/15 % por servicios de persona física. Al emitir, se comprueba que la retención calculada corresponde al tipo de emisión (electrónica o no). | `0407d7c6` | `markets/withholding.spec.ts` |
| H-06b | **Corregido (nuevo)** | Según la Guía Técnica de Retenciones del Estado, §4, el Estado retiene el **100 % del ITBIS** en servicios de persona física. `DO-ITBIS-100-PF` incluye `GOVERNMENT` como pagador; el 30 % queda para bienes. | `d5056e2b` | `markets/withholding.spec.ts` |
| H-07 | **Corregido en código; operación pendiente** | Se fija la política de conservación por país (`fiscal_retention_policies`; DO: 10 años). Un *trigger* impide borrar, dentro del plazo, facturas numeradas, ventas POS, devoluciones, envíos y eventos fiscales, documentos recibidos, contingencias y compras con NCF. Se añaden `tools/db/backup.sh` y `tools/db/restore-test.sh`, ejecutados en el CI tras las migraciones. El procedimiento está en `docs/operacion/conservacion-fiscal.md`. | `a8dee2cf` | `fiscal-record-retention.integration.spec.ts`; restauración probada (251 migraciones, 9 guardas, 194 tablas con RLS) |
| H-08 | **Corregido** | La cobertura declarada del mercado DO lista el IR-2 como borrador implementado. Las casillas del IR-17 quedan confirmadas por la guía. | `a8dee2cf` | `verify:markets` |
| H-09 | **Mitigado; riesgo residual aceptado** | Con la carga perezosa del certificado (H-03), un RNC cliente y uno ajeno ya no difieren en el coste de descifrado. El código de respuesta sigue revelando si el RNC es cliente, porque la DGII necesita encontrar el receptor. Los límites global y por IP acotan una enumeración masiva. | `49033d8d` | — |
| H-10 | **Corregido** | `reproducir.sh` recorre solo los e-CF numerados (`[0-9][0-9]*.xml`); se ejecutó y valida. | `a8dee2cf` | Ejecución local 2026-12-12 |

### 23.2 Retención del 5 % del Estado a personas físicas

Fuentes, archivadas con su SHA-256 en `docs/fiscal/do-republica-dominicana/`:

- Ley 30-26, art. 17, lit. e, que modifica el art. 309 del Código Tributario.
- Consultas DGII 14-2024 y 23-2025 (índice CON-04 y CON-05).
- Guía Técnica de Retenciones del Estado 2026 (índice GUI-RET-01), aportada por el usuario.

Conclusión:

- **Inscritos (personas físicas y jurídicas):** 5 % de ISR sobre los pagos del Estado.
- **Proveedor que emite e-CF:** no se le retiene desde el 16-may-2023.
- **Persona física no inscrita:** se aplica la tasa de los pagos a personas físicas no inscritas (10 %, y 15 % desde julio de 2026), no el 5 %.
- **ITBIS del Estado:** 100 % en servicios de persona física.

Un hallazgo secundario es que la fórmula en prosa de la guía para la casilla 25 del IR-17 omite las casillas 21 y 23. El formulario oficial dice «1+…+24», y el código sigue el formulario.

### 23.3 Operación añadida

- **Imágenes Docker:**
  - API: no root, Chromium incluido, `HEALTHCHECK`.
  - Migraciones.
  - Web: nginx sin privilegios, ERP y POS, cabeceras de seguridad.
- **CI y publicación:** el CI construye las tres imágenes. `release.yml` las publica en GHCR con procedencia SLSA, SBOM y firma de cosign.
- **Métricas:** `/api/v1/metrics` está protegido por `METRICS_TOKEN`. Hay métricas de la cola fiscal y de la antigüedad del envío más viejo frente al plazo de 72 h. Las alertas están en `deploy/monitoring/fiscal-alerts.yml`, y el procedimiento en `docs/operacion/despliegue-y-monitoreo.md`.

### 23.4 Verificación al cierre (2026-12-12)

| Comprobación | Resultado |
|---|---|
| Jest del backend completo | 432/432 suites, 5589/5589 pruebas |
| POS (pruebas, lint, typecheck) | Verde |
| `tsc` | Limpio |
| `check:schema-drift` | Verde |
| `verify:*` | Verde, salvo `verify:security`: 4 pruebas del instalador de escritorio que necesitan `apps/desktop/node_modules`, no instalado en el entorno de verificación. No hay relación con los cambios. |
| `build-catalogues --check` | Verde |
| `sha256sum -c` de la documentación fiscal DO | 229 OK |

Las imágenes Docker no se construyeron localmente porque el entorno no tiene *daemon*. Se construyen en el job `images` del CI.

### 23.5 Lo que el código no puede cerrar

1. **Certificación DGII** como emisor electrónico: set de pruebas, simulación y declaración jurada en la OFV, y, si aplica, como proveedor de servicios.
2. **Infraestructura real:**
   - PostgreSQL gestionado con PITR y réplicas.
   - Copias en almacenamiento WORM durante 10 años.
   - KMS para las claves de los certificados.
   - TLS y WAF delante de `/fe/*`.
3. **Pentest y DAST** sobre un despliegue real, y pruebas de carga con objetivos acordados.
4. **Revisión de un contador o asesor fiscal dominicano** de los regímenes de retención, en especial de los casos límite del Estado y de la vigencia de la Ley 30-26.
5. **Nueva auditoría independiente** que recalifique la §20 sobre el commit resultante.

