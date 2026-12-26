# Análisis comparativo: Virtex frente a `victors1681/dgii-ecf`

**Fecha:** 12-dic-2026
**Objeto de referencia:** <https://github.com/victors1681/dgii-ecf>, commit `a095e8b910dfbca8d7ea6ed2cf2eca073e067c7a` (19-nov-2026, versión npm 1.11.0, licencia MIT).
**Objeto evaluado:** Virtex, rama `claude/modest-archimedes-bip8x1`, HEAD `c4249653`. La remediación de N-03 en curso está sin confirmar en el árbol de trabajo y **no** forma parte de lo evaluado aquí.
**Método:** lectura completa del código fuente de la referencia (37 archivos `.ts` de producción, unas 4 900 líneas) y de su CI, README y CHANGELOG. Lectura dirigida del módulo `einvoicing` de Virtex. Cada afirmación remite al archivo correspondiente.
**Limitación declarada:** la suite de la referencia **no se ejecutó**. En esta sesión no se autorizó instalar sus dependencias de terceros. Además, la mayoría de sus pruebas necesitan un certificado real y conexión al ambiente TesteCF de la DGII. Todo lo que se dice de la referencia procede de análisis estático.

---

## 1. Resumen ejecutivo

**No son productos de la misma categoría.**
- `dgii-ecf` es un **SDK de transporte y firma** para Node.js. Firma XML, se autentica con semilla, envía documentos a los servicios de la DGII y a los receptores, y trae utilidades (QR, código de seguridad, conversión E32→RFCE). **No** construye el e-CF ni calcula impuestos o totales. Tampoco valida contra XSD, numera, persiste, reintenta, contabiliza ni declara. Todo eso queda a cargo de quien lo integra.
- Virtex es un **ERP/SaaS multiinquilino**. Incluye en su núcleo todo lo que hace el SDK y además la generación del e-CF desde la factura, validación de negocio y XSD, numeración con bloqueo, outbox con reintentos, contingencia, receptor electrónico, contabilidad y formatos 606/607/608/609/623/IT-1/IR-17.

**Veredicto:**

| Ámbito | Resultado |
|---|---|
| Alcance funcional e-CF de extremo a extremo | **Virtex superior, con mucha diferencia** |
| Seguridad (receptor, autenticación, multiinquilino, confianza de certificados) | **Virtex superior**. La referencia tiene fallos de seguridad graves en su receptor (§4.2) |
| Robustez operativa (idempotencia, outbox, contingencia, concurrencia) | **Virtex superior** |
| Conocimiento empírico de producción DGII (comportamientos reales del servicio) | **La referencia es superior**: lleva tiempo en producción con clientes reales y su CHANGELOG documenta comportamientos de la DGII que Virtex aún no maneja (§5) |
| Prueba contra la DGII real | **La referencia es superior**: su CI ejecuta pruebas contra TesteCF con un certificado real. Virtex sigue sin probarse contra la DGII (ya consta en la auditoría independiente del 12-dic) |

**En conjunto, Virtex está por encima en diseño, alcance y seguridad.** No es superior en **experiencia validada en producción**. La referencia aporta **10 lecciones concretas** (§5, L-01…L-10) que Virtex debe incorporar. Dos son de prioridad alta:
- **L-01**: tolerar e-CF recibidos que se reindentaron después de firmarse.
- **L-09**: no tratar como caída de la DGII un rechazo de autenticación permanente, como un certificado no delegado.

---

## 2. Qué hace la referencia y cómo lo hace

### 2.1 Arquitectura

- Biblioteca npm (`main: dist/index.js`), compilada con Babel y `tsc` (TypeScript 4.9), con Node ≥ 20.
- Dependencias principales: `axios`, `xml-crypto` 6, `@xmldom/xmldom`, `node-forge`, `xml-js`, `jsonwebtoken`, `busboy`, `form-data`.
- No tiene estado ni persistencia. Cada llamada es independiente.
- Exporta `ECF`, `P12Reader`, `Signature`, `Transformer`, `SenderReceiver`, `CustomAuthentication` y utilidades (`src/index.ts`).

### 2.2 Módulos

