# Auditoría de Virtex: ¿qué tan listo está el software para facturar en la República Dominicana?

| Campo | Valor |
|---|---|
| Objeto auditado | `JSL-Technology/virtex`, commit **`e1bec785`** (HEAD de `main` el 13-dic-2026; incluye el PR #200 con la remediación N-01…N-07 y L-01…L-12) |
| Fecha de la auditoría | 13-dic-2026 |
| Fecha de corte normativa | **9 de diciembre de 2026**. Se anotan hechos posteriores que constan en fuentes públicas. |
| Enfoque pedido | Preparación **técnica y funcional** para facturar. **Se excluyen los trámites administrativos**: postulación, set de pruebas, declaración jurada, autorización como PSFE, contratos. Se evalúa solo lo que existe hoy en el código, aunque no se haya probado contra la DGII. |
| Relación con auditorías previas | Las auditorías del 10 y del 12-dic (`../2026-12-10-*`, `../2026-12-12-*`) y sus secciones de remediación se trataron como **hipótesis por verificar**. Nada se dio por cierto porque un informe anterior lo dijera. |
| Naturaleza | Dictamen técnico. **No es una opinión jurídica ni un dictamen fiscal.** Lo normativo marcado [PC] debe confirmarlo un contador público autorizado o un abogado tributarista dominicano. |

Estados: **IMP-V** implementado y verificado en esta auditoría · **IMP-SP** implementado, sin verificación externa suficiente · **PARCIAL** · **ERR** con defecto · **NO** inexistente · **NV** no verificable con los materiales disponibles · **[PC]** pendiente de confirmación normativa.

---

## Índice

1. Resumen ejecutivo
2. Alcance y limitaciones
3. Metodología y evidencias
4. Marco normativo vigente al corte
5. Inventario de módulos relevantes para facturar
6. Auditoría funcional (facturación)
7. Auditoría de facturación electrónica (e-CF)
8. Evaluación como emisor electrónico (sin trámites)
9. Evaluación como proveedor de servicios (PSFE)
10. Auditoría fiscal dominicana y formularios
11. Auditoría contable
12. Auditoría técnica (arquitectura, código, base de datos, rendimiento, DevOps)
13. Auditoría de seguridad
14. Preparación para el mercado y evaluación comercial
15. Matriz de cumplimiento normativo
16. Matriz de evidencias
17. Matriz de puntuaciones
18. Análisis de riesgos
19. Roadmap
20. Calificación global, clasificación y dictamen
21. Fuentes
22. Inventario de lo revisado y lo pendiente

---

## 1. Resumen ejecutivo

### 1.1 La respuesta corta

**Como motor de facturación electrónica dominicana, Virtex está técnicamente listo para empezar a facturar en un piloto.** Todo lo que el código puede demostrar sin la DGII, lo demuestra:

- Construye los **10 tipos de e-CF**, el **RFCE** y los eventos **ACECF, ANECF y ARECF**. En este commit, **23/23 XML** generados por el constructor real **validan** contra los XSD oficiales con un validador independiente del producto (`xmllint` nativo). Un cotejo aritmético propio, también independiente, confirma que los totales, el ITBIS por tasa y las formas de pago cuadran (§7.1).
- Firma con el perfil XMLDSig de la DGII. El documento firmado vuelve a validar contra el XSD. El código de seguridad y el QR siguen el Informe Técnico.
- Cubre el ciclo de vida completo en código: autenticación por semilla, envío, Track ID, consulta de resultado, RFCE, contingencia, serie B controlada, **entrega al receptor electrónico del comprador** (antes faltaba), **salida para un e-CF rechazado** (antes faltaba), anulación de rangos, recepción de e-CF de proveedores con verificación de firma y de estado ante la DGII, aprobación comercial e ISC por código de la Tabla I.
- **12/12 verificaciones de extremo a extremo** contra PostgreSQL 16 real, **1.749/1.749 pruebas** de los módulos fiscales y **CI de `main` en verde** en este commit.

**Lo que sigue sin poder afirmarse es que la DGII acepte esos documentos.** Nunca se ha enviado uno a la DGII, ni siquiera al ambiente de pruebas. Y esta auditoría encontró **tres defectos técnicos nuevos**, de gravedad media, que conviene cerrar **antes** de entrar al ambiente de pre-certificación. Ninguno es administrativo. Todos contravienen el documento oficial *Estándares de Comportamiento Esperado en la Integración*:

1. **F-01 (MEDIO). El cliente no puede usar el ambiente de pre-certificación (TesteCF) desde el producto.** El ajuste por empresa solo admite `CERTIFICATION`, que el código traduce a CerteCF, y `PRODUCTION`. TesteCF solo se alcanza con una variable de proceso, y solo en un despliegue de desarrollo. La DGII pide hacer ahí las pruebas de adecuación, de carga y de cambio de certificado, y prohíbe hacerlas en producción. Es justamente el paso que convertiría «NV» en «verificado».
2. **F-02 (MEDIO). Si la DGII rechaza las credenciales, el sistema sigue autenticándose una y otra vez.** Pasa, por ejemplo, con un certificado no delegado. Cada envío pendiente de esa empresa repite la autenticación cada 60 minutos, hasta 50 por pasada del reconciliador, sin suspender a la empresa ni escalar. La DGII exige «detener operaciones y escalar» ante un error de configuración y prohíbe reintentar la autenticación sin condición de parada.
3. **F-03 (MEDIO). La consulta de estado de un e-CF «en proceso» se repite cada 10 minutos, indefinidamente.** No hay espera progresiva, ni condición de parada, ni paso a revisión manual. Las tres cosas las exige la DGII para las consultas de estado B2B.

Hay además cinco observaciones menores (F-04 a F-08, §16). Ninguna impide facturar.

**Grado de preparación técnica para facturar: alto.** De los 10 bloques que necesita una facturación electrónica operable, **9 están listos en código** y **1, el veredicto real de la DGII, es NV**. Los tres defectos nuevos no impiden facturar, pero sí operar de forma correcta frente a la DGII en cuanto ocurra un error de configuración o una demora.

### 1.2 Respuestas directas a las 15 preguntas

| # | Pregunta | Respuesta | Evidencia |
|---|---|---|---|
| 1 | ¿Qué tan desarrollado está? | **Muy desarrollado.** Es un monolito NestJS con un paquete por mercado. Tiene 255 migraciones, que se aplican desde cero sin error, y núcleo DO completo: e-CF, POS, compras, CxC, contabilidad, declaraciones y TSS. | §5; `evidencias/verificaciones.txt` |
| 2 | ¿Qué tan completo está? | **En facturación electrónica, completo en código.** Fuera de la facturación faltan IR-1, IR-18, el RST y el impuesto a los activos como liquidación propia. Hay limitaciones menores: `TipoIngresos` único por empresa y sin `TipoPago` 3, gratuito. | §6, §7, §10 |
| 3 | ¿Qué tan robusto y maduro es? | **Robusto en diseño:** bloqueo pesimista en la numeración, *outbox* transaccional, *lease* por réplica, idempotencia por Track ID y salida para el rechazo. **Madurez media:** cero operación real, y el manejo de errores definitivos y de consultas largas no sigue del todo los Estándares DGII (F-02, F-03). | §12 |
| 4 | ¿Qué tan seguro es? | **El diseño es sólido y está probado por sus pruebas:** RLS, cadena de CA desde la TSL de INDOTEL, firmante igual al RNC, receptor con límites, cliente saliente que solo admite destinos públicos. **No hubo pentest, así que no se declara «seguro».** No hay KMS/HSM para las claves de los certificados. | §13 |
| 5 | ¿Puede escalar como SaaS? | **Apto para PYMES por diseño.** No hay pruebas de carga. La firma y el XSD corren en el hilo principal, y el reconciliador recorre a los inquilinos uno tras otro cada 5 minutos. | §12.4 |
| 6 | ¿Está adaptado fiscalmente a RD? | **Sí en lo esencial:** RNC y cédula con dígito verificador, ITBIS 18/16/0/exento, ISC, propina legal, retenciones con vigencia (Ley 30-26, NG 02-2026), e-NCF, 606-609 y 623, y borradores de IT-1, IR-17, IR-2 e IR-3. | §10 |
| 7 | ¿Cumple las exigencias técnicas actuales de la DGII? | **En estructura y en el modelo emisor-receptor, sí** (23/23; entrega al receptor). **En conducta operativa, casi:** F-01, F-02 y F-03 contravienen los Estándares de Comportamiento. **La aceptación real es NV.** | §7, §15 |
| 8 | ¿Está preparado para los formularios? | **606, 607, 608, 609 y 623** como archivos con el diseño oficial. **IT-1, IR-17, IR-2, IR-3 y anticipos** como borradores para digitar en la OFV. **No:** IR-1, IR-18 ni RST. Ningún archivo consta como aceptado por la OFV (NV). | §10.3 |
| 9 | ¿Está preparado para facturación electrónica? | **Sí en código.** Le falta probarlo contra la DGII y corregir F-01 a F-03. | §7 |
| 10 | ¿Puede operar como emisor electrónico? | **Técnicamente puede entrar en pre-certificación y certificación,** una vez corregido F-01 o con un despliegue dedicado de pruebas. No debería operar en producción sin F-02 y F-03 corregidos, ni sin haber superado TesteCF. | §8 |
| 11 | ¿Puede operar como PSFE? | **No.** Al margen de la autorización, que es administrativa, le faltan capacidades técnicas: KMS/HSM, delegación de roles, operación 24×7 demostrable, DR probado en infraestructura y pruebas de carga. | §9 |
| 12 | ¿Está listo para venderse? | **No para venta abierta. Sí para un piloto acompañado**, que es el siguiente paso natural. | §14, §20 |
| 13 | ¿Qué impide su comercialización? | **Técnico:** F-01, F-02, F-03; cero transmisiones reales; sin IaC ni CD; ruleset de `main` sin aplicar; sin KMS. **Administrativo, fuera de alcance:** certificación del piloto, contratos, SLA y soporte. | §18 |
| 14 | ¿Qué corregir primero? | (1) F-01, ambiente de pre-certificación por empresa. (2) F-02, suspender la empresa ante credenciales rechazadas. (3) F-03, espera progresiva y parada en las consultas. (4) Ejecutar la corrida real en TesteCF: semilla, E31, E32/RFCE, consulta, directorio y entrega. (5) Aplicar el ruleset de `main`. | §19 |
| 15 | ¿Calificación global? | **6,2 / 10** ponderada (media simple 6,3), igual que tras la remediación del 12-dic. **Índice específico de preparación para facturar: 8 / 10.** | §17, §20 |

### 1.3 Verificación independiente de la remediación declarada el 12-dic (N-01…N-07)

| ID | Declarado | Verificado aquí | Cómo |
|---|---|---|---|
| N-01 entrega al receptor | Cerrado | **Sí, en código y pruebas** | `dgii-counterparty-delivery.service.ts` (barrido, *lease*, ARECF verificado), `dgii-directory.service.ts`, `dgii-counterparty-client.ts` (solo HTTPS público, sin redirecciones ni proxy, tope de respuesta: `:161-179`); panel en `client-web/.../invoices/detail/detail.page.ts:348-380`; suites en verde. Observación F-04 |
| N-02 rechazo sin salida | Cerrado | **Sí** | `fiscal-rejection.service.ts`: reemisión con el mismo número solo si `secuenciaUtilizada = false` y está vigente (`:84-89`); archivo del intento rechazado; anulación con reversión |
| N-03 ISC | Cerrado | **Sí** | `dgii.adapter.ts` `exciseOf`; XML `31-con-isc-especifico.xml` valida, y su ITBIS incluye el ISC en la base (campo 101), comprobado en `evidencias/cuadre-aritmetico.txt` |
| N-04 CI obligatorio | «Falta aplicarlo en GitHub» | **Sigue sin aplicarse** | `gh api repos/JSL-Technology/virtex/rulesets` devuelve una lista vacía. El CI de este commit sí está en verde (run `49045974731`) |
| N-05 almacén de CA | Cerrado | **Sí** | `verify:trust-store` rc=0 |
| N-06, N-07 | Cerrados | **Sí** | Suites del validador en verde; `verify:ecf` «se rechaza un comprobante sin…» ✓ |
| L-11 portal de estatus | Cerrado | **Sí, en código** | `fiscal-submission.reconciler.ts:52-57` no reintenta si la DGII anunció caída. Sin clave del portal se trata como «desconocido» |

**Conclusión:** la remediación del 12-dic es real. Esta auditoría no reabre ninguno de esos hallazgos.

---

## 2. Alcance y limitaciones

**Alcance:**

- **Lectura en profundidad:** `einvoicing/regimes/do/**` (adaptador, constructor, firma, transporte, autenticación, receptor, directorio, entrega), `einvoicing/services/**` (envíos, reconciliador, rechazos, numeración, certificados) y la pantalla de configuración fiscal y de detalle de factura del portal.
- **Ejecución sobre la base real** (PostgreSQL 16 y Redis, con el mismo entorno que `ci.yml`):
  - 255 migraciones;
  - 12 verificaciones `verify:*` y `check:schema-drift`;
  - Jest de `einvoicing`, `markets`, `invoices`, `pos`, `accounts-payable` y `compliance`;
  - regeneración de los XML con el constructor real y validación con `xmllint` 2.9.14;
  - cotejo aritmético propio de los XML.
- **Cotejo contra los documentos oficiales archivados** en `docs/fiscal/do-republica-dominicana/`: Informe Técnico e-CF v1.0, Descripción Técnica de Servicios DGII, Estándares de Comportamiento Esperado en la Integración, Proceso de Certificación de Emisor y Formato e-CF v1.0.
- **CI y reglas del repositorio** consultados por la API de GitHub.
- **Investigación en Internet** de los hechos normativos posteriores al 15-nov-2026.

**Limitaciones:**

| Limitación | Efecto |
|---|---|
| Sin transmisión a TesteCF ni a CerteCF: no hay certificado ni credenciales de prueba | La **aceptación por la DGII es NV**. Validar contra el XSD es condición necesaria, no suficiente. |
| Sin pentest, DAST ni pruebas de carga | La seguridad se califica por diseño y por las pruebas del propio proyecto. El rendimiento queda NV. |
| Los TXT 606-609 y 623 no se cargaron en las herramientas ni en la OFV de la DGII | Se cotejó la estructura con la documentación; la aceptación queda NV. |
| No se ejecutó la suite completa del backend ni la del frontend | Fuera del ámbito de facturación, se toma el CI en verde de `e1bec785` como evidencia. |
| El enlace oficial del Aviso 17-26 citado por buscadores devolvió HTTP 404 | Su contenido queda [PC]. Coincide con el Aviso 14-26 archivado en lo relativo al 1-nov-2026. |
| `npm ci --ignore-scripts` | El módulo nativo `isolated-vm`, que usan las extensiones, no se compiló. No afecta a la facturación. |

---

## 3. Metodología y evidencias

1. **Hipótesis por verificar:** cada «cerrado» de los informes del 12-dic se comprobó en el código y ejecutándolo (§1.3).
2. **Lectura de la ruta real de emisión, no de los fixtures:** `invoices.service` → `FiscalRangeService.drawNext` → `FiscalSubmissionService` (outbox, *lease*) → `DgiiRegimeAdapter.build/seal/transmit` → `FiscalSubmissionReconciler` → `DgiiCounterpartyDeliveryService`. F-02 y F-03 aparecen en esta ruta y no en las pruebas de conformidad.
3. **Contraste con los *Estándares de Comportamiento Esperado en la Integración*** (DGII), área por área: autenticación, conexiones, envío, consultas de estado, errores definitivos, errores de configuración, errores transitorios, directorio y ambientes. Es la fuente de F-01, F-02 y F-03. Las auditorías previas no habían hecho este cotejo de forma sistemática.
4. **Validación XSD independiente** y **cotejo aritmético** propio con `evidencias/cuadre.py`. Ese guion no usa código del producto.
5. **Verificaciones con base real** y Jest.

**Evidencias, en `evidencias/`:**

- `reproducir-xsd.sh`: regenera los XML y los valida.
- `resultado-validacion.txt`: 23/23 *validates*.
- `xml/`: los 23 documentos.
- `cuadre.py` y `cuadre-aritmetico.txt`: cotejo independiente de totales.
- `verificaciones.txt`: las 12 verificaciones con rc=0, el resumen de Jest y el número de migraciones.

---

## 4. Marco normativo vigente al corte (9-dic-2026)

Leyenda:

- [LEY] legislación vigente;
- [REG] reglamento o norma general;
- [AVISO] disposición administrativa;
- [TÉC] documentación técnica de la DGII, de cumplimiento obligatorio en la práctica para ser aceptado;
- [HECHO] anuncio oficial sin instrumento normativo publicado;
- [BP] buena práctica, no obligación legal.

| Instrumento | Tipo | Fecha | Institución | Requisito | Efecto en el software | ¿Cumple? |
|---|---|---|---|---|---|---|
| Ley 32-23 de Facturación Electrónica | [LEY] | 16-may-2023 | Congreso Nacional | e-CF obligatorio con calendario (art. 37); infracciones (arts. 26-29) | Toda venta en e-CF | Estructura **sí**; aceptación NV |
| Decreto 587-24, Reglamento de la Ley 32-23 | [REG] | 10-oct-2024 | Poder Ejecutivo | Contingencia (arts. 40-43; 72 h para transmitir); prórroga única ≤ 6 meses (art. 8) | Contingencia y serie B | **Sí** (`fiscal-contingency.service.ts`; `verify:invoicing` ✓) |
| NG 01-2020 | [REG] | 9-ene-2020 | DGII | Acuse de recibo y aprobación o rechazo comercial | Receptor y ACECF | **Sí** |
| Ley 126-02, Comercio Electrónico y Firma Digital | [LEY] | 4-sep-2002 | Congreso | Certificados de prestadores acreditados (INDOTEL) | Firma y verificación | **Sí** (almacén de CA desde la TSL de INDOTEL) |
| Aviso 14-26 | [AVISO] | 26-ago-2026 | DGII | Grandes Locales y Medianos: solo e-CF desde el 1-nov-2026; serie B solo en contingencia | POS y facturación | **Sí** (`verify:invoicing`: «no emite serie B sin contingencia declarada» ✓) |
| Aviso 06-26 y comunicados de nov-2026 | [AVISO] + [HECHO] | 6-may / 16-30-nov-2026 | DGII | Micro, pequeños y no clasificados: la prórroga venció el 15-nov-2026. «Por el momento» no hay multas, penalidades ni bloqueos. Los nuevos plazos se anunciarán **en el primer trimestre de 2027**, previa consulta sectorial | Urgencia comercial del segmento micro | Informativo. **Al corte no hay instrumento publicado con fechas nuevas** [PC] |
| Informe Técnico e-CF v1.0 (rev. 17-abr-2026) | [TÉC] | 2025-2026 | DGII | Modelo emisor-receptor, §8 (pasos 1-4 obligatorios); RFCE < RD$250 000, §9; ISC, §14; QR y código de seguridad | Ciclo de vida, RI | **Sí**; observación F-04 |
| Descripción Técnica Servicios DGII | [TÉC] | may-2026 | DGII | URL y contratos de los servicios; Consulta Directorio; QR «versión 8» | Transporte | **Sí**; observación F-05 [PC] |
| **Estándares de Comportamiento Esperado en la Integración** | [TÉC] | 2026 | DGII | Separación de ambientes; reutilizar el token; **ante un error de configuración, detener y escalar**; **consultas con espera progresiva y parada**; directorio con caché; e-CF sustitutos solo a la DGII | Conducta del integrador | **PARCIAL**: F-01, F-02, F-03 |
| XSD e-CF 31-47, RFCE, ACECF, ANECF, ARECF, Semilla v1.0 (33/34 rev. abr-2026) | [TÉC] | 2025-2026 | DGII | Estructura | Constructor | **Sí, 23/23** |
| Instructivo de Contingencia de FE | [TÉC] | 15-oct-2026 | DGII | Serie B ≤ 15 días; reemplazo en 30 días; conectividad en 72 h | Contingencia | **Sí** |
| Ley 11-92, Ley 253-12, Ley 30-26 (promulgada el 18-jun-2026) | [LEY] | — | Congreso | ITBIS; retenciones (CT art. 309 modificado); ISR | Motor de impuestos | **Sí** en lo modelado; casos límite [PC] |
| NG 02-05 y NG 02-2026 (16-sep-2026) | [REG] | — | DGII | Retenciones de ITBIS entre sociedades y su dispensa al emisor electrónico | Motor de retenciones | **Sí** |
| NG 07-2018 | [REG] | 2018 | DGII | Formatos 606, 607, 608 y 609 | Formatos | Estructura sí; aceptación NV |
| Dispensa del 607/608 a quien emite el 100 % en e-CF | [HECHO] [PC] | Reiterada por la DGII el 30-nov-2026 | DGII | No remitir 607/608 ni libros de ventas | El producto no lo refleja (F-08) | Informativo |
| Decreto 265-19 (RST) | [REG] [PC] | 2019 | Poder Ejecutivo | Régimen simplificado | — | **NO** modelado |

No consta, al corte, ninguna versión nueva del formato e-CF distinta de la v1.0 con las revisiones de 2025-2026 archivadas en el repositorio.

---

## 5. Inventario de módulos relevantes para facturar

| Módulo | Ruta principal | Estado |
|---|---|---|
| Facturas, NC y ND, motor de ITBIS | `invoices/` | IMP-V (`verify:invoicing` ✓, 109 comprobaciones) |
| Numeración fiscal B y E por rango, con vencimiento | `einvoicing/services/fiscal-range.service.ts` | IMP-V |
| Constructor e-CF y RFCE | `einvoicing/regimes/do/ecf-xml-builder.service.ts`, `dgii-xsd.ts` | IMP-V (23/23) |
| Validador de negocio y XSD | `ecf-validator.service.ts`, `dgii-schema-validator.service.ts` | IMP-V |
| Firma, código de seguridad y QR | `ecf-signer.service.ts`, `dgii.adapter.ts` (`seal`, `timbreUrl`) | IMP-V (firma y XSD del firmado); QR IMP-SP |
| Autenticación DGII y transporte | `dgii-auth.service.ts`, `dgii-transport.service.ts`, `dgii-http.ts`, `dgii-endpoints.ts` | IMP-SP (NV contra la DGII); **F-02** |
| Outbox, reconciliador y rechazos | `fiscal-submission.service.ts`, `fiscal-submission.reconciler.ts`, `fiscal-rejection.service.ts` | IMP-V; **F-03** |
| Contingencia y serie B | `fiscal-contingency.service.ts` | IMP-V |
| Directorio y entrega al receptor | `dgii-directory.service.ts`, `dgii-counterparty-*` | IMP-SP |
| Receptor e-CF (URL públicas) | `dgii-receptor*.ts` | IMP-SP |
| e-CF recibidos → factura de proveedor | `accounts-payable/received-bills*`, `received-document-verification.service.ts` | IMP-V (`verify:purchasing` ✓) |
| Anulación de rangos (ANECF) y aprobación comercial (ACECF) | `dgii-document-events.service.ts`, `dgii-event-xml.builder.ts` | IMP-V (estructura) |
| POS con e-CF | `pos/` | IMP-V (Jest) |
| Configuración fiscal (modo, rangos, certificado, receptor) | `client-web/.../settings/fiscal/` | IMP-SP; **F-01** (no hay selector de ambiente de pruebas) |
| Representación impresa (PDF y ticket) | `invoices/services/invoice-renderer.service.ts` | IMP-SP |
| Formatos y declaraciones | `markets/do/returns/**`, `compliance/` | IMP-SP |

---

## 6. Auditoría funcional (facturación)

| Capacidad | Existe | Falta | Nivel | Problemas o riesgos | Recomendación |
|---|---|---|---|---|---|
| Emitir E31 (crédito fiscal), contado y crédito | Sí, con descuentos, propina, retenciones, divisa e ISC | — | IMP-V | — | — |
| Emitir E32 (consumo); RFCE < RD$250 000 | Sí; umbral y host FC correctos | — | IMP-V (estructura) | — | — |
| NC (E34) y ND (E33) con referencia | Sí; `IndicadorNotaCredito` según 30 días | — | IMP-V | Códigos de modificación por motivo del producto | — |
| E41, E43, E44, E45, E46, E47 | Sí | — | IMP-V (estructura) | — | — |
| Varias formas de pago en un documento | Sí (POS) | — | IMP-V | — | — |
| `TipoPago` 3 (gratuito) | **No** | Muestras y obsequios | NO | F-07 | Añadir |
| `TipoIngresos` por documento | **Por empresa** | Por factura o por línea | PARCIAL | F-06: el 607 de empresas con ingresos mixtos | Campo por documento |
| Contingencia (serie B, reemplazo) | Sí | — | IMP-V | — | — |
| Rechazo de la DGII: reemitir o anular | Sí | — | IMP-V | — | — |
| Entrega al comprador electrónico | Sí, solo tras la aceptación | Entrega tras el Track ID | IMP-SP | F-04 | Opcional |
| Entrega al comprador no electrónico (RI) | PDF y ticket con QR | Envío por correo: NV en esta auditoría | IMP-SP | F-05 [PC] | — |
| Recepción de e-CF de proveedores | Sí; firma, firmante, estado DGII | — | IMP-V | — | — |
| Asiento contable automático | Sí | — | IMP-V (`verify:ledger`) | — | — |
| 607/IT-1 excluyen los rechazados | Sí | — | IMP-V | — | — |
| Selección del ambiente de pruebas por empresa | **No** | TesteCF | NO | **F-01** | Fase 1 |

---

## 7. Auditoría de facturación electrónica (e-CF)

### 7.1 Conformidad estructural y aritmética (reproducida en `e1bec785`)

| Documento | Casos | XSD (`xmllint`) | Cotejo aritmético independiente |
|---|---|---|---|
| E31 | 9: contado, crédito, descuento global, ISC específico, propina legal, retenciones, USD, tasas mixtas con fracciones, reemplazo de B01 | **9/9** | 9/9. Dos diferencias que corresponden a la norma: el descuento global reduce la base I1, y el ISC entra en la base del ITBIS (campo 101) |
| E32 | 3 | **3/3** | 3/3 |
| E33 / E34 | 1 + 1 | **2/2** | 2/2 |
| E41, E43, E44, E45, E46, E47 | 6 | **6/6** | 6/6 |
| RFCE | 3 | **3/3** | — |
| Firmados (E31, RFCE), ACECF, ANECF | `verify:ecf` | **validan** | — |

**Total: 23/23.** La suma de `MontoPago` coincide con `MontoTotal` en todos los documentos al contado.

### 7.2 Ciclo de vida, requisito por requisito

| Requisito | Estado | Evidencia | Deficiencia |
|---|---|---|---|
| Estructura de los 10 tipos y del RFCE | **IMP-V** | §7.1 | — |
| XSD obligatorio antes de firmar | **IMP-V** | `dgii.adapter.ts` `build` → `assertValidUnsigned`; el RFCE, antes de firmar | — |
| Reglas de negocio (cuadres, identificación, vencimiento, dígito verificador) | **IMP-V** | `verify:ecf` (rechazos ✓) | Las reglas no publicadas de la DGII: NV |
| Redondeo y tolerancia | IMP-V | `common/money.ts`; ±1 por línea en el cotejo | — |
| Firma XMLDSig (RSA-SHA256, C14N inclusiva, `URI=""`, compacto) | **IMP-V** | `ecf-signer.service.ts:38-73`; el firmado valida contra el XSD | Sin certificado real |
| Caracteres restringidos como referencias | IMP-SP | `xml-dgii-references.ts`, aplicado después de firmar. La C14N los normaliza, así que el digest no cambia | — |
| Código de seguridad (6 primeros caracteres del `SignatureValue`) | IMP-V | `ecf-signer.service.ts:139-143`; Informe Técnico §18.2.3 | — |
| QR del e-CF (7 parámetros) y del FC (4 parámetros) | IMP-SP | `dgii.adapter.ts:445-470`; los parámetros coinciden con el Informe Técnico | **F-05** [PC]: «versión 8» |
| Fecha y hora de firma en la zona del emisor | IMP-V | `dayFirstTimestamp(organizationTimeZone(org))` | — |
| Autenticación por semilla; token reutilizado y renovado antes de `expira` | IMP-SP | `dgii-auth.service.ts:53,73-95,218-224`; token compartido entre réplicas | **F-02**: sin suspensión ante credenciales rechazadas |
| HTTPS TLS ≥ 1.2, Keep-Alive, tiempo de espera | IMP-V (código) | `dgii-http.ts:16-21`; `timeout` en cada llamada | — |
| Envío, Track ID, idempotencia (consulta de Track IDs antes de reenviar) | IMP-SP | `dgii.adapter.ts:384-415` `adoptExistingTrackId`, `decisiveTrackId` | Sin cabecera de idempotencia propia; los Estándares no definen una |
| Consulta de resultado | IMP-SP | `checkStatus`; `consultarfce` para el RFCE | **F-03**: cada 10 min sin espera progresiva ni parada |
| `secuenciaUtilizada` | **IMP-V** | `fiscal-submission.service.ts:493`; `fiscal-rejection.service.ts:84-89` | — |
| Rechazo: reemitir o anular | IMP-V | `fiscal-rejection.service.ts` | — |
| Contingencia (72 h, serie B, reemplazo; sustitutos solo a la DGII) | IMP-V | `verify:invoicing`; `enqueue` excluye `replaces_fiscal_number` | — |
| Portal de estatus antes de reintentar | IMP-SP | `fiscal-submission.reconciler.ts:52-57` | Requiere clave del portal; sin ella, «desconocido» |
| Directorio con caché | IMP-SP | `dgii-directory.service.ts` | El directorio no existe en CerteCF (nota DGII), así que no se probará en certificación |
| Envío al receptor y lectura del ARECF | IMP-SP | `dgii-counterparty-delivery.service.ts` | F-04 |
| Receptor propio (recepción, aprobación comercial, autenticación) | IMP-SP | `dgii-receptor.*`; suites HTTP y de integración ✓ | — |
| ACECF emitido y recibido | IMP-V (estructura) | `verify:ecf` | — |
| ANECF | IMP-V (estructura) | Suite `void-range` ✓ | — |
| e-CF recibido verificado ante la DGII antes de acreditarse el ITBIS | IMP-V | `receivedVerdict`: solo una respuesta positiva acredita | — |
| Ambientes | **PARCIAL** | `dgii-config.service.ts:52-61` | **F-01** |
| Conservación (10 años) | IMP-V (código) | Trigger de retención; restauración probada (informe del 12-dic) | WORM en infraestructura: fuera del código |

### 7.3 Detalle de los hallazgos nuevos

**F-01. Sin ambiente de pre-certificación por empresa.**

- `FiscalEnvironment` solo tiene `PRODUCTION` y `CERTIFICATION` (`einvoicing/entities/fiscal-regime-settings.entity.ts:14-19`). `DgiiConfigService.environmentFor` traduce `CERTIFICATION` a **CerteCF** (`dgii-config.service.ts:59`). TesteCF solo se alcanza fijando `EINVOICE_DO_ENVIRONMENT` en un proceso de desarrollo (`:53-54`).
- El *Proceso de Certificación para ser Emisor Electrónico* prevé pruebas en pre-certificación **antes** de postularse. Los *Estándares* reservan la pre-certificación para las pruebas de adecuación, integración, carga y estrés, y para validar un certificado nuevo. Además **prohíben** hacer pruebas en producción y mezclar ambientes.
- **Consecuencia:** desde el SaaS, ningún cliente puede ensayar su integración ni rotar su certificado como pide la DGII. La única vía es un despliegue aparte en modo de desarrollo, sin los controles de producción. Es además el obstáculo técnico para la corrida real L-10.
- **Solución:** añadir `TEST` (que se traduce a TesteCF) por empresa, con credenciales y caché de token ya separados por ambiente (la clave del token ya incluye el ambiente: `dgii-auth.service.ts:68-70`). Guardar los documentos de prueba sin efecto contable ni declarativo.

**F-02. Autenticación repetida ante credenciales rechazadas.**

- `DgiiCredentialsRefusedError` se convierte en `NOT_CONFIGURED` (`dgii.adapter.ts:418-423`). Esa salida se reintenta cada 60 minutos (`fiscal-submission.service.ts:21,530`).
- El reconciliador solo corta la pasada cuando la DGII es **inalcanzable** (`fiscal-submission.reconciler.ts:62-65`). Ante un `NOT_CONFIGURED`, pasa al siguiente envío. Como no se obtuvo token, el siguiente envío vuelve a firmar y validar la semilla (`dgii-auth.service.ts:73-95`; no hay caché del fallo).
- **Consecuencia:** una empresa con 300 facturas pendientes y un certificado no delegado hace del orden de 300 autenticaciones fallidas por hora ante la DGII, hasta 50 por pasada.
- Los *Estándares* exigen: «Ante error de configuración […]: detener operaciones y escalar». Prohíben: «Reintentar errores de configuración sin corrección previa» y «Reintentar la autenticación en bucle sin condición de parada». La DGII se reserva el derecho de limitar a quien genere ese tráfico.
- **Solución:**
  - suspender a la empresa y al ambiente con un interruptor persistente al primer rechazo de credenciales;
  - avisar al administrador y emitir una alerta;
  - reanudar solo cuando cambie el certificado o la delegación, o cuando una persona lo pida.

**F-03. Consultas de estado sin espera progresiva ni parada.**

- Un envío en `SENT` («en proceso») se vuelve a consultar cada `POLL_MINUTES` = 10 (`fiscal-submission.service.ts:23,287,532-541`), sin límite de intentos ni de tiempo, y no pasa nunca a revisión manual.
- Los *Estándares* (área «Consultas de estado (B2B)») exigen:
  - «Aplicar backoff progresivo»;
  - «Definir una condición de parada explícita»;
  - «Ante el mismo estado repetido consecutivamente: incrementar el intervalo significativamente y marcar para revisión manual».

  Y prohíben «Mantener ciclos de consulta indefinidos sin condición de parada».
- **Solución:**
  - intervalo creciente (por ejemplo, 2, 5, 10, 30 y 60 minutos, y luego cada 6 horas);
  - tras N consultas o 72 horas, estado «revisión manual» con alerta;
  - consultar de nuevo solo a petición de una persona.

---

## 8. Evaluación como emisor electrónico (sin trámites)

**¿Puede una empresa usar Virtex hoy como su sistema emisor de e-CF?**

**Respuesta: técnicamente sí, para entrar en pre-certificación y certificación. No conviene operar en producción hasta corregir F-01 a F-03 y superar al menos una corrida real en TesteCF.**

| Requisito técnico de un emisor | Estado |
|---|---|
| Generar los e-CF del set de pruebas (todos los tipos) | Sí (estructura y aritmética) |
| Firmar con el certificado del contribuyente; validar su cadena y su vigencia | Sí |
| Autenticarse, enviar y consultar | Sí en código (NV) |
| RFCE < RD$250 000 | Sí en código (NV) |
| Publicar los servicios de receptor (recepción, aprobación comercial, autenticación) | Sí (URL en Ajustes > Fiscal) |
| Emitir ACECF y recibir los de otros | Sí |
| Anular rangos | Sí |
| Representación impresa con QR y código de seguridad | Sí (F-05 [PC]) |
| Contingencia | Sí |
| Conducta conforme a los Estándares (ambientes, errores, consultas) | **Parcial** (F-01, F-02, F-03) |
| Probado contra la DGII | **No** (NV) |

---

## 9. Evaluación como proveedor de servicios de facturación electrónica (PSFE)

Un emisor emite sus propios e-CF. Un PSFE es un emisor **autorizado** por la DGII para prestar el servicio a terceros (NG 10-21; Decreto 587-24; formulario FI-GDF-017). **La autorización es administrativa y no se evalúa aquí.** Sin ella, Virtex **no puede presentarse como PSFE**. Lo que se evalúa es la capacidad técnica.

| Capacidad técnica | Estado |
|---|---|
| Multiinquilino con certificado y receptor por RNC | **Sí** (RLS verificada: `verify:rls`, `verify:tenancy` ✓) |
| Custodia de los certificados de terceros | **Parcial**: AES-256-GCM con una clave de despliegue; sin KMS/HSM ni rotación demostrada |
| Delegación de roles (Instructivo de Delegaciones) | **No** modelada |
| Control de tráfico agregado del proveedor (Estándares: *throttling* a nivel de proveedor) | **Parcial**: el corte ante la DGII inalcanzable es global, pero F-02 y F-03 multiplican el tráfico por empresa |
| Disponibilidad, DR y monitoreo demostrables en infraestructura | **No** (hay imágenes, métricas y alertas en el repositorio; no hay IaC ni operación real) |
| Pruebas de carga | **No** |

**Conclusión técnica: 2/10 como PSFE.** El diseño multiinquilino es la base correcta, pero faltan KMS, delegación de roles, control de tráfico agregado y operación demostrable.

---

## 10. Auditoría fiscal dominicana y formularios

### 10.1 Identificación y tratamientos

| Tratamiento | Estado | Evidencia | Norma |
|---|---|---|---|
| RNC (9) y cédula (11) con dígito verificador | IMP-V | `verify:fiscal-identity` ✓ | — |
| ITBIS 18 %, 16 %, tasa 0 y exento (indicadores 1-4) | IMP-V | `verify:ecf` («distingue exento (4) de tasa cero (3)») | Ley 253-12 |
| ISC específico y ad valorem por la Tabla I, dentro de la base del ITBIS | IMP-V (estructura y aritmética) | `31-con-isc-especifico.xml` | CT Título IV; Informe Técnico §14 |
| Propina legal 10 % (código 001, fuera de la base) | IMP-V | `31-con-propina-legal.xml` | Ley 16-92 |
| NC después de 30 días (`IndicadorNotaCredito`) | IMP-V | `ecf-xml-builder.service.ts:594-603` | Regl. 293-11 |
| Retenciones de ITBIS e ISR con vigencia (Ley 30-26, NG 02-05, NG 02-2026, Estado) | IMP-SP | `markets/do/taxes.ts`; `markets/withholding.spec.ts` ✓ | [PC] en los casos límite del Estado |
| Divisa (`TipoMoneda` y `TipoCambio`) | IMP-V | `31-en-dolares.xml` | Formato e-CF |
| RST | **NO** | — | Decreto 265-19 [PC] |
| Impuesto a los activos | PARCIAL | Hoja del IR-2 | Ley 557-05 |

### 10.2 Formularios

| Formulario | Genera | Calcula | Estructura oficial | Valida | Prueba oficial | Estado |
|---|---|---|---|---|---|---|
| 606 | Sí | Sí | TXT de la herramienta DGII | Sí | No (OFV NV) | IMP-SP |
| 607 | Sí | Sí | TXT; excluye los rechazados | Parcial | No | IMP-SP (F-06, F-08) |
| 608 | Sí | — | TXT | Parcial | No | IMP-SP (F-08) |
| 609 | Sí | Sí | 13 campos | Sí | No | IMP-SP |
| 623 | Sí | Sí | Posicional | Sí | No | IMP-SP |
| IT-1 y Anexo A | Borrador | Sí | Casillas del instructivo | Rechaza lo que no sabe | No | IMP-SP (borrador) |
| IR-17, IR-3, IR-2, anticipos | Borradores | Sí | Plantillas 2026 | Parcial | No | IMP-SP (borrador) |
| IR-1, IR-18 | No | — | — | — | — | NO |

> Generar un TXT o un borrador **no** equivale a presentar una declaración válida. Ningún archivo consta como aceptado por la OFV.

---

## 11. Auditoría contable

| Área | Estado | Evidencia |
|---|---|---|
| Plan de cuentas DO, diarios, periodos y alta de empresa | IMP-V | `verify:markets`, `verify:provisioning` ✓ |
| Asientos automáticos de ventas, compras, cobros, POS y devoluciones | IMP-V | `verify:invoicing`, `verify:purchasing`, `verify:collections` ✓ |
| Libro diario, mayor, balanza, cierre y revaluación cambiaria | IMP-V | `verify:ledger` ✓ |
| Rechazo de la DGII revertido en los libros | IMP-V | `fiscal-rejection.service.ts` (anulación con reversión) |
| Integración contabilidad ↔ declaraciones | IMP-SP | Los borradores leen los libros |
| Inventario y costo | PARCIAL | Kárdex; módulo de madurez media según la auditoría interna del 7-nov |
| Activos fijos (art. 287 y depreciación acelerada) | IMP-V (informe del 12-dic) | `verify:fixed-assets` (no ejecutado aquí) |

**Valoración:** es la parte más sólida, junto con el constructor e-CF. Falta que un contador valide los borradores fiscales.

---

## 12. Auditoría técnica

### 12.1 Arquitectura y código

- Monolito modular con un paquete por mercado y contratos comunes, por ejemplo `FiscalRegimeAdapter` y `ReceivedDocumentVerifierRegistry`. El adaptador DGII es uno más entre los regímenes y no un circuito aparte (`dgii.adapter.ts:51-77`).
- El constructor deriva el orden y la presencia de los elementos del XSD de cada tipo. Eso elimina la clase de errores «un layout para todos».
- Los comentarios explican el *porqué* con cita normativa. El tipado es estricto.
- **Debilidad de diseño:** el reconciliador trata `NOT_CONFIGURED` como un estado del documento y no como un estado de la **empresa** (F-02). El sondeo trata «en proceso» como transitorio sin límite (F-03).
- **Deuda de proceso:** el ritmo de cambios es alto (29 commits en un día sobre la ruta fiscal) y el ruleset de `main` no está aplicado. La protección contra regresiones depende de la disciplina humana.

### 12.2 Base de datos

| Aspecto | Estado | Evidencia |
|---|---|---|
| Migraciones desde cero | IMP-V | 255 aplicadas sin error |
| Deriva esquema ↔ entidades | IMP-V | `check:schema-drift` rc=0 |
| RLS y aislamiento | IMP-V | `verify:rls`, `verify:tenancy` ✓ |
| Unicidad de e-NCF y bloqueo al numerar | IMP-V | `fiscal-range.service.ts` (`pessimistic_write`) |
| Retención fiscal de 10 años | IMP-V (código) | Trigger y políticas por país (informe del 12-dic) |
| PITR, réplicas, WORM | NO (infraestructura) | — |

### 12.3 APIs e integraciones

- **DGII:** todos los servicios de la Descripción Técnica están en el código: semilla, validación, recepción, recepción FC, consulta de resultado, consulta RFCE, Track IDs, estado e-CF, aprobación comercial, anulación, directorio y timbre (`dgii-endpoints.ts:66-85`). **Ninguno se ha probado contra la DGII.**
- **Receptores de terceros:** cliente saliente endurecido (`dgii-counterparty-client.ts`).
- **TSS:** formato oficial; no se ha cargado en el SUIR.
- **Pasarelas de pago locales:** no existen.

### 12.4 Rendimiento y escalabilidad

- No hay pruebas de carga: **Rendimiento NV**.
- La firma (RSA) y la validación XSD (libxml2 en wasm, ≈50 ms según el propio servicio) corren en el hilo principal.
- El reconciliador recorre **secuencialmente** a todos los inquilinos cada 5 minutos, con hasta 50 envíos por inquilino. Con centenares de inquilinos y la latencia de la DGII, una pasada puede durar más que el intervalo. `@ExclusiveJob` evita el solapamiento, pero no el retraso.
- **Diseño apto para PYMES; sin evidencia a escala.**

### 12.5 DevOps

| Aspecto | Estado | Evidencia |
|---|---|---|
| CI de `main` en este commit | **Verde** | Run `49045974731` *success*; PR #200 (`af502221`): `CI required`, `main`, `images` y CodeQL *success* |
| Check obligatorio y ruleset de `main` | **No aplicado** | `gh api repos/JSL-Technology/virtex/rulesets` devuelve `[]` |
| Imágenes firmadas, SBOM y alertas | IMP-SP | `release.yml`, `deploy/monitoring/fiscal-alerts.yml` (informe del 12-dic) |
| IaC y CD | **NO** | — |
| Respaldo y restauración probados en CI | IMP-V (código) | `tools/db/backup.sh`, `restore-test.sh` |

---

## 13. Auditoría de seguridad (superficie de facturación)

> Evaluación de diseño y código, con las pruebas del proyecto ejecutadas. **Sin pentest: no se declara «seguro».**

| Control | Estado | Evidencia |
|---|---|---|
| Aislamiento entre inquilinos | Verificado | `verify:rls`, `verify:tenancy` ✓ |
| Confianza en las firmas recibidas: cadena hacia las CA de INDOTEL en `FechaHoraFirma` y titular igual al RNC | Bueno | `signer-identity.ts`; `verify:trust-store` ✓ |
| Una sola referencia `URI=""` en la firma verificada (contra el *signature wrapping*) | Bueno | `ecf-signer.service.ts:118-133` |
| Receptor público: carga perezosa del certificado, caché, límite global | Bueno | Informe del 12-dic, verificado allí; suites ✓ |
| Cliente saliente hacia receptores: SSRF | Bueno | `dgii-counterparty-client.ts:55-67,161-179` |
| XML externo: XXE, ReDoS, tamaño | Bueno | Validador wasm sin acceso a archivos; `xml-scan.ts`; tope de 2 MB |
| Token DGII en caché compartida | Bueno | Cifrado con la clave de la aplicación (`dgii-auth.service.ts:165-170`) |
| Custodia de las claves privadas de los certificados | **Parcial** | AES-256-GCM con una clave de despliegue; sin KMS/HSM |
| Abuso propio hacia la DGII | **Deficiente** | F-02, F-03: riesgo de que la DGII **limite** al integrador, lo que afectaría a todos los inquilinos |
| Enumeración de clientes por RNC en el receptor | Riesgo aceptado (BAJO) | Requisito del modelo |

| Severidad | Vulnerabilidades o debilidades identificadas (sin pentest) |
|---|---|
| CRÍTICA / ALTA | Ninguna nueva en la superficie revisada |
| MEDIA | Custodia sin KMS (R-05); F-02 como vector de limitación por parte de la DGII |
| BAJA | Enumeración por RNC |

---

## 14. Preparación para el mercado y evaluación comercial

### 14.1 Adaptación

| Aspecto | Estado |
|---|---|
| Español, DOP, formatos de fecha y número, zona horaria del emisor | IMP-V |
| RNC y cédula; tipos B y E; secuencias por rango y vencimiento | IMP-V |
| e-CF completo (emisión, entrega, recepción, contingencia, POS) | IMP-V en estructura; NV en aceptación |
| Formatos DGII y TSS | IMP-SP |
| Alta de empresa con plan DO | IMP-V |
| Ensayo en pre-certificación desde el producto | **NO** (F-01) |
| Soporte, SLA, documentación de usuario, contratos | No consta (fuera de alcance) |

### 14.2 ¿Como qué puede venderse hoy? (solo lo técnico)

| Categoría | Veredicto técnico | Condición técnica pendiente |
|---|---|---|
| Software de facturación | **Piloto** | En RD, facturar es facturar electrónicamente para los obligados: falta la corrida real |
| Sistema administrativo | **Piloto controlado** | IaC y operación |
| Sistema contable | **Piloto con contador** | Validación de los borradores |
| ERP | **No todavía** | Módulos de madurez media (inventario, manufactura, etc.) |
| Software de facturación electrónica | **Piloto** | F-01, F-02, F-03 y la corrida en TesteCF |
| Plataforma SaaS empresarial | **No todavía** | IaC, carga, KMS |
| PSFE | **No** | §9, más la autorización |

### 14.3 Afirmaciones comerciales

| Se puede decir (con evidencia) | No debe decirse todavía |
|---|---|
| «Genera los 10 tipos de e-CF, el RFCE y los eventos ACECF, ANECF y ARECF conforme a los XSD oficiales de la DGII» | «Certificado», «homologado» o «aprobado por la DGII» |
| «Entrega el e-CF al receptor electrónico del comprador y gestiona su acuse» | «Proveedor autorizado de facturación electrónica» o «PSFE» |
| «Resuelve los rechazos de la DGII: reemisión o anulación, con `secuenciaUtilizada`» | «Probado con la DGII» |
| «Incluye contingencia y serie B controlada según el Instructivo» | «Declaraciones listas para presentar» |
| «Formatos 606, 607, 608, 609 y 623 con el diseño oficial» | «Cumple el 100 % de la normativa» |
| «Incorpora la Ley 30-26 y la NG 02-2026» | «Seguro», «alta disponibilidad», «escalable para grandes contribuyentes» |

---

## 15. Matriz de cumplimiento normativo (facturación)

| ID | Norma | Sección | Requisito | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|---|
| NC-01 | Ley 32-23 | arts. 2, 37 | Emitir e-CF | IMP-V (estructura) / NV (aceptación) | §7.1 | Sin transmisión real |
| NC-02 | Decreto 587-24 | arts. 40-43 | Contingencia y 72 h | IMP-V | `verify:invoicing` | — |
| NC-03 | Informe Técnico | §8 | Modelo emisor-receptor, pasos 1-4 | IMP-SP | Entrega y receptor | F-04 |
| NC-04 | Informe Técnico | §9 | RFCE < RD$250 000 | IMP-V (estructura) | `dgii-endpoints.ts:62`; RFCE 3/3 | — |
| NC-05 | Informe Técnico | §14 | ISC | IMP-V | `31-con-isc-especifico.xml` | — |
| NC-06 | Informe Técnico | §18.2.3 | QR y código de seguridad en la RI | IMP-SP | `dgii.adapter.ts:445-470` | F-05 [PC] |
| NC-07 | Descripción Técnica Servicios | — | Endpoints y contratos | IMP-SP | `dgii-endpoints.ts` | NV |
| NC-08 | Estándares de Comportamiento | Ambientes | Pre-certificación separada | **NO** | `dgii-config.service.ts:52-61` | **F-01** |
| NC-09 | Estándares de Comportamiento | Token / Errores de configuración | Reutilizar el token; detener y escalar ante errores de configuración | **ERR** | `fiscal-submission.reconciler.ts:51-71` | **F-02** |
| NC-10 | Estándares de Comportamiento | Consultas de estado (B2B) | Espera progresiva, parada, revisión manual | **ERR** | `fiscal-submission.service.ts:23,532-541` | **F-03** |
| NC-11 | Estándares de Comportamiento | Envío de comprobantes | Verificar antes de reenviar; `secuenciaUtilizada` | IMP-V | `adoptExistingTrackId`; `fiscal-rejection.service.ts` | — |
| NC-12 | Estándares de Comportamiento | Errores transitorios | Espera progresiva y límite | IMP-V | `contingencyRetryMinutes`, `backoffMinutes`; error visible a las 24 h | — |
| NC-13 | Estándares de Comportamiento | DirectorioFE | Caché con TTL | IMP-SP | `dgii-directory.service.ts` | — |
| NC-14 | Estándares de Comportamiento | §6.2 | Sustitutos solo a la DGII | IMP-V | `enqueue` | — |
| NC-15 | Estándares de Comportamiento | Transporte | HTTPS/TLS | IMP-V | `dgii-http.ts` | — |
| NC-16 | Ley 126-02 | — | Certificados acreditados | IMP-V | Almacén INDOTEL | — |
| NC-17 | NG 01-2020 | — | Acuse y aprobación comercial | IMP-SP | Receptor, ACECF | — |
| NC-18 | NG 07-2018 | — | 606-609 | IMP-SP | Formatos | OFV NV; F-08 |
| NC-19 | Ley 30-26; NG 02-2026 | art. 17 | Retenciones vigentes | IMP-SP [PC] | `taxes.ts` | Casos límite |

---

## 16. Matriz de evidencias (hallazgos de esta auditoría)

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente oficial o técnica | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| **F-01** | e-CF / configuración | Ambiente de pre-certificación por empresa | NO | `fiscal-regime-settings.entity.ts:14-19`; `dgii-config.service.ts:52-61` | Proceso de Certificación de Emisor (pruebas previas en pre-certificación); Estándares, «Ambientes FE» | No se puede ensayar ni rotar un certificado desde el SaaS | MEDIO |
| **F-02** | e-CF / transporte | Detener y escalar ante un error de configuración; no repetir la autenticación | ERR | `dgii.adapter.ts:418-423`; `fiscal-submission.service.ts:21,530`; `fiscal-submission.reconciler.ts:62-65`; `dgii-auth.service.ts:73-95` | Estándares, «Token de acceso», «Errores de configuración» | Hasta N autenticaciones fallidas por hora y empresa | MEDIO |
| **F-03** | e-CF / consulta | Espera progresiva y parada en la consulta de estado | ERR | `fiscal-submission.service.ts:23,287,532-541` | Estándares, «Consultas de estado (B2B)» | Sondeo indefinido cada 10 min | MEDIO |
| F-04 | e-CF / entrega | Paso 3: enviar al receptor tras el Track ID | IMP-SP (más conservador) | `dgii-counterparty-delivery.service.ts` `enqueue` (solo `ACCEPTED*`; ventana de 30 días) | Informe Técnico §8; nota 10 (la aprobación comercial solo cabe sobre e-CF aceptados) | El comprador recibe el e-CF más tarde; los e-CF de más de 30 días no se barren | BAJO |
| F-05 | RI | QR «versión 8» | [PC] | `fiscal-submission.service.ts:272` y `invoice-renderer.service.ts:418`, versión automática. Medido: una URL de timbre e-CF de 210 caracteres necesita la versión 9 (L) a 12 (Q). **No cabe en la versión 8 en ningún nivel**, tampoco el ejemplo oficial | Descripción Técnica Servicios, «Versión» | Posible observación en la revisión de la RI | BAJO |
| F-06 | e-CF / 607 | `TipoIngresos` por documento | PARCIAL | `dgii.adapter.ts` `buildContext`: `incomeTypeCode(org.fiscalProfile.tipoIngreso)` | Formato e-CF (IdDoc); NG 07-2018 (607) | Una empresa con ingresos de varios tipos los declara todos con uno | BAJO |
| F-07 | e-CF | `TipoPago` 3 (gratuito) | NO | `dgii.adapter.ts`: `tipoPago: isCredit ? '2' : '1'` | Formato e-CF | Obsequios y muestras sin tratamiento | BAJO |
| F-08 | Formatos | Dispensa del 607/608 a quien emite el 100 % en e-CF | NO reflejado [PC] | Sin referencias en `markets/do/returns` | Comunicación DGII reiterada el 30-nov-2026 | El usuario puede creer que debe presentarlos | BAJO |
| F-09 | DevOps | Fusión con CI obligatorio | ERR | Rulesets `[]` | Buena práctica [BP] | Regresiones posibles en la ruta fiscal | MEDIO |

---

## 17. Matriz de puntuaciones

Escala del encargo: 1-2 inexistente · 3-4 muy limitada · 5-6 parcial · 7-8 bueno, con mejoras pendientes · 9 muy alto · 10 plenamente demostrado. **Ningún área llega a 9 o 10 mientras no haya una aceptación real de la DGII o una operación real.**

| # | Área | 12-dic (`0d60aa59` + remediación) | **Hoy (`e1bec785`)** | Justificación | Deficiencias y riesgos | Recomendación |
|---|---|---|---|---|---|---|
| 1 | Completitud funcional | 8 | **8** | Ciclo e-CF completo; ISC; rechazos; entrega | F-01, F-06, F-07; IR-1, IR-18, RST | Fase 1-2 |
| 2 | Robustez | 7 | **7** | Outbox, *lease*, bloqueos, idempotencia, 1.749 pruebas | F-02, F-03 | Fase 1 |
| 3 | Madurez del producto | 5 | **5** | Diseño maduro | Cero operación real | Piloto |
| 4 | Arquitectura | 7 | **7** | Paquete por mercado, contratos, layout derivado del XSD | Estado por documento, no por empresa (F-02) | — |
| 5 | Calidad del código | 7 | **7** | Estricto, documentado, citado | Ritmo de cambio alto | Revisión |
| 6 | Seguridad | 6 | **6** | Confianza INDOTEL, RLS, SSRF, receptor | Sin pentest ni KMS | Pentest, KMS |
| 7 | Escalabilidad | 5 | **5** | Apto para PYMES por diseño | Reconciliador secuencial; sin carga | Pruebas de carga |
| 8 | Rendimiento | NV | **NV** | — | Sin pruebas | Carga |
| 9 | Mantenibilidad | 7 | **7** | Reglas con vigencia y catálogos derivados | 19 mercados de amplitud | — |
| 10 | Base de datos | 7 | **7** | 255 migraciones, sin deriva, RLS, retención | PITR/WORM en infraestructura | — |
| 11 | APIs e integraciones | 6 | **6** | Todos los servicios DGII y receptores en código | Ninguno probado; F-02, F-03 | TesteCF |
| 12 | DevOps | 5 | **5** | CI verde; imágenes firmadas; respaldo en CI | Ruleset sin aplicar (F-09); sin IaC ni CD | Aplicar el ruleset |
| 13 | Calidad contable | 8 | **8** | `verify:ledger`, `verify:invoicing`, `verify:purchasing` ✓ | Inventario de madurez media | — |
| 14 | Cumplimiento tributario DO | 6 | **6** | Ley 30-26, NG 02-2026, ISC | RST; casos límite [PC] | Contador |
| 15 | Formularios fiscales | 7 | **7** | 606-609, 623 y borradores | OFV NV; IR-1, IR-18; F-06, F-08 | Fase 2 |
| 16 | Facturación electrónica | 8 | **8** | 23/23 XSD y aritmética; ciclo completo | F-01, F-02, F-03; NV | Fase 1 |
| 17 | Preparación como emisor | 7 | **7** | Apto para entrar en pruebas | F-01 lo dificulta; NV | Fase 1 |
| 18 | Preparación como PSFE | 2 | **2** | Multiinquilino | KMS, delegación, tráfico agregado | §9 |
| 19 | Adaptación al mercado DO | 7 | **7** | Identidad, impuestos, formatos, POS | RST | — |
| 20 | Preparación comercial | 4 | **4** | Hay afirmaciones legítimas disponibles | Sin piloto ni operación | Fases 1-5 |

- **Media simple** (19 áreas con nota): 119 / 19 = **6,3**.
- **Ponderada**, con doble peso a las áreas 2, 6, 12, 14, 16, 17 y 20 (el mismo criterio de los informes anteriores): (119 + 43) / 26 = 162 / 26 = **6,2 / 10**.

> **Relación con la puntuación del 12-dic.** El informe del 12-dic subió las notas en su §23.5 tras la remediación. Esta auditoría **confirma** esas subidas, porque N-01…N-07 están verificados, y **no** las vuelve a subir: el CI verde de `main` mejora el área 12, pero el ruleset sin aplicar (F-09) la retiene, y F-01 a F-03 impiden subir las áreas 2, 11, 16 y 17. La nota global queda igual: **6,2**.

### 17.1 Índice específico: «¿qué tan listo está para facturar?»

| Bloque | ¿Listo en código? |
|---|---|
| 1. Generar el documento fiscal correcto (estructura, impuestos, numeración, firma, QR) | **Sí** (verificado: XSD y aritmética) |
| 2. Transmitirlo a la DGII y conocer su veredicto | Sí en código; **NV** |
| 3. Entregarlo al comprador no electrónico (RI) | Sí |
| 4. Entregarlo al comprador electrónico | Sí |
| 5. Recibir e-CF de proveedores y responder | Sí |
| 6. Resolver un rechazo | Sí |
| 7. Facturar en contingencia | Sí |
| 8. Facturar con ISC | Sí |
| 9. Reflejarlo en contabilidad y declaraciones | Sí |
| 10. Comportarse ante la DGII como exigen los Estándares (ambientes, errores, consultas) | **Parcial** (F-01, F-02, F-03) |

**Lectura:** 8 bloques plenamente listos en código, 1 parcial y 1 NV. **Índice: 8 / 10.**

---

## 18. Análisis de riesgos

| ID | Sev. | Descripción | Evidencia | Consecuencia | Prob. | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|---|---|
| R-01 | **ALTO** | Aceptación de la DGII nunca demostrada | §2 | Rechazos por reglas no documentadas en el primer cliente real | Media | Alto | 1 | Corrida en TesteCF (requiere F-01) |
| R-02 | MEDIO | Autenticación repetida ante credenciales rechazadas (F-02) | §7.3 | La DGII limita o bloquea la IP del integrador, **para todos los inquilinos** | Media | Alto | 1 | Interruptor por empresa y ambiente |
| R-03 | MEDIO | Sin pre-certificación por empresa (F-01) | §7.3 | Se prueba en CerteCF o en producción, lo que los Estándares prohíben | Alta | Medio | 1 | Ambiente `TEST` |
| R-04 | MEDIO | Sondeo indefinido (F-03) | §7.3 | Tráfico innecesario; casos colgados sin escalar | Alta | Medio | 1 | Espera progresiva y revisión manual |
| R-05 | MEDIO | Claves de los certificados sin KMS | §13 | Si se filtra la clave de despliegue, quedan expuestos los certificados de todos | Baja | Muy alto | 2 | KMS/HSM |
| R-06 | MEDIO | `main` sin protección (F-09) | §12.5 | Regresión en la ruta fiscal | Media | Medio | 1 | Aplicar `.github/rulesets/main.json` |
| R-07 | MEDIO | Reconciliador secuencial | §12.4 | Retrasos de transmisión con muchos inquilinos, con riesgo para las 72 h | Baja hoy | Medio | 3 | Colas por inquilino (BullMQ ya existe) |
| R-08 | BAJO | F-04 a F-08 | §16 | Observaciones en certificación; 607 impreciso | Media | Bajo | 2-3 | Fase 2 |

---

## 19. Roadmap

Estimaciones **preliminares**: suponen un desarrollador que ya conoce el código y reutiliza los servicios existentes.

### Fase 1: correcciones críticas para facturar (≈ 1-2 semanas)

| Tarea | Prior. | Problema | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
|---|---|---|---|---|---|---|
| Ambiente `TEST` (TesteCF) por empresa, con datos de prueba sin efecto contable ni declarativo | 1 | F-01 | — | Media (≈3-5 días) | Una empresa en `TEST` firma, envía y consulta en TesteCF desde un despliegue de producción, y sus documentos no entran en libros ni en declaraciones | Prueba de integración y captura de pantalla |
| Interruptor de credenciales rechazadas por empresa y ambiente | 1 | F-02 | — | Baja-media (≈2-3 días) | Tras el primer rechazo, 0 autenticaciones más hasta cambiar el certificado o reanudar a mano; alerta emitida | Prueba que cuenta las llamadas a `validarsemilla` |
| Espera progresiva, parada y revisión manual en las consultas | 1 | F-03 | — | Baja (≈1-2 días) | Intervalos crecientes; estado «revisión manual» tras N intentos o 72 h; métrica y alerta | Prueba del calendario de consultas |
| Corrida real en TesteCF: semilla, E31, E32/RFCE, E33, E34, consulta, Track IDs, directorio, entrega al receptor simulado de la DGII y ANECF | 1 | R-01 | Tarea 1; certificado de prueba | Media (≈3-5 días) | Todos los tipos «Aceptado» en TesteCF | Registro de Track IDs y respuestas archivados en `evidencias/` |
| Aplicar el ruleset de `main` | 1 | F-09 | Permiso de administrador | Baja (horas) | `gh api .../rulesets` lo lista como *active* | Salida de la API |

### Fase 2: cumplimiento fiscal y normativo (≈ 2-4 semanas)

- `TipoIngresos` por documento (F-06), `TipoPago` 3 (F-07) y entrega tras el Track ID como opción (F-04).
- Confirmar el QR con la DGII (F-05). Reflejar la dispensa del 607/608 (F-08) [PC].
- Cargar los TXT 606-609 y 623 en las herramientas oficiales y en la OFV de prueba.
- Revisión de un contador de los borradores IT-1, IR-17 e IR-2.
- IR-1, IR-18 y RST según el mercado objetivo.

### Fase 3: robustecimiento tecnológico (≈ 4-8 semanas)

- KMS/HSM para las claves.
- Colas por inquilino para transmisión y consultas.
- Firma y XSD fuera del hilo principal.
- Pruebas de carga en pre-certificación (los Estándares las ubican ahí).
- Pentest y DAST.
- IaC y CD.

### Fase 4: maduración del producto

- Panel de salud fiscal por empresa: certificado, delegación, colas y rechazos.
- Envío de la RI por correo con trazabilidad.
- Pasarelas locales.

### Fase 5: preparación comercial (fuera del alcance técnico)

- Certificación del piloto.
- Contratos, SLA y soporte.
- Facturación de la propia suscripción con e-CF.
- Si se busca, ruta PSFE.

---

## 20. Calificación global, clasificación y dictamen

| Medida | Valor |
|---|---|
| Calificación global ponderada | **6,2 / 10** (media simple 6,3) |
| Índice de preparación para facturar (§17.1) | **8 / 10** |
| Clasificación comercial | **MVP EN DESARROLLO (avanzado)**, en el umbral de **COMERCIALIZABLE CON LIMITACIONES** |

**Justificación de la clasificación.**

- **No es un prototipo.** Toda la cadena de facturación electrónica existe, es coherente, está probada con base de datos real y produce documentos que un validador independiente acepta y cuyos números cuadran.
- **Aún no es «comercializable con limitaciones».** Esa categoría exige que el núcleo esté demostrado en su entorno real, y en la facturación dominicana ese entorno es la DGII: **ningún documento ha sido aceptado nunca, ni siquiera en el ambiente de pruebas**. Además, tres defectos técnicos (F-01 a F-03) afectan precisamente a cómo el sistema se comporta frente a la DGII.

**Dictamen.**

Con lo que hay hoy en el código, **el software está técnicamente preparado para facturar electrónicamente en la República Dominicana en un piloto controlado**, una vez:

1. corregidos F-01, F-02 y F-03, que son correcciones acotadas, de 1 a 2 semanas;
2. superada una corrida real en TesteCF con todos los tipos.

Cumplidas esas dos condiciones, y certificado un primer cliente, que es el trámite excluido de esta evaluación, el producto pasaría a **COMERCIALIZABLE CON LIMITACIONES** como software de facturación electrónica para PYMES. Para grandes contribuyentes y para la figura de PSFE faltan KMS, carga, operación demostrable y, en el caso de PSFE, la autorización de la DGII.

> Estar listo técnicamente **no** es estar autorizado. Nada en este informe sustituye la certificación como emisor electrónico ni la autorización como PSFE.

---

## 21. Fuentes

**Oficiales, archivadas en el repositorio** (`docs/fiscal/do-republica-dominicana/`, con SHA-256 en `SHA256SUMS.txt`), consultadas el 13-dic-2026:

| Documento | Institución | Ruta |
|---|---|---|
| Ley 32-23 de Facturación Electrónica | Congreso Nacional | `07-marco-legal/Ley32-23_facturacion-electronica.pdf` |
| Decreto 587-24, Reglamento | Poder Ejecutivo | `07-marco-legal/Decreto587-24.pdf` |
| Ley 126-02 | Congreso Nacional | `07-marco-legal/Ley126-02_comercio-electronico-firma-digital.pdf` |
| NG 01-2020; NG 10-21 | DGII | `07-marco-legal/` |
| Avisos 06-26 y 14-26 | DGII | `07-marco-legal/` |
| Informe Técnico e-CF v1.0 | DGII | `01-tecnica/Informe Técnico e-CF v1.0.pdf` (§8, §9, §14, §18.2.3) |
| Descripción Técnica Servicios DGII | DGII | `01-tecnica/` (endpoints, directorio, QR) |
| **Estándares de Comportamiento Esperado en la Integración** | DGII | `01-tecnica/` (§4: ambientes, token, consultas, errores, directorio; §6.2) |
| Proceso de Certificación para ser Emisor Electrónico | DGII | `03-certificacion-emisores/` (pre-certificación) |
| XSD e-CF 31-47, RFCE, ACECF, ANECF, ARECF, Semilla v1.0 | DGII | `05-xsd/` |
| Ley 30-26; NG 02-05; NG 02-2026; Reglamento 293-11 | Congreso / DGII | `09-normativa-complementaria/` |

**En línea**, consultadas el 13-dic-2026:

- DGII, «Nuevos plazos de Facturación Electrónica para colmados, pymes y otros sectores» (30-nov-2026): <https://www.dgii.gov.do/noticias/Paginas/Nuevos-plazos-Facturacion-Electronica-colmados-pymes-otros-sectores.aspx>. Citado también en el informe del 12-dic.
- Diario Libre, «Nuevos plazos para facturar electrónicamente […] serán anunciados en primer trimestre del 2027» (30-nov-2026): <https://www.diariolibre.com/economia/finanzas/2026/11/30/facturacion-electronica-en-republica-dominicana-nuevos-plazos-anuncia/3735693>. Fuente secundaria: plazos, sin sanciones «por el momento», dispensa del 607/608 a quien emite el 100 % en e-CF.
- Diario Libre, «DGII ampliará plazo para facturación electrónica…» (17-nov-2026): <https://www.diariolibre.com/economia/finanzas/2026/11/17/dgii-ampliara-plazo-para-facturacion-electronica/3723073>.
- El Día, «DGII ampliará el plazo […] tras protestas de colmaderos»: <https://eldia.com.do/dgii-ampliara-el-plazo-de-facturacion-electronica-para-micro-y-pequenos-contribuyentes-tras-protestas-de-colmaderos/>.
- DGII, «Emisión exclusiva de facturas electrónicas para Grandes Locales y Medianos contribuyentes desde noviembre»: <https://dgii.gov.do/noticias/Paginas/DGII-informa-emision-exclusiva-de-facturas-electronicas-para-Grandes-Locales-y-Medianos-contribuyentes-desde-noviembre.aspx>.
- Thomson Reuters, actualizaciones regulatorias de la República Dominicana (XSD 33/34 e Informe Técnico, abr-2026): <https://europe.thomsonreuters.com/no/compliance/regulatory-updates/dominican-republic>. Fuente secundaria.
- DGII, Aviso 17-26 (enlace listado por buscadores): <https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/17-26.pdf>. **HTTP 404 al consultarlo**; su contenido queda [PC].

---

## 22. Inventario de lo revisado y lo pendiente

| Material | Revisión |
|---|---|
| `einvoicing/regimes/do/**`, `einvoicing/services/**` | **Profunda**: adaptador, firma, endpoints, autenticación, transporte, reconciliador, rechazos, entrega, configuración |
| `client-web` (configuración fiscal y detalle de factura) | Dirigida |
| `invoices/`, `pos/`, `accounts-payable/`, `markets/`, `compliance/` | Jest completo de cada módulo y verificaciones `verify:*` |
| Migraciones | 255 ejecutadas; deriva comprobada |
| Documentación oficial DO | Lectura dirigida: Informe Técnico, Descripción Técnica, **Estándares de Comportamiento**, Proceso de Certificación |
| CI y reglas de GitHub | Runs de `e1bec785` y `af502221`; rulesets |
| **Pendiente** | Transmisión real a la DGII; carga en la OFV y el SUIR; pentest; pruebas de carga; revisión de un contador y un abogado; suite completa del frontend; revisión línea por línea del resto del monorepo |
