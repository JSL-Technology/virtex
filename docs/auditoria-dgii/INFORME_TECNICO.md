# Informe técnico

**Fecha:** 2026-12-09 · **Commit:** `df1edb40` · **Alcance:** el código accesible del repositorio, ejecutado en local. Sin documentación oficial descargada (BLQ-01), sin DGII (BLQ-02) y sin infraestructura (BLQ-03).

Cada afirmación lleva su tipo: **[HECHO]** = comprobado, con su evidencia; **[HALLAZGO]** = defecto deducido de un hecho; **[HIPÓTESIS]** = depende de un documento oficial que no se leyó; **[RECOMENDACIÓN]**.

## 1. Módulo e-CF: lo que funciona

- **[HECHO]** Canalización completa construir → validar (reglas propias) → firmar → transmitir → sondear, montada sobre un outbox con claim y lease. Dos procesos que compiten por un documento producen una sola transmisión (TEST-004, TEST-021).
- **[HECHO]** Autenticación por semilla firmada con un token en caché por inquilino **y** ambiente, renovado 60 s antes de vencer (`dgii-auth.service.ts`; TEST-003).
- **[HECHO]** Firma XMLDSig RSA-SHA256 con C14N inclusiva, verificable con `xml-crypto` (TEST-008).
- **[HECHO]** Secuencias e-NCF con `SELECT … FOR UPDATE`, restricciones de límites y cursor en la base, y un único rango activo por tipo y serie (`\d fiscal_document_ranges`; TEST-022).
- **[HECHO]** Idempotencia ante respuestas perdidas: el documento queda `SENT` y se consulta; desde el segundo intento se busca el trackId existente (TEST-023, contra un doble de prueba).
- **[HECHO]** Ambiente fiscal por inquilino; un inquilino sin configuración va a CerteCF y nunca a producción por defecto (`dgii-config.service.ts`).
- **[HECHO]** Interruptor de efectos externos: un proceso que no debe hablar con autoridades fiscales no lo hace, y queda en «no transmitido» en vez de inventar un veredicto (`config/external-effects.ts`).
- **[HECHO]** Los estados que la DGII no documenta no se adivinan: cualquier valor desconocido queda `PENDING` (`dgii-estado.ts`).

## 2. Módulo e-CF: lo que falta o está mal

El detalle está en BRECHAS_Y_CORRECCIONES.md. En síntesis:

- **[HECHO → HALLAZGO]** Sin XSD y sin validación XSD (BR-001). La frase final de `verify:ecf` no lo refleja.
- **[HECHO → HALLAZGO]** Sin RFCE; todo E32 va a `recepcionfc` con el e-CF completo (BR-002).
- **[HECHO → HALLAZGO]** Sin servicios web receptores, sin ARECF y sin consulta del directorio (BR-003, 004, 027).
- **[HECHO → HALLAZGO]** En divisa, los totales van en la moneda de la transacción (BR-005).
- **[HECHO → HALLAZGO]** Cada reintento firma de nuevo y sobrescribe la evidencia (BR-006).
- **[HECHO → HALLAZGO]** Un 401 o un 403 se registra como rechazo terminal (BR-010).
- **[HECHO + HIPÓTESIS]** Desviaciones de estructura en el e-CF y en el ANECF (BR-011, BR-012), y endpoints dudosos (BR-013).

## 3. Contraste por tipo de e-CF (§8.1)

Sin los XSD, **ningún tipo puede declararse conforme**. Lo que el código hace por tipo:

