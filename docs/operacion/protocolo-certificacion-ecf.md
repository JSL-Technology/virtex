# Protocolo de certificación e-CF (auditoría 2026-12-13, H-03)

Este protocolo lo ejecuta **el titular del certificado** con `tools/dgii/protocolo-certificacion.ts`,
en su propio entorno. Ni el certificado ni la contraseña pasan por un chat, por CI ni por el
repositorio.

**Que el protocolo pase no es la certificación**: la otorga la DGII en su portal, siguiendo
`docs/fiscal/do-republica-dominicana/03-certificacion-emisores/`.

## 1. Niveles de verificación

Cada componente del §3 se etiqueta con estos niveles. No se afirma un nivel sin la evidencia que
lo respalda.

| Nivel | Significado |
|---|---|
| **Local** | Tests automáticos en el repositorio, sin DGII. |
| **TesteCF** | Respuesta real de TesteCF registrada como evidencia. |
| **CerteCF** | Respuesta real de CerteCF con el certificado y el RNC del postulante. |
| **Producción** | Emisión real con validez fiscal. |

## 2. Cómo ejecutarlo

Requisitos: el repositorio, PostgreSQL y Redis del entorno del titular (staging), y migraciones al
día. El certificado debe ser el `.p12` emitido por un prestador acreditado por INDOTEL al
postulante.

```bash
export DGII_ENVIRONMENT=TesteCF                  # luego CerteCF; nunca Produccion (el script se niega)
export DGII_CERT_P12=/ruta/segura/certificado.p12
export DGII_CERT_PASSWORD_FILE=/ruta/segura/pass  # opcional: si falta, se pide por terminal sin eco
export DGII_RNC=131xxxxxx                         # el RNC del certificado
export DGII_RANGES="E31:1-50,E32:1-50,E34:1-20"   # los rangos que la DGII autorizó
export DGII_VOID_RANGE="E31:45-50"                # opcional: un tramo que NO se usará
export OUT_DIR=/ruta/vacía/evidencia
export EXTERNAL_EFFECTS=fiscal_authority
TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json \
  npx ts-node -r tsconfig-paths/register tools/dgii/protocolo-certificacion.ts
```

El resultado de cada paso es uno de:

| Resultado | Significado |
|---|---|
| `PASS` | Respuesta real de la DGII, registrada en la evidencia. |
| `FAIL` | El paso falló. |
| `BLOCKED` | Falló un paso anterior del que depende. |
| `N/A` | El ambiente no ofrece el servicio. |
| `MANUAL` | Lo hace una persona; el script dice cómo. |

El código de salida es distinto de 0 si algún paso termina en `FAIL`.

## 3. Los 16 pasos

| # | Paso | Cómo se ejecuta |
|---|---|---|
| 1 | Verificación previa: ambiente, efectos externos, carpeta de salida vacía | Automático |
| 2 | Inquilino del postulante y rangos e-NCF | Automático |
| 3 | Custodia del certificado: cadena de confianza, vigencia, RNC del titular, cifrado en reposo | Automático. Avisa si `SIGNING_ALLOW_TEST_CERTIFICATES=true`, porque entonces la cadena no se verifica. |
| 4 | Autenticación: semilla → firma → `validarsemilla` → token. El token no se guarda. | Automático |
| 5 | E31: firma, XSD, envío, Track ID y resultado | Automático |
| 6 | E32 por debajo de RD$250.000: resumen RFCE y `consultarfce` | Automático |
| 7 | E32 de RD$250.000 o más: e-CF completo a recepción | Automático |
| 8 | E34: nota de crédito que referencia el E31 | Automático |
| 9 | E33, E41, E43, E44, E45, E46 y E47 | MANUAL, con los datos del set de pruebas de la DGII |
| 10 | `consultaresultado` por Track ID | Automático |
| 11 | Idempotencia: `consultatrackids` por e-NCF | Automático en TesteCF. **N/A en CerteCF**, que no lo publica. |
| 12 | El código QR (consulta timbre) resuelve en la DGII | Automático |
| 13 | Aprobación comercial (ACECF) | MANUAL: necesita un e-CF recibido |
| 14 | Anulación de un tramo no usado (ANECF) | Automático si se define `DGII_VOID_RANGE` |
| 15 | Contingencia | MANUAL; los tests automáticos la cubren |
| 16 | Evidencia saneada: `protocolo.json`, `http-dgii.json`, XML y `SHA256SUMS.txt` | Automático |

