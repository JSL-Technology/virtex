# Prueba real contra TesteCF (DGII) — 13 de diciembre de 2026

**Código probado:** rama `claude/eager-keller-hrzy9b`, commit `1a61a44f` (auditoría `d191d34d` más la corrección de H-02).
**Ambiente DGII:** TesteCF (`https://ecf.dgii.gov.do/testecf`, consumo en `https://fc.dgii.gov.do/testecf`). Para contrastar, algunas llamadas se hicieron también a CerteCF.
**Fecha de las llamadas:** 13-dic-2026, de 22:24 a 22:32 UTC (18:24-18:32 hora de RD).
**Complementa a:** [`../2026-12-13-auditoria-integral-RD-d191d34d/INFORME.md`](../2026-12-13-auditoria-integral-RD-d191d34d/INFORME.md).

---

## 1. Resumen

Se hicieron llamadas reales a los servicios de TesteCF de tres formas:

1. **Sondeo directo** (`curl`) de los 13 servicios que usa el producto.
2. **Servicios del producto aislados:** `DgiiAuthService` y `DgiiTransportService` contra TesteCF, sin base de datos.
3. **Flujo completo de la aplicación:** se arrancó el `AppModule` real sobre PostgreSQL y Redis, se creó un inquilino dominicano y se cargaron sus rangos y su certificado. Se emitieron una factura E31 y una E32, que pasaron por el outbox fiscal y el adaptador DGII hasta TesteCF.

**Resultado.** Todo lo que el producto hace antes de la DGII funcionó como se esperaba, y cada respuesta real de la DGII se interpretó correctamente:

- la semilla se obtiene y se firma;
- la DGII lee la firma y responde;
- el rechazo de credenciales se reconoce como problema de configuración, no como caída ni como rechazo del documento;
- se suspende el intercambio y no se insiste;
- un token rechazado se descarta;
- los XML firmados que el producto guarda validan contra el XSD oficial, y su firma verifica con `xmlsec1`.

**Lo que no se pudo probar, y por qué.** La DGII se detuvo en la autenticación: respondió **«Tipo de certificado no admitido»** (HTTP 400) porque la prueba firmó con un certificado autofirmado. Para pasar de ahí hacen falta dos cosas que este entorno no tiene:

- un certificado digital emitido por una entidad acreditada por INDOTEL;
- un RNC dado de alta como postulante en TesteCF.

Sin ellos no hay token, así que **no se probaron**:

- la recepción del e-CF (Track ID);
- la consulta del resultado;
- la recepción del RFCE;
- las consultas con token válido (consulta de Track ID, validez, directorio);
- la aprobación comercial;
- la anulación de rangos;
- la verificación del QR con un documento aceptado.