| Módulo | Archivo | Qué hace | Cómo lo hace |
|---|---|---|---|
| Lectura de certificado | `src/P12Reader.ts` | Extrae la clave y el certificado PEM de un `.p12` (archivo o base64) y su metadata (sujeto, emisor, vigencia) | `node-forge` pkcs12. Toma la **primera** bolsa de certificado y no verifica la cadena |
| Firma | `src/Signature/Signature.ts` | Firma XMLDSig envuelta: RSA-SHA256, C14N inclusiva, `URI=""`. Detecta sola el elemento raíz | `xml-crypto`. Registra un **algoritmo de digest propio** (`Digest.ts`) que reordena los atributos `xmlns` de la raíz antes del SHA-256 («truco» documentado en el código: 3 días hasta coincidir con la DGII). Antes de firmar quita los nodos de espacio y los comentarios |
| Límite de longitudes | `src/utils/limitEcfFieldLengths.ts` | Antes de firmar un `ECF`, recorta 18 campos de texto libre a su máximo XSD | Cuenta **puntos de código Unicode**. Nunca recorta identificadores ni campos con formato (correo, URL, RNC, montos) |
| API DGII | `src/networking/RestApi.ts`, `restClient.ts` | Semilla, validar semilla, recepción e-CF, recepción RFCE (host `fc.`), consulta de resultado, consulta de estado, TrackIds, directorio, aprobación comercial, anulación de rangos, estado de servicios (`statusecf.`, con API key) | `axios` con `https.Agent` TLS 1.2–1.3 y lista de cifrados ECDHE/DHE-GCM. Multipart con `Content-Length` explícito («Multipart cannot be empty» si falta) |
| Orquestación | `src/ecf/ECF.ts` | Métodos de alto nivel. `checkDocumentStatus` decide si es seguro reenviar | Prioridad Aceptado > Aceptado condicional > En proceso > Rechazado entre varios trackIds. HTTP 400 «TrackId no encontrado» → `NOT_FOUND`. Para RFCE consulta `ConsultaEstado` con el código de seguridad |
| Errores | `src/networking/DgiiApiError.ts` | Convierte toda respuesta de error en un mensaje legible | Normaliza cadena simple, JSON servido como texto, `{mensaje}`, `{mensajes:[{valor,codigo}]}`, ProblemDetails de ASP.NET y HTML. `cause` no enumerable para evitar ciclos |
| Emisor→receptor | `RestApi.ts` (`buyerHost`) | Autenticarse ante el receptor y enviarle el e-CF o la aprobación comercial | Mismos métodos con `baseURL` del comprador y rutas `fe/autenticacion/api/semilla`, `fe/autenticacion/api/validacioncertificado`, `fe/recepcion/api/ecf`, `fe/aprobacioncomercial/api/ecf` |
| Directorio | `getCustomerDirectoryApi` | URL de recepción de un comprador electrónico | `consultadirectorio/api/consultas/obtenerdirectorioporrnc?rnc=`. Normaliza la respuesta, que llega como **arreglo u objeto** según el registro (PR #24) |
| Receptor | `src/senderReceiver/SenderReceiver.ts` | Lee el multipart recibido y arma el ARECF **sin firmar** | `busboy`. Rechaza tipos 32/41/43/45/46/47 y un RNC comprador distinto del propio |
| Autenticación de receptor | `src/customAuthentication/CustomAuthentication.ts` | Genera la semilla, «valida» la semilla firmada y emite un JWT | Ver §4.2: **no verifica la firma criptográficamente** |
| Validación de firma recibida | `src/utils/validateXMLCertificate.ts` | Verifica XMLDSig y devuelve el certificado | `xml-crypto`. **Reintenta tras quitar la indentación** si falla la verificación estricta (v1.9.2: un cuarto de los e-CF que recibía un receptor llegaban reindentados) |
| RFCE | `src/utils/convertECF32ToRFCE.ts` | Deriva el RFCE de un E32 firmado | `xml-js`. Normaliza un `ImpuestoAdicional` único a arreglo y elimina etiquetas vacías |
| QR | `src/utils/generateQRCode.ts` | URL del timbre (e-CF y FC < 250 000) | Omite `RncComprador` en E43/E47 |
| Umbral RFCE | `src/utils/isSummaryInvoice.ts` | E32 < RD$250 000 se envía como resumen | `parseMontoTotal` impide que `''` cuente como 0 |
| Certificación | `src/certification/commercialApproval.ts` | Genera ACECF desde el CSV del set de pruebas | Fecha fija `13-11-2023 19:40:32` (útil solo para el set) |

### 2.3 Calidad del proceso

- **Pruebas**: 18 archivos con unas 158 pruebas (`it`/`test`). Varias son de **integración real contra TesteCF**: el certificado se descarga en CI desde un repositorio privado.
- **CI**: falla cerrado si falta el secreto del certificado fuera de un PR de un fork. Publica en npm con OIDC y procedencia (*provenance*).
- **CHANGELOG** semántico y detallado. Es la fuente principal de las lecciones del §5.
- **No incluye**: validación XSD, validación de reglas de negocio, construcción del XML (el integrador entrega el JSON; el orden de los elementos depende de él), cálculo de totales e impuestos, persistencia, reintentos, colas, contingencia ni observabilidad, más allá de `console.error`.

---

## 3. Qué hace Virtex en este mismo ámbito y cómo lo hace

(Detalle completo en `docs/auditorias/2026-12-12-auditoria-independiente-facturacion-RD/INFORME.md`; aquí solo lo comparable.)

| Capacidad | Dónde | Cómo |
|---|---|---|
| Construcción del e-CF | `einvoicing/regimes/do/ecf-xml-builder.service.ts` | Desde la factura persistida. Orden de elementos derivado del XSD (`layOut`), totales con redondeo DGII, propina como código 001, retenciones prorrateadas, otra moneda, salida compacta (`pretty: false`) |
| Validación | `ecf-validator.service.ts`, `dgii-schema-validator.service.ts` | Reglas de negocio y luego XSD oficial antes de firmar. 23/23 fixtures válidos en `xmllint` |
| Firma | `ecf-signer.service.ts` | XMLDSig envuelta RSA-SHA256/SHA-256/C14N inclusiva y `URI=""`, sin digest a medida. Al verificar exige **una sola referencia al documento completo** |
| Certificados | `services/certificate-vault.service.ts`, `certificate-trust.ts`, `certificate-inspector.ts` | Bóveda cifrada por inquilino, caché, inspección y verificación de cadena contra anclas de confianza. En producción falla cerrado si no hay almacén de CA (N-05) |
| Autenticación DGII | `dgii-auth.service.ts` | Token por inquilino, caché compartida en Redis y **bloqueo distribuido del handshake**, que se invalida ante un 401 |
| Transporte | `dgii-transport.service.ts`, `dgii-endpoints.ts` | Recepción e-CF y RFCE, resultado, TrackIds, consulta de estado, aprobación comercial y anulación. Endpoints por ambiente, configurables. Interruptor `EXTERNAL_EFFECTS` |
| Orquestación | `services/fiscal-submission.service.ts`, `fiscal-submission.reconciler.ts` | Outbox registrado dentro de la transacción de emisión, reclamo atómico `UPDATE…RETURNING` con *lease*, reintentos y reconciliador |
| Idempotencia ante respuesta perdida | `dgii.adapter.ts` (`adoptExistingTrackId`) | Desde el segundo intento consulta TrackIds y adopta lo que encuentre |
| Numeración | `services/fiscal-range.service.ts` | `pessimistic_write` sobre el rango autorizado |
| Contingencia | `services/fiscal-contingency.service.ts` | Contingencia con plazos de mercado y seguimiento de documentos sin reemplazo electrónico |
| Receptor electrónico | `dgii-receptor.controller.ts`, `dgii-receptor.service.ts`, `dgii-receptor-auth.service.ts` | Semilla con HMAC, TTL de 5 min, **uso único** atómico en caché, firma y **cadena de confianza** verificadas, JWT propio, límite de tasa, ARECF validado contra XSD y **firmado**, detección de duplicados, ACECF recibido |
| Verificación de lo recibido | `received-document-verification.service.ts` | «Consulta de estado e-CF» antes de acreditar ITBIS |
| Fiscal y contable | `compliance/`, `markets/do/returns/` | 606, 607, 608, 609, 623, IT-1, IR-17, IR-2, IR-3, asientos |
| Pruebas | `einvoicing/**/*.spec.ts` | Unas 361 pruebas solo en `einvoicing`. Los módulos fiscales suman 91 suites y 1623 pruebas en verde (evidencia de la auditoría del 12-dic). **Ninguna contra la DGII real** |

---

## 4. Comparación por dimensión

### 4.1 Matriz (1 = ausente, 10 = excelente y probado en producción)

| # | Dimensión | Referencia | Virtex | Comentario |
|---|---|---:|---:|---|
| 1 | Generación del e-CF desde datos de negocio | 1 | 8 | La referencia no la tiene: el integrador arma el JSON y responde por el orden XSD |
| 2 | Cálculo de impuestos y totales DGII | 1 | 7 | Virtex: ITBIS, propina, retenciones y otra moneda. ISC con Tabla I pendiente (N-03) |
| 3 | Validación XSD y de negocio previa al envío | 1 | 9 | La referencia solo recorta longitudes |
| 4 | Firma XMLDSig | 8 | 8 | Ambas correctas en el perfil. La referencia está probada contra la DGII; Virtex aún no |
| 5 | Autenticación ante la DGII | 7 | 9 | La referencia guarda **un token global de proceso** (§4.2-c). Virtex: token por inquilino con caché y bloqueo distribuido |
| 6 | Cobertura de servicios DGII | 9 | 8 | La referencia añade **estado de servicios y ventanas de mantenimiento** (`statusecf.dgii.gov.do`). Virtex no los tiene |
| 7 | Emisor→receptor (directorio y envío) | 7 | 2 | La referencia ofrece las piezas (directorio, `buyerHost`), aunque sin orquestación. Virtex no la tiene (N-01) |
| 8 | Receptor electrónico (recepción y ARECF) | 3 | 9 | La referencia: ARECF sin firmar, sin verificación de firma ni duplicados, y autenticación insegura |
| 9 | Seguridad de la autenticación de receptor | 1 | 9 | §4.2-a |
| 10 | Verificación de firma de lo recibido | 6 | 7 | La referencia no verifica la cadena ni la vigencia, pero **tolera la reindentación**. Virtex verifica la cadena pero no tolera la reindentación (L-01) |
| 11 | Idempotencia y recuperación de respuestas perdidas | 8 | 7 | Ambas consultan TrackIds. La referencia **prioriza Aceptado sobre Rechazado** entre varios envíos; Virtex toma el primero (L-04) |
| 12 | Diagnóstico de errores de la DGII | 9 | 5 | La referencia extrae el mensaje de cualquier forma de cuerpo. Virtex pierde cadenas simples y ProblemDetails (L-08, L-09) |
| 13 | Persistencia, outbox, reintentos y contingencia | 1 | 9 | La referencia no tiene estado |
| 14 | Multiinquilino y concurrencia | 2 | 9 | La referencia comparte token y cabeceras entre instancias |
| 15 | Numeración y rangos | 1 | 8 | La referencia solo envía el ANECF que se le entregue |
| 16 | Integración fiscal y contable (606–623, IT-1, IR-17) | 1 | 8 | Fuera del alcance de la referencia |
| 17 | Pruebas automatizadas | 6 | 8 | Virtex: muchas más y deterministas. La referencia tiene pruebas reales contra TesteCF |
| 18 | Validación contra la DGII real | 7 | 1 | Aquí la referencia está claramente por delante |
| 19 | Documentación técnica | 7 | 9 | Virtex documenta reglas DGII con cita de fuente en el código |
| **Promedio simple** | | **4.6** | **7.6** | El promedio penaliza a la referencia por cosas que no intenta hacer. Su nota en el ámbito de un SDK (filas 4–6, 10–12, 17–18) es ≈ 7.6 |

### 4.2 Defectos relevantes de la referencia (lo que Virtex no debe copiar)

a. **Autenticación de receptor sin verificación criptográfica** (`CustomAuthentication.verifySignedSeed`):
   - Quita la firma, **vuelve a firmar con la clave del propio receptor** y compara solo el `DigestValue`. Nunca valida el `SignatureValue` ni el certificado del emisor. El digest es un SHA-256 del contenido, que cualquiera puede calcular, así que la semilla firmada se falsifica sin tener ningún certificado.
   - Tampoco comprueba que el `valor` sea una semilla emitida por el receptor, ni su vigencia, ni que se use una sola vez (reutilización).
   - El JWT se firma con la clave privada del certificado fiscal del receptor; mezclar usos de claves es mala práctica.
   - Virtex resuelve todo esto en `dgii-receptor-auth.service.ts`: HMAC, TTL, `claimOnce`, verificación de firma y de cadena.

b. **`validateXMLCertificate` no comprueba vigencia ni cadena**. El README dice que comprueba la expiración y el código no lo hace.

c. **Token global**. `setAuthToken` escribe en `restClient.defaults.headers.common`, un singleton del módulo. Dos instancias `ECF` de RNC distintos en el mismo proceso se pisan el token: en un SaaS eso es fuga entre inquilinos.

d. **ARECF sin firmar y sin control de duplicado ni de firma** en `SenderReceiver.getECFDataFromXML`. Los motivos 2 y 3 quedan a cargo del integrador.

e. **Digest a medida** (`Digest.ts`). Funciona porque la DGII acepta el resultado, pero se aparta de la C14N estándar. Virtex usa C14N estándar; queda **confirmarlo en TesteCF** (ver L-10).

f. **Sin validación previa**: el integrador descubre los errores cuando la DGII rechaza, y un rechazo puede consumir el e-NCF.

---

## 5. Lecciones de la referencia para Virtex (backlog verificable)

Cada lección cita su evidencia en la referencia y el punto exacto de Virtex donde falta.

| ID | Prioridad | Lección | Evidencia en la referencia | Estado en Virtex | Acción propuesta |
|---|---|---|---|---|---|
| **L-01** | **ALTA** | Muchos emisores firman el XML compacto y **luego lo reindentan** (a veces con CRLF). La verificación XMLDSig estricta falla aunque el documento sea auténtico | CHANGELOG 1.9.2; `validateXMLCertificate.ts` (`removeIndentation`, `whitespaceNormalized`) | `ecf-signer.service.ts::verify` verifica solo en estricto. `dgii-receptor.service.ts:127` responde ARECF motivo 2 («Error de Firma Digital») a e-CF auténticos | Si la verificación estricta falla, reintentar sobre la forma sin espacios entre elementos (nunca dentro de valores), anotar `whitespaceNormalized` en el documento recibido y probar con fixtures CRLF e indentados |
| **L-02** | **ALTA** (insumo de N-01) | El directorio se consulta **por RNC** en `consultadirectorio/api/consultas/obtenerdirectorioporrnc`. La DGII retiró el `listado` masivo (anunciado el 08-09-2026, en producción el 22-09-2026). La respuesta llega como arreglo **u** objeto | CHANGELOG 1.9.0; `RestApi.ts` (`DIRECTORY`, normalización) | Sin directorio (N-01) | Implementar N-01 sobre ese endpoint, normalizar arreglo/objeto, cachear con TTL y probar ambas formas |
| **L-03** | **ALTA** (insumo de N-01) | Rutas emisor→receptor: `fe/autenticacion/api/semilla`, `fe/autenticacion/api/validacioncertificado`, `fe/recepcion/api/ecf`, `fe/aprobacioncomercial/api/ecf` | `RestApi.ts` (`ENDPOINTS_SENDER_RECEIVER`) | Virtex ya **sirve** esas rutas como receptor, pero no las **consume** como emisor | En N-01, reutilizar el perfil de rutas y hacer el handshake con el host del comprador |
| **L-04** | MEDIA | Cuando un e-NCF se envió más de una vez, la entrada decisiva es Aceptado > Aceptado condicional > En proceso > Rechazado, no la primera | `ECF.ts` (`TRACK_STATUS_PRIORITY`, `pickTrackStatus`) | `dgii.adapter.ts::adoptExistingTrackId` usa `entries[0]` | Elegir por prioridad y probar con listas mixtas en cualquier orden |
| **L-05** | MEDIA | `ConsultaTrackIds` responde a un e-NCF desconocido con **HTTP 400** `{codigo:0, estado:'TrackId no encontrado.'}`, no con una lista vacía | `ECF.ts::isTrackIdNotFound`; README | Virtex convierte el 400 en `ServiceUnavailable` y luego lo traga en `catch` → `null`. El efecto final es el mismo, pero se registra como fallo de transporte | Reconocer el 400 «no encontrado» como respuesta válida vacía, sin ruido en logs ni métricas de caída |
| **L-06** | MEDIA | Un RFCE nunca tiene trackId. Para saber si ya se recibió se consulta **con el código de seguridad exacto**; sin él, «no encontrado» no prueba nada | `ECF.ts::checkDocumentStatus`; README | **Ya cubierto** (corrección de este informe): `dgii.adapter.ts::transmitConsumoSummary` consulta `consultarfce` con el código de seguridad guardado desde el segundo intento, antes de reenviar | Ninguna |
| **L-07** | BAJA | Recortar por **puntos de código**, no por unidades UTF-16; nunca recortar identificadores ni campos con formato | `limitEcfFieldLengths.ts` | `ecf-xml-builder.service.ts::clip` usa `.length`/`.slice`, que pueden partir un emoji en un surrogate suelto. Recorta `NumeroFacturaInterna` (20) y `WebSite` (50), que son identificador y URL | Recortar con `Array.from`. Para `NumeroFacturaInterna` y `WebSite`, rechazar en validación en lugar de recortar |
| **L-08** | MEDIA | La DGII devuelve errores en muchas formas: cadena simple, JSON servido como `text/plain`, `{mensaje}`, `{mensajes:[…]}`, ProblemDetails/ModelState y HTML | `DgiiApiError.ts::extractDgiiErrorMessage` (22 pruebas) | `dgii-transport.service.ts::extractMessages` solo lee `mensajes`/`mensaje`; una cadena o un ProblemDetails dan `[]` | Extractor común con todas las formas, longitud acotada y pruebas por forma |
| **L-09** | **ALTA** | La validación de semilla puede fallar con HTTP 400 y una **cadena simple**: «El RNC … del certificado no está delegado para realizar transacciones». Es un error **permanente de configuración**, no una caída | CHANGELOG 1.8.5 | `dgii-auth.service.ts::transportError` lo convierte en `ServiceUnavailableError('authority_unreachable')`. El documento entra en contingencia y se reintenta indefinidamente sin decirle al administrador la causa real | Distinguir 4xx de autenticación (certificado no delegado, vencido o RNC distinto) como estado `CONFIGURATION_REQUIRED`, con el mensaje DGII visible en la pantalla de preparación de firma y alerta. Sin reintento ciego |
| **L-10** | MEDIA | La DGII calcula el digest de la semilla con el orden de los `xmlns` normalizado. La referencia necesitó un digest a medida para coincidir | `Signature/custom/Digest.ts` | Virtex usa C14N inclusiva estándar, que ordena las declaraciones de espacio de nombres por especificación. Es correcto en teoría, pero **no se ha probado contra TesteCF** | Prueba de integración opcional (con certificado en CI) contra TesteCF para la semilla y un E31. Mientras no exista, dejar un fixture de regresión con la semilla real de la DGII (`xmlns:xsi` antes de `xmlns:xsd`) |
| L-11 | BAJA | Servicio de estado de la DGII: `statusecf.dgii.gov.do/api/estatusservicios/{obtenerestatus,obtenerventanasmantenimiento,verificarestado}` (requiere API key) | `RestApi.ts::dgiiCloudServicesStatusApi` | No existe | Opcional: consultar ventanas de mantenimiento para no gastar reintentos y anticipar la contingencia |
| L-12 | BAJA | TLS 1.2–1.3 con cifrados ECDHE/DHE-GCM explícitos y `keepAlive` | `restClient.ts` | `dgii-transport` usa el agente por defecto de Node, que es seguro, sin `keepAlive` explícito | Agente HTTPS dedicado con `keepAlive` y `minVersion: 'TLSv1.2'` para reducir latencia y fijar el piso de protocolo |

**Observación adicional, no derivada de la referencia.** `dgii-transport.service.ts::post` registra como `Rechazado` cualquier 4xx distinto de 401, 408 y 429 en la recepción. Un 400 por un multipart mal formado, o por un cambio de la DGII, quedaría como rechazo fiscal definitivo. Se debe distinguir un rechazo con `mensajes` de la DGII de un error de petición sin veredicto. Esto se suma a N-02.

---

## 6. Conclusión

1. **Nivel:** Virtex está **por encima** de la referencia en todo lo que un ERP de facturación necesita. También está por encima en seguridad: la autenticación de receptor de la referencia es falsificable y su token es global de proceso.
2. **Por debajo:** Virtex está por debajo en **validación real contra la DGII** y en el **conocimiento operativo** que dan meses de producción. Esa brecha está acotada y se cierra con las lecciones L-01…L-12, de las cuales cuatro son de prioridad alta (L-01, L-02, L-03 y L-09).
3. **Uso recomendado de la referencia:** solo como **fuente de conocimiento** sobre el comportamiento real de los servicios DGII. **No** se recomienda adoptarla como dependencia, porque Virtex ya tiene un transporte propio superior y la referencia arrastra los defectos del §4.2. Si se copia algún fragmento, hay que conservar el aviso de licencia MIT.

---

## 7. Cómo repetir esta verificación

```bash
# Referencia (lectura)
GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/victors1681/dgii-ecf /home/user/victors1681/dgii-ecf
git -C /home/user/victors1681/dgii-ecf rev-parse HEAD   # a095e8b9… en este análisis
wc -l $(find /home/user/victors1681/dgii-ecf/src -name '*.ts' -not -path '*__test*')

# Puntos de Virtex citados
grep -n "verify(" apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service.ts            # L-01
grep -n "entries\[0\]" apps/backend/api/src/app/einvoicing/regimes/do/dgii.adapter.ts              # L-04
grep -n "private clip" -A3 apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service.ts  # L-07
grep -n "extractMessages" -A15 apps/backend/api/src/app/einvoicing/regimes/do/dgii-transport.service.ts  # L-08
grep -n "transportError" -A25 apps/backend/api/src/app/einvoicing/regimes/do/dgii-auth.service.ts      # L-09
```

Al cerrar cada lección, anotar aquí la fecha, el commit y la prueba que la cubre.

| ID | Estado | Prueba que lo cubre |
|---|---|---|
| L-01 | **Cerrado** (12-dic-2026) | `ecf-signer.service.spec.ts`: «accepts an authentic document its issuer indented after signing it (CRLF included)» y «still refuses a reindented document whose values were changed» |
| L-02 | **Cerrado** con N-01 (`b4224ad1`) | `dgii-directory.service.ts` (consulta por RNC, arreglo u objeto, claves sin distinguir mayúsculas, caché 6 h / 1 h); `dgii-counterparty-delivery.integration.spec.ts` |
| L-03 | **Cerrado** con N-01 (`b4224ad1`) | `dgii-counterparty-client.spec.ts` (18 pruebas: semilla, `validacioncertificado`, `fe/recepcion/api/ecf` multiparte, ARECF firmado por el comprador, SSRF) |
| L-04 | **Cerrado** | `dgii-transport.service.spec.ts` (`decisiveTrackId`), `dgii.adapter.spec.ts`: «adopts the accepted submission of an e-NCF sent twice…» |
| L-05 | **Cerrado** | `dgii-transport.service.spec.ts`: «reads «TrackId no encontrado.» (HTTP 400) as nothing received» |
| L-06 | Ya existía | `dgii.adapter.spec.ts`, bloque «factura de consumo (E32)» |
| L-07 | **Cerrado** | `ecf-xml-builder.service.ts::clip` por puntos de código; `WebSite` de más de 50 se omite en lugar de cortarse |
| L-08 | **Cerrado** | `dgii-error-message.spec.ts` (11 formas de cuerpo) |
| L-09 | **Cerrado** | `dgii-auth.service.spec.ts`: «reports a certificate the DGII says is not delegated as a configuration to fix»; `dgii.adapter.spec.ts`: «reports credentials the DGII refused as configuration» → `NOT_CONFIGURED` |
| L-10 | **Parcial**: se compacta antes de firmar y hay prueba con la semilla en el formato que sirve la DGII. Falta la prueba contra TesteCF real, que requiere certificado | `ecf-signer.service.spec.ts`: «signs the seed compacted…» |
| L-11 | **Cerrado** (`357b3fb2`), activo cuando se configura `EINVOICE_DO_STATUS_API_KEY` | `dgii-service-status.service.spec.ts`: el reconciliador no gasta reintentos mientras el portal anuncia «No Disponible»; ante cualquier error del portal se intenta como siempre |
| L-12 | **Cerrado** | `dgii-http.ts` (`keepAlive`, `minVersion: 'TLSv1.2'`, `maxSockets`); `dgii-transport.service.spec.ts` comprueba que toda petición use ese agente |
| Caracteres (§8) | **Cerrado** | `xml-dgii-references.ts`: `"` `'` © € ® en el texto se escriben como `&quot;` `&apos;` `&#169;` `&#8364;` `&#174;` (tabla «Restricciones de Contenido», 03-04-2025). Se usan las referencias decimales y no `&copy;`/`&euro;`/`&reg;`, que XML no declara. `ecf-signer.service.spec.ts`: la firma sigue verificando |

L-10 es lo único que queda abierto, y no se cierra en código: necesita un certificado real y una corrida en TesteCF (trámite del contribuyente). El procedimiento está en el INFORME de la auditoría, §23.4.

Commits: los que siguen a `53e5a1b9` en `claude/modest-archimedes-bip8x1`.

---

## 8. Revisión de firma, peticiones a la DGII y endpoints (12-dic-2026)

Revisión línea por línea de la firma, de cada petición a la DGII y de los endpoints que Virtex expone como receptor, contra *Descripción Técnica Servicios DGII*, *Descripción Técnica Emisores Electrónicos* y *Firmado de e-CF* (en `docs/fiscal/do-republica-dominicana/`).

### 8.1 Defectos encontrados y corregidos

| ID | Gravedad | Defecto | Fuente de la regla | Corrección |
|---|---|---|---|---|
| R-01 | **ALTA** | La **semilla de autenticación se firmaba tal como la entrega la DGII, con su indentación**. La DGII verifica con `preserveWhiteSpace=false`: descarta esos espacios antes de canonicalizar, así que el digest no coincide. El primer handshake real con la DGII habría fallado («firma no válida») y ningún e-CF se habría enviado | *Emisores Electrónicos*, «Firmado de XML»: «Debe realizarse la firma sin la preservación de los espacios»; *Firmado de e-CF*: ejemplos .NET, Java y PHP con `preserveWhiteSpace=false` | `xml-whitespace.ts::compactXml`: antes de firmar quita los comentarios y los espacios entre elementos, sin tocar el texto de ningún valor, y rechaza el XML mal formado. Se aplica a todo lo que firma `EcfSignerService` (semilla, ECF, RFCE, ARECF, ACECF, ANECF) |
| R-02 | MEDIA | La referencia de la firma declaraba dos transformaciones (*enveloped* + C14N); el modelo de la DGII declara solo *enveloped*. El digest era el mismo, pero la estructura se apartaba del ejemplo oficial | *Firmado de e-CF*, «Ejemplo de la estructura de una firma» | Solo `enveloped-signature`; el digest sigue siendo sobre C14N inclusiva |
| R-03 | MEDIA | Al recibir, un e-CF auténtico reindentado después de firmarse se respondía con ARECF motivo 2 | L-01 | Segunda verificación sobre la forma compacta |
| R-04 | MEDIA | El ACECF se enviaba como `AC_{eNCF}.xml`; el estándar es `RNCComprador + e-NCF` | *Emisores Electrónicos*, «Nombre de los Archivos XML» | `sendCommercialApproval` recibe el RNC comprador y nombra el archivo según el estándar; `type=text/xml` como en los ejemplos `curl` |
| R-05 | **ALTA** | Cualquier 4xx de la recepción se registraba como **Rechazado**, aunque no trajera palabra alguna de la DGII (página HTML de un *gateway*, cuerpo vacío) o fuera un rechazo de credenciales. Un e-CF válido se daba por anulado | — | `post()`: solo es rechazo un 4xx con mensajes de la DGII. Un rechazo de credenciales lanza `DgiiCredentialsRefusedError` (→ `NOT_CONFIGURED`). Lo demás es transitorio y se reintenta |
| R-06 | **ALTA** | «El RNC del certificado no está delegado…» en `validarsemilla` se trataba como caída de la DGII: contingencia y reintento indefinido sin decirle la causa al usuario | L-09; *Servicios DGII*, «Validaciones» de cada servicio | Igual que R-05, con mensaje localizado `einvoicing.do.authority_refused_credentials` |
| R-07 | BAJA | Los errores de la DGII que llegan como cadena simple o ProblemDetails se perdían (`[]`) y el log solo decía `HTTP 400` | L-08 | `dgii-error-message.ts::dgiiMessages`. El log incluye el texto de la DGII |
| R-08 | BAJA | Una contraparte que copia literalmente la ruta `/fe/recepción/api/ecf` del estándar recibía 404 | *Emisores Electrónicos*, «Especificaciones recepción» | `caseInsensitiveRoutePaths` pliega la tilde (codificada o no) sin cambiar la forma de la ruta |

### 8.2 Verificado como correcto (sin cambios)

| Punto | Regla | Virtex |
|---|---|---|
| Rutas y hosts de todos los servicios DGII (semilla, validar semilla, recepción, recepción FC, consulta RFCE, resultado, TrackIds, consulta estado, aprobación comercial, anulación, timbre y timbre FC) | *Servicios DGII* | `dgii-endpoints.ts` coincide, por ambiente (`testecf`/`certecf`/`ecf`) |
| Parámetros: `consultarfce` (`RNC_Emisor`, `ENCF`, `Cod_Seguridad_eCF`), `consultaestado` (`rncemisor`, `ncfelectronico`, `rnccomprador`, `codigoseguridad`), `consultatrackids` (`rncemisor`, `encf`), `consultaresultado` (`trackid`) | *Servicios DGII* (ejemplos de URL) | Coinciden; la DGII no distingue mayúsculas en los parámetros |
| Multipart: campo `xml`, nombre `RNCEmisor+e-NCF.xml` para e-CF y RFCE, `Content-Length` | *Servicios DGII*; el SDK de referencia advierte «Multipart cannot be empty» | axios 1.20 calcula el `Content-Length` de `form-data` (`lib/adapters/http.js`, `getLength`) |
| Cabecera `Authorization: Bearer {token}` | *Servicios DGII* | Sí |
| Firma: RSA-SHA256, SHA-256, C14N inclusiva, `URI=""`, `X509Data/X509Certificate` | *Firmado de e-CF* | Sí (probado en `ecf-signer.service.spec.ts`) |
| Código de seguridad = primeros 6 caracteres de `SignatureValue` | *Informe Técnico* §18.2.3 | Sí |
| QR: parámetros y casos E32 < 250 000 en el host FC | *Informe Técnico* §18.2.3 | Sí |
| Receptor: las 4 rutas `/fe/...`, sin distinguir mayúsculas, token en JSON o XML según `Accept` con fechas en formato universal, ARECF firmado y validado contra XSD, aprobación comercial 200/400 | *Emisores Electrónicos*, «Creación de Servicios» | Sí |
| Sin etiquetas vacías | *Emisores Electrónicos* | El constructor omite los campos vacíos; 23/23 fixtures válidos contra el XSD |

### 8.3 Pendiente

- **N-01** (con L-02 y L-03): enviar el e-CF al receptor electrónico del comprador, usando el directorio por RNC.
- **Prueba real contra TesteCF** (L-10). Es lo único que confirma R-01/R-02 del lado de la DGII. Requiere un certificado y una delegación de prueba, que son trámites administrativos del contribuyente.
- **Caracteres de escape** (*Emisores Electrónicos*, «Restricciones de contenido»): la DGII pide `&quot;`, `&apos;`, `&copy;`, `&euro;` y `&reg;` en los campos ALFANUM. El XML que se genera hoy es válido y el digest no cambia con esa forma (la C14N los normaliza), pero no sigue esa preferencia de escritura. Riesgo bajo; queda registrado.