**Saneado.** La evidencia redacta:

- los tokens Bearer;
- los campos `token`, `password`, `pfx` y `privateKey*`;
- cualquier PEM de clave privada.

Del `.p12` solo se guarda su SHA-256. Comprobado en la ejecución del 2026-12-14 (§5): la contraseña
no aparece en ningún archivo y no hay ni clave ni token.

## 4. Preparación por componente (estado verificado)

| Componente | Implementación | Local | TesteCF | CerteCF | Brecha |
|---|---|---|---|---|---|
| Custodia del certificado | `certificate-vault.service.ts`: PKCS#12 cifrado en reposo y rotación de clave | ✔ 16 + 3 tests, `signing-key-rotation.integration.spec.ts` | — | Pendiente | — |
| Cadena de confianza | `certificate-trust`, almacén de CA con alerta de vencimiento | ✔ `certificate-trust.spec.ts`, `signing-trust-store.check.spec.ts` | — | Pendiente | Probarla con un certificado acreditado real |
| Firma XMLDSig | `ecf-signer.service.ts` | ✔ 10 tests | Firma de la semilla aceptada como estructura; la DGII rechazó el certificado no acreditado | Pendiente | Necesita un certificado acreditado |
| Autenticación y token | `dgii-auth.service.ts`: caché cifrada, lock entre instancias y funcionamiento sin Redis | ✔ 12 tests | ✔ Semilla obtenida. `validarsemilla` responde 400 «Tipo de certificado no admitido», que se reconoce como credenciales rechazadas (T-03). | Pendiente | Token real con un certificado acreditado |
| HTTP | Timeouts, agente TLS y clasificación de la entrega (`deliveryOf`) | ✔ `dgii-transport.service.spec.ts` y H-02 | ✔ | Pendiente | — |
| XML y XSD | `libs/shared/ecf` (constructor), `ecf-xml-builder.service.ts`, `ecf-xsd-conformance.spec.ts` | ✔ Los 10 tipos contra los XSD oficiales | — | Pendiente | — |
| Envío, Track ID y resultado | Adaptador y outbox (H-02) | ✔ | Bloqueado por la autenticación | Pendiente | — |
| Idempotencia y conciliación | `consultatrackids`, estado UNKNOWN y conciliación manual (H-02) | ✔ 15 escenarios contra PostgreSQL | El servicio respondió en TesteCF el 2026-12-13 | **No existe en CerteCF**: conciliación manual | Ninguna en código; es una limitación de la DGII |
| RFCE (E32 por debajo de RD$250.000) | `buildRfce`, `consultarfce` | ✔ | El host de consumo dio 500 intermitentes (T-04) | Pendiente | — |
| Aprobación comercial | `dgii-received-answers.service.ts`, receptor | ✔ `dgii-receptor*.spec.ts`, `dgii-event-xml.spec.ts` | — | Pendiente (MANUAL) | — |
| Anulación de rangos | `dgii-range-void.service.ts` | ✔ `dgii-range-void.integration.spec.ts` | — | Pendiente | — |
| QR / timbre | `verificationUrl` | ✔ `fiscal-submission.printed-stamp.spec.ts` | — | Pendiente | — |
| Contingencia | CONTINGENCY y UNKNOWN; reconciliador | ✔ `fiscal-contingency.integration.spec.ts` y H-02 | — | Pendiente | — |

**Conclusión.** Todo lo verificable sin un certificado acreditado está verificado en local, y la
parte de TesteCF que no requiere autenticación también. Para avanzar a TesteCF y CerteCF hace falta
el certificado del postulante. No existe hoy ninguna evidencia de envío aceptado por la DGII, y este
documento no afirma lo contrario.

## 5. Ejecución de validación del propio protocolo (2026-12-14)

Se ejecutó contra **TesteCF real** con un certificado **autofirmado de prueba**
(`SIGNING_ALLOW_TEST_CERTIFICATES=true`), solo para validar el ejecutor:

- 1–3 `PASS`. En el paso 3 la cadena no se verificó, y el paso lo advierte.
- 4 `FAIL`: la DGII respondió `HTTP 400 «Tipo de certificado no admitido»`. Es lo esperado con un
  certificado no acreditado.
- 5–15 `BLOCKED`.
- 16 `PASS`: evidencia generada y revisada; no contiene secretos.