La [sección 6](#6-cómo-completar-la-prueba) explica cómo completarla.

**Errores encontrados:** ningún fallo bloqueante. Hay cuatro observaciones; una de ellas es una decisión de diseño con efecto visible en el ticket del punto de venta.

| ID | Severidad | Resumen |
|---|---|---|
| T-01 | MEDIA (diseño) | Mientras el intercambio está suspendido, los documentos nuevos **no se sellan**: el ticket sale sin código de seguridad ni QR, y `FechaHoraFirma` será la de la reanudación. |
| T-02 | BAJA | El ambiente que se registra («CERTIFICATION») puede no coincidir con el que se usó realmente (TesteCF) cuando el proceso fija `EINVOICE_DO_ENVIRONMENT`. |
| T-03 | BAJA | `isCredentialRefusal` no reconoce el texto real «Tipo de certificado no admitido». |
| T-04 | INFORMATIVA | El host de consumo responde 500 de forma intermitente (≈20 %) donde debería responder 401. El producto lo trata como fallo transitorio, que es lo correcto. |

---

## 2. Alcance y límites

| Parte del ciclo e-CF | ¿Probada contra TesteCF? | Resultado |
|---|---|---|
| Obtener la semilla | **Sí** | HTTP 200, `SemillaModel` indentado, con fecha en −04:00 |
| Firmar la semilla (producto) y validarla con el XSD `Semilla v.1.0` | **Sí** | Válida. La semilla sin firmar no lo es, como cabe esperar: el XSD exige `Signature`. |
| `validarsemilla` con certificado no acreditado | **Sí** | HTTP 400 `"Tipo de certificado no admitido"` |
| Interpretar ese rechazo (producto) | **Sí** | `DgiiCredentialsRefusedError` → `NOT_CONFIGURED` y suspensión del intercambio |
| Recordar el rechazo sin volver a llamar (F-02) | **Sí** | 2.º intento: 0 llamadas HTTP, 0 ms |
| Reanudar tras «corregir» (`resumeAuthority`) | **Sí** | Se olvida el rechazo guardado y se repite el saludo con la DGII (llamadas reales) |
| Las 8 operaciones de transporte con un token rechazado | **Sí** | Todas: 401 → `authority_token_rejected` e `invalidate()` llamado una vez |
| Construir, validar, firmar y guardar E31 y E32 desde una factura real | **Sí** (local) | XSD oficial: válidos; `xmlsec1`: firma OK |
| URL del QR (consultatimbre y consultatimbrefc) | **Parcial** | La DGII acepta las URL (HTTP 200), pero no puede confirmar nada de un documento que nunca recibió |
| Obtener el token (validación de la semilla aceptada) | **No** | Necesita certificado acreditado y RNC postulante |
| Recepción del e-CF / Track ID / `consultaresultado` | **No** | Necesita token |
| Recepción y consulta del RFCE | **No** | Necesita token |
| `consultatrackids` con respuesta real («TrackId no encontrado») | **No** | Necesita token. Que no existe en CerteCF (404) **sí** se comprobó. |
| `consultaestado`, `consultadirectorio`, aprobación comercial, anulación | **No** | Necesitan token |

**Conclusión del alcance.** El producto llega a la DGII con peticiones que esta procesa: la semilla firmada no se rechazó por formato ni por firma ilegible, sino por el **tipo de certificado**. Eso indica que la DGII pudo leer la firma y extraer de ella el certificado. Por sí solo no demuestra que, con un certificado válido, la firma se aceptaría, ni que se aceptarían los e-CF.

---

## 3. Método y entorno

- **Red:** se añadieron `ecf.dgii.gov.do` y `fc.dgii.gov.do` al entorno de la sesión, con aprobación del usuario.
- **Certificado:** el autofirmado de prueba de la auditoría. En el flujo completo se usó el que genera `makeTestCertificate` de `tools/verify`, con el RNC del inquilino. **No se usó ningún certificado real ni ningún dato del usuario.**
- **Datos:** inquilino y RNC sintéticos con dígito verificador válido (p. ej. 131412831 y 132132505). En TesteCF no corresponden a contribuyentes reales.
- **Interruptor de efectos externos:** el flujo completo se ejecutó con `EXTERNAL_EFFECTS=fiscal_authority` y `EINVOICE_DO_ENVIRONMENT=TesteCF`, con `NODE_ENV=development`.
- **Scripts** (reproducibles, con las instrucciones en su cabecera):
  - [`evidencias/scripts/servicios-testecf.ts`](evidencias/scripts/servicios-testecf.ts): servicios aislados. Se ejecutó dos veces con el mismo resultado.
  - [`evidencias/scripts/flujo-completo-testecf.ts`](evidencias/scripts/flujo-completo-testecf.ts): factura → outbox → adaptador → DGII. Se ejecutó dos veces.

---

## 4. Resultados en detalle

### 4.1 Sondeo directo de los servicios

Tabla completa en [`evidencias/respuestas-crudas/sondeo-curl.txt`](evidencias/respuestas-crudas/sondeo-curl.txt). Lo que importa para el código:

- **La semilla llega indentada.** Eso justifica que el firmante compacte el XML antes de firmar; sin ello, el `DigestValue` no coincidiría con lo que la DGII canoniza.
- **`validarsemilla` contesta un error como una cadena JSON suelta** (`"Tipo de certificado no admitido"`, `application/json`), no como objeto `{ mensaje }`. `dgiiMessages` lo extrae bien: ese formato estaba previsto.
- **Todos los servicios responden 401 sin cuerpo ante un token inválido,** con `WWW-Authenticate: Bearer error="invalid_token"`. Es lo que el transporte trata como «renovar el token, no rechazar el documento».
- **En CerteCF, `consultatrackids` responde 404 con una página HTML de IIS.** Confirma que el servicio no existe en certificación, y que la corrección de H-02 (`trackIds: null` en CerteCF, «no hay a quién preguntar») era la correcta. Antes, esa consulta habría fallado en cada reintento en CerteCF y, con la corrección, habría mandado todo a contingencia.
- **Un POST vacío a `validarsemilla` devuelve 411 en HTML** (lo genera IIS). El producto nunca envía cuerpo vacío, pero si ocurriera, `isHtmlBody` evita que se tome como veredicto de la DGII.

### 4.2 Servicios del producto, aislados

Salida completa en [`evidencias/servicios-producto-testecf.txt`](evidencias/servicios-producto-testecf.txt).

| Operación | Respuesta de la DGII | Qué hizo el producto | ¿Lo esperado? |
|---|---|---|---|
| `DgiiAuthService.getToken` | 200 semilla; 400 «Tipo de certificado no admitido» | `DgiiCredentialsRefusedError(["Tipo de certificado no admitido"])`, registrado como `dgii_credentials_refused` | Sí |
| `getToken` repetido | — | El mismo error en 0 ms, sin llamadas HTTP (rechazo recordado por certificado) | Sí |
| `sendEcf` | 401 | `authority_token_rejected` (503 interno, reintentable); `invalidate()` una vez | Sí |
| `queryStatus` | 401 | Ídem | Sí |
| `queryTrackIds` | 401 | Ídem. Con la corrección de H-02, el adaptador lo convierte en contingencia **sin retransmitir** | Sí |
| `queryEcfValidity` | 401 | Ídem | Sí |
| `sendConsumoSummary` (RFCE) | 401 | Ídem | Sí |
| `queryConsumoSummary` | 401 | Ídem | Sí |
| `sendCommercialApproval` | 401 | Ídem | Sí |
| `voidSequenceRange` | 401 | Ídem | Sí |

Ningún 401 se registró como rechazo del documento. Esto es lo importante: un 401 tomado por rechazo marcaría como anulado un comprobante válido.

### 4.3 Flujo completo de la aplicación

Registro completo en [`evidencias/flujo-completo-testecf.log`](evidencias/flujo-completo-testecf.log).

1. **Inquilino.** Se creó, con rangos E31 y E32 y certificado cargado. `invoicingContext` → `ready=true`, sin nada pendiente.
2. **E31 (crédito fiscal, RD$1.180,00).**
   - Se emite con el e-NCF `E310000000001`.
   - El outbox lo **sella** (código de seguridad, QR de `testecf/consultatimbre`, `signature_time`) y lo guarda **antes** de transmitir.
   - Llamadas reales: `GET semilla` → 200; `POST validarsemilla` → 400.
   - Estado final: **`NOT_CONFIGURED`**, con el mensaje de la DGII tal cual; intercambio **suspendido** para el inquilino.
   - Al reprocesar: **ninguna llamada** a la DGII.
3. **E32 (consumo < RD$250.000, ruta RFCE).**
   - Se emite con `E320000000001`.
   - El outbox lo encuentra suspendido y lo deja en `NOT_CONFIGURED`, con el aviso «El intercambio con la autoridad está suspendido…». **No lo sella** (ver T-01).
4. **Reanudación** (lo que hace una persona desde Configuración fiscal).
   - Se reencolan 2 documentos.
   - Se reprocesa el E32: ahora **se sella** (QR de `fc.dgii.gov.do/testecf/consultatimbrefc` con los 4 parámetros del consumo) y se repite el saludo real con la DGII. Vuelve a ser rechazado y vuelve la suspensión.
5. **Los XML que el producto guardó**, en [`evidencias/xml/`](evidencias/xml/):
   - `producto-E31-firmado.xml` es **válido** con el XSD oficial *e-CF 31 v1.0* (con el parche en memoria que el producto también aplica);
   - `producto-E32-firmado.xml` es **válido** con *e-CF 32 v1.0*;
   - `xmlsec1 --verify`: **OK** en los dos y en la semilla firmada (referencias 1/1);
   - cuadran MontoTotal 1.180,00 = 1.000,00 + ITBIS 180,00 (18 %);
   - `FechaHoraFirma` en hora de RD (18:28), coherente con el reloj de la DGII (`fecha` de la semilla: 18:24 −04:00).

---

## 5. Observaciones y errores

### T-01 — Con el intercambio suspendido, el documento no se sella (MEDIA, decisión de diseño)

**Qué pasa.** `FiscalSubmissionService.run()` comprueba la suspensión **antes** de `sealAndStore()`. Mientras el intercambio está suspendido (la DGII rechazó las credenciales), cada documento nuevo se queda sin sellar:

- sin código de seguridad;
- sin `FechaHoraFirma`;
- sin URL del QR.

`transmitAndAwaitSeal` (punto de venta) no espera más de lo necesario: la promesa termina sin sello y **el ticket se imprime sin el timbre**. Al reanudar, el documento se sella con la fecha y hora de la reanudación, que pueden ser días después de la venta.

**Evidencia.** El E32 del flujo completo no tenía `document_key`, `verification_url` ni `sealed_at` hasta la reanudación (ver el registro).

**Por qué es así.** Es intencionado: la prueba de `fiscal-submission.spec.ts` dice «The next document is not even built».

**Contradicción.** El propio código promete en `run()` que *«lo que se imprime para el comprador existe desde ese momento, conteste lo que conteste la autoridad»*, y en contingencia (la DGII caída) sí se sella antes de transmitir.

**Recomendación.** Sellar, que es local y no envía nada a la DGII, y después comprobar la suspensión: el documento que tiene el comprador sería el mismo que se transmita al reanudar. Si se mantiene así, el ticket debería decir de forma explícita que el comprobante está pendiente de sello.

### T-02 — El ambiente registrado puede no ser el usado (BAJA)

**Qué pasa.** Hay dos fuentes de verdad para el ambiente:

- `AuthorityConductService.environmentOf` lee **solo** la fila `fiscal_regime_settings` (por defecto, `CERTIFICATION`);
- `DgiiConfigService.environmentFor` **antepone** `EINVOICE_DO_ENVIRONMENT` en procesos `development`/`test`, y lo usa en cualquier proceso cuando no hay fila y `EINVOICE_PROCESS_CREDENTIALS=allow`.

**Evidencia.** El documento se envió a **TesteCF**, pero se registró con `environment = "CERTIFICATION"`, y la suspensión quedó a nombre de «CERTIFICATION».

**Efecto.**

- En desarrollo o en *staging* con `NODE_ENV=development`, los registros y la suspensión mencionan un ambiente que no es el real.
- La protección F-01 («un documento pertenece al ambiente al que se envió») compara un valor que no es el que se usó para transmitir.
- En producción solo ocurre si falta la fila de configuración **y** está permitida la configuración por proceso.

**Recomendación.** Que el ambiente registrado salga de la misma función que decide adónde se envía. Por ejemplo, que el adaptador lo devuelva al sellar o transmitir, o que `environmentOf` delegue en el régimen.

### T-03 — Un texto real de rechazo de credenciales que el reconocedor no conoce (BAJA)

**Qué pasa.** `isCredentialRefusal(["Tipo de certificado no admitido"])` devuelve `false`.

**Efecto.**

- En la **autenticación** no influye: allí todo 4xx con mensajes de la DGII se trata como rechazo de credenciales, y así funcionó en la prueba.
- En **recepción, aprobación comercial y anulación**, `post()` sí usa ese reconocedor. Si la DGII devolviera allí ese texto con un 4xx, el documento quedaría como **rechazado** (`REJECTED`) en lugar de «configuración».

**Recomendación.** Añadir el patrón (`tipo de certificado no admitido`, `certificado no admitido`) y un caso en `dgii-error-message.spec.ts` con el texto literal de TesteCF.

### T-04 — El host de consumo responde 500 de forma intermitente (INFORMATIVA)

**Qué pasa.** Ante un token inválido, `fc.dgii.gov.do/testecf/recepcionfc` respondió 401 casi siempre, pero **500 con HTML vacío** (pasarela Citrix) en 4 de ~17 intentos. `ecf.dgii.gov.do` respondió 401 en 10 de 10.

**Efecto en el producto.** Un 500 se trata como fallo transitorio: reintento y, si persiste, contingencia. Es lo correcto. El único efecto es que, si la causa fuera un token revocado, ese 500 no lo invalida y se reintenta con él hasta que caduca solo. El producto renueva el token un minuto antes de su vencimiento, así que el efecto es acotado.

**Recomendación.** Ninguna inmediata. Vale la pena vigilarlo en la certificación real.

### Otras comprobaciones sin hallazgo

- `consultatimbre` y `consultatimbrefc` aceptan las URL que genera el producto: codificación de `FechaFirma` con `%20`/`%3A` y 7 o 4 parámetros según el caso. **Ojo:** la página responde «No fue encontrada la factura (e-CF)» también con parámetros incompletos o mal codificados, así que **solo una aceptación real puede validar el QR**.
- El historial `messages` de un envío acumula los avisos de intentos anteriores (p. ej. el aviso de suspensión ya levantada junto al rechazo nuevo). Es un registro histórico deliberado (`appendOnce`), no un error. En pantalla, conviene mostrar primero el último.

---

## 6. Cómo completar la prueba

Para recorrer el ciclo completo (token → Track ID → Aceptado/Rechazado, RFCE, consultas, aprobación comercial y anulación) hace falta:

1. **Un certificado digital para facturación electrónica** (.p12/.pfx) emitido por una entidad acreditada por INDOTEL, a nombre del RNC (o de un representante delegado para él).
2. **El RNC dado de alta como postulante** para emisor electrónico en la Oficina Virtual de la DGII, con acceso a TesteCF y la delegación del certificado registrada.
3. **Ejecutar los dos scripts de [`evidencias/scripts/`](evidencias/scripts/)** con ese certificado: en el flujo completo, sustituir `makeTestCertificate` por la carga del .p12. Lo más seguro es que lo ejecute el propio titular en su equipo o en su *staging*. **El certificado y su contraseña no deben pegarse en un chat ni subirse al repositorio.**

Después de esa prueba quedarían por verificar, sobre todo:

- el `trackId` y los estados reales de `consultaresultado` («En Proceso», «Aceptado», «Aceptado Condicional», «Rechazado»);
- el formato real de «TrackId no encontrado» en `consultatrackids`, que el código supone que es HTTP 400 con `{ codigo: 0, estado }`;
- la respuesta síncrona del RFCE y su campo `secuenciaUtilizada`;
- que el QR de un documento aceptado se resuelva en `consultatimbre`.

---

## 7. Conclusión

Con lo que existe hoy, **el producto está listo para hacer la prueba completa en TesteCF en cuanto haya credenciales**:

- construye, valida y firma documentos que cumplen el XSD oficial;
- habla con los servicios reales de la DGII en el formato que esperan;
- interpreta bien cada respuesta que se pudo provocar sin credenciales;
- no insiste cuando la DGII rechaza la configuración;
- no confunde un problema de token o de red con el rechazo de un documento.

No se encontró ningún error que impida transmitir. Las observaciones T-01 a T-03 son de comportamiento ante errores y de trazabilidad, y conviene resolverlas antes de la certificación.

Lo que esta prueba **no** puede afirmar es que la DGII aceptará los comprobantes. Eso solo lo demuestra una transmisión con un certificado acreditado y la certificación formal, que sigue pendiente (H-03 del informe de auditoría).
