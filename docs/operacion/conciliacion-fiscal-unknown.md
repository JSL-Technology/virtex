# Conciliación de comprobantes con resultado desconocido (estado `UNKNOWN`)

Auditoría 2026-12-13, hallazgo H-02. Este runbook explica qué hacer cuando un e-CF (u otro documento
fiscal) queda en `UNKNOWN`. También explica qué hace el sistema por sí solo y qué decisiones
corresponden a una persona.

## 1. Qué significa `UNKNOWN`

El documento **puede** haber llegado a la autoridad y nadie sabe qué decidió. Ejemplos:

- un timeout tras enviar;
- una conexión cortada a mitad del intercambio;
- un 5xx del servicio de recepción;
- una respuesta «duplicado» sin que aparezca el original;
- un worker que murió entre enviar y registrar la respuesta.

Además:

- **No** es un rechazo ni una contingencia: no se considera «adeudado y listo para reenviar».
- **Nunca se reenvía a ciegas.** Si la autoridad ya lo tiene, un reenvío acaba como duplicado. Ese
  duplicado se registraba antes como rechazo de un comprobante válido.

## 2. Qué hace el sistema solo

| Situación | Acción automática |
|---|---|
| Producción o TesteCF (existe `consultatrackids`) | Antes de reenviar consulta por e-NCF. Si encuentra un envío, adopta su veredicto. Solo reenvía si la DGII responde que no tiene nada. |
| E32 resumen (`consultarfce`) | Consulta por e-NCF y código de seguridad. Solo reenvía si la respuesta es un «no encontrado» concluyente. |
| La consulta falla (500, timeout, 404 del servicio) | El documento sigue `UNKNOWN` y se vuelve a consultar con backoff de 2, 4, 8, 16, 32 y 60 min. **Nunca pasa a rechazado.** |
| CerteCF (no publica `consultatrackids`) | No hay a quién consultar, así que el documento queda `UNKNOWN` con revisión. Requiere una persona (§4). |
| 24 h en `UNKNOWN` | Se marca para revisión (`review_required_at`) y deja de consultarse solo. |
| Respuesta «duplicado» | Busca el original y lo adopta. Si no aparece, el documento queda `UNKNOWN` con revisión. |

Toda la evidencia queda en dos tablas:

- `fiscal_submission_attempts`: cada intercambio, con su entrega (`NOT_DELIVERED`, `DELIVERED` o
  `UNKNOWN`), el estado HTTP y la respuesta;
- `fiscal_submission_transitions`: cada cambio de estado, con actor y motivo. Es inmutable.

Para leerla: `GET /einvoicing/regime/submissions/:id/history`.

## 3. Alertas

| Alerta | Significado | Primera acción |
|---|---|---|
| `FiscalOutcomeUnknown` | Hay documentos `UNKNOWN` desde hace más de 30 min. | Revisar el historial del documento. Si la causa es `lookup_failed`, la DGII no responde consultas: esperar y vigilar. |
| `FiscalOutcomeUnknownBacklog` | Más de 20 documentos `UNKNOWN`. | La autoridad no responde. El reconciliador ya detiene la pasada ante ese síntoma. Comprobar el estado de la DGII y el egress. |
| `FiscalAttemptsLeftOpen` | Un intercambio se abrió y nunca se cerró. | Buscar el reinicio o el error de BD en los logs (`fiscal_claim_lost`, `dgii_exchange_failed`). El documento se conciliará antes de cualquier reenvío. |

## 4. Conciliación manual (solo con evidencia)

Ambas acciones están en el detalle de la factura. Requieren:

- el permiso `TAXES_EDIT`;
- **re-autenticación** (`RECONCILE_FISCAL_DOCUMENT`, de un solo uso);
- un **motivo** de al menos 10 caracteres.

El motivo queda registrado con el usuario en el documento, en el intento y en el historial.

### 4.1 Registrar Track ID

Úsala cuando el portal de la DGII muestra que el documento **sí** consta recibido:

1. En el portal de la DGII, busca el e-NCF y copia su Track ID (un GUID).
2. Pulsa **Registrar Track ID**, pega el identificador e indica dónde lo encontraste.
3. El sistema **no lo da por bueno**: pasa el documento a `SENT` y consulta `consultaresultado` en
   ese momento.
   - Si la DGII lo conoce, se registra su veredicto.
   - Si no lo conoce, el documento vuelve a `UNKNOWN` con revisión.

### 4.2 Autorizar reenvío

Úsala **solo** si comprobaste que la DGII **no** tiene el documento: no aparece en el portal ni en la
consulta de e-CF por e-NCF.

1. Pulsa **Autorizar reenvío** e indica qué comprobaste.
2. El siguiente intento envía el mismo documento sellado, **sin modificarlo**, y consume la
   autorización: autoriza un único envío.
3. Si la respuesta es «duplicado», el sistema busca el original. Si no lo encuentra, el documento
   vuelve a `UNKNOWN` con revisión.

**Nunca** se modifica un documento emitido para resolver una incertidumbre: el payload sellado es
inmutable en la base de datos. Corregir un documento es otra vía: la de rechazo, con
reemisión o anulación.

## 5. Lo que este procedimiento no cubre

- No hay forma automática de conciliar en CerteCF: la DGII no publica `consultatrackids` en ese
  ambiente, y no se inventan alternativas.
- La consulta del portal de la DGII la hace una persona con sus credenciales. El sistema no la
  automatiza.