| Tipo | Construcción | Reglas propias específicas | Envío | Observación |
| --- | --- | --- | --- | --- |
| 31 Crédito fiscal | Constructor genérico | Exige RNC del comprador | Recepción | BR-011 |
| 32 Consumo | Genérico | RNC del comprador solo a partir de 250 000 | **recepcionfc, siempre** | BR-002, BR-014 |
| 33 Nota de débito | Genérico + referencia | `InformacionReferencia` | Recepción | XSD modificado el 01/04/2026 |
| 34 Nota de crédito | Genérico + referencia | `InformacionReferencia` | Recepción | Sin `IndicadorNotaCredito`; XSD modificado el 01/04/2026 |
| 41 Compras | Genérico | — | Recepción | Faltan los campos de retención y la inversión de roles: NO VERIFICADO |
| 43 Gastos menores | Genérico | — | Recepción | Sin comprador; NO VERIFICADO |
| 44 Regímenes especiales | Genérico | Exige RNC | Recepción | NO VERIFICADO |
| 45 Gubernamental | Genérico | Exige RNC | Recepción | NO VERIFICADO |
| 46 Exportaciones | Genérico | Identificador extranjero o RNC | Recepción | Sin datos de transporte ni de aduana: NO VERIFICADO |
| 47 Pagos al exterior | Genérico | — | Recepción | NO VERIFICADO |

## 4. Firma y certificados (§8.4, §11)

- **[HECHO]** `EcfSignerService`: firma envolvente con `Reference URI=""`, transformaciones enveloped + C14N, `X509Certificate` en `KeyInfo`.
- **[HIPÓTESIS]** «Firmado de e-CF» (DOC-07) podría exigir una sola transformación y un `FechaHoraFirma` igual al momento real de la firma (BR-023).
- **[HECHO]** Bóveda: AES-256-GCM, scrypt y sal por registro; se guardan el PKCS#12 y su contraseña; clave maestra en la variable `SIGNING_CERT_ENCRYPTION_KEY`; la clave privada se descifra en la memoria del proceso de la API para cada firma.
- **[HECHO]** Al cargar un certificado se identifica el certificado del titular por la coincidencia con la clave privada, se inspeccionan titular y emisor, y la cadena se valida contra raíces configurables. Sin raíces configuradas, la respuesta es `no_trust_store`.
- **[HECHO]** Un certificado vencido no firma (`loadCertificate`).
- **[HALLAZGO]** No hay HSM ni KMS, ni rotación de la clave maestra, ni consulta de revocación, ni step-up al subir un certificado (BR-018, BR-021).
- **[HIPÓTESIS / PENDIENTE DE DICTAMEN]** Si el modelo B es admisible según el art. 22 del Decreto 587-24 (CERT-001).
- **[RECOMENDACIÓN]** ARQUITECTURA_OBJETIVO.md §3.

## 5. Representación impresa (§8.8)

- **[HECHO]** PDF generado con Chromium a partir de HTML, QR como imagen embebida generada a partir de `verificationUrl`, y código de seguridad visible.
- **[HALLAZGO]** Los datos fiscales salen de la entidad `Invoice`, no del XML firmado (BR-019). No se ha contrastado con los modelos ilustrativos (DOC-02).

## 6. Arquitectura SaaS y aislamiento (§12)

- **[HECHO]** RLS **activado y forzado** en las 8 tablas fiscales y de compras revisadas, con la política `tenant_isolation` sobre `app.current_organization` (TEST-011).
- **[HECHO]** Como el rol `virtex_app`, las 17 comprobaciones de `verify:rls-runtime` aprueban: lectura sin filtro, query builder, transacciones, query runner propio, trabajos por empresa, contexto tras un `await` y SSO (TEST-010).
- **[HECHO]** Triggers `virtex_assert_same_tenant` impiden que una fila referencie a otra empresa.
- **[HECHO]** La caché de tokens DGII tiene clave `organizationId:ambiente`.
- **[HALLAZGO]** El ciclo de vida del inquilino borra la evidencia fiscal (BR-007).
- **[NO VERIFICADO]** Caché HTTP, exportaciones, logs y respaldos por inquilino. Las 10 pruebas controladas del encargo (§12) se cubren en parte con las puertas del repositorio (1, 3, 4, 5, 6 y 7). La 2 (acceso vertical), la 8 (filtración por caché), la 9 (exportaciones) y la 10 (endpoints administrativos) no se ejecutaron como pruebas específicas en esta sesión.

## 7. Seguridad (§13)

- **[HECHO]** Puertas en verde: `verify:tenant-scope`, `verify:env-gating`, `verify:crypto`, `verify:role-assignment`, `verify:session-revocation`, `verify:identity-writes`, `verify:subscription-writes`, `verify:step-up-coverage` y `verify:body-dto`. Fallan 4 subpruebas de `verify:desktop-policy` (TEST-020).
- **[HECHO]** Arrancar sin `NODE_ENV` explícito se rechaza; producción exige todos los secretos (la validación de configuración se observó al ejecutar).
- **[HECHO]** Todas las rutas e-CF exigen permiso (`@HasPermission`).
- **[HALLAZGO]** Sin step-up al subir o desactivar certificados (BR-021).
- **[HALLAZGO / LEGAL]** La captura de compras envía el XML del proveedor a un proveedor de IA externo (BR-015; Ley 172-13: requiere revisión jurídica).
- **[NO VERIFICADO]** OWASP API completo, prueba de penetración, infraestructura, MFA y cuentas administrativas de plataforma.

## 8. Concurrencia e integridad (§15)

- **[HECHO]** Las pruebas de concurrencia existentes aprueban: claim exclusivo y bloqueo de la secuencia (TEST-021, TEST-022).
- **[NO VERIFICADO]** Carga, latencia, rendimiento, interbloqueos bajo presión. **No se publica ninguna métrica.**

## 9. Documentación institucional (§17)

Estado de los 30 documentos del encargo. **Existente/vigente** significa aprobado y reflejo de controles reales.

| # | Documento | Estado | Dónde |
| --- | --- | --- | --- |
| 1 | Arquitectura técnica | Existe, incompleta (no es institucional) | `docs/arquitectura/` |
| 2 | Arquitectura e-CF | Existe, incompleta | Este expediente y los comentarios de código |
| 3 | Flujo de emisión | Existe, incompleta | `ARQUITECTURA_ACTUAL.md` |
| 4 | Flujo de recepción | Inexistente (no hay recepción) | — |
| 5 | Integración DGII | Existe, incompleta | Comentarios de `regimes/do/` |
| 6–8 | Manuales de instalación, configuración y administración | Existen, incompletos (técnicos) | `README.md`, `docs/DEPLOYMENT.md` |
| 9–10 | Manuales de operación y de soporte | Inexistentes | — |
| 11 | Política de seguridad | Inexistente (`SECURITY.md` trata de divulgación de vulnerabilidades) | — |
| 12 | Política de privacidad | No verificada | — |
| 13–16 | Respaldos, restauración, continuidad, DR | Inexistentes (solo objetivos en `docs/arquitectura/06`) | — |
| 17 | Procedimiento de incidentes | Inexistente | — |
| 18 | Política de accesos | Inexistente como política | — |
| 19 | Procedimiento de cambios | Inexistente como procedimiento (hay CI y PR) | — |
| 20 | Gestión de certificados | Inexistente | — |
| 21 | Conservación documental | Inexistente | — |
| 22 | Atención al contribuyente | Inexistente | — |
| 23 | SLA | Inexistente | — |
| 24 | Actualización de versiones DGII | Inexistente | — |
| 25 | Registro de pruebas | Existe (este expediente) | `RESULTADOS_DE_PRUEBAS.md` |
| 26 | Evidencias de certificación | Inexistente | — |
| 27 | Alta y baja de clientes | Inexistente (y la baja borra la evidencia: BR-007) | — |
| 28–29 | Contratos y responsabilidades del proveedor | No verificados | — |
| 30 | Protección de datos | No verificado | — |

**[RECOMENDACIÓN]** No redactar políticas antes de implantar los controles que van a describir (T-51 depende de la fase 1 y de T-55).
