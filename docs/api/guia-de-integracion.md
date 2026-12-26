# Guía para integrar otro programa con VIRTEX

Para quien conecta una tienda en línea, un CRM u otro sistema con la empresa de un cliente de VIRTEX.
El contrato exacto —operaciones, campos y mensajes— es [OpenAPI 3.1](public-api-v1.openapi.json), el
mismo que publica cada instalación en `/api/v1/public/openapi.json`. Esta guía explica lo que un
contrato no dice: en qué orden hacer las cosas y qué hacer cuando algo falla.

La prueba `apps/backend/api/src/app/integrations/integration-guide.spec.ts` ejecuta el código de
esta guía y compara sus tablas y cifras con el producto.

## 1. Empezar

1. En la empresa: **Configuración › Integraciones › Nueva clave**. Se elige qué puede hacer y cuánto
   dura. La clave se muestra **una sola vez**.
2. Guárdala en el gestor de secretos de tu programa. Nunca en el navegador, en una aplicación móvil
   ni en el repositorio: quien la tenga actúa en nombre de la empresa.
3. Comprueba que funciona:

```bash
curl https://<servidor>/api/v1/public/me -H "Authorization: Bearer $VIRTEX_API_KEY"
```

La respuesta dice de qué empresa es la clave y qué puede hacer.

### Qué puede hacer una clave

| Permiso | Operaciones |
|---|---|
| `customers:view` | Consultar clientes |
| `customers:create` | Crear clientes |
| `customers:edit` | Modificar clientes |
| `products:view` | Consultar productos, precios y existencias |
| `invoices:view` | Consultar facturas y notas |
| `invoices:create` | Crear facturas y emitirlas |

- La clave actúa en nombre de quien la creó y **nunca puede más que esa persona**. Si esa persona
  pierde un permiso, la clave también; si sale de la empresa o deja de cumplir su política de
  seguridad (por ejemplo, la verificación en dos pasos), la clave deja de funcionar. Antes de que
  alguien se vaya, otra persona tiene que emitir una clave nueva.
- Dura 30, 90, 180 o 365 días. Quienes administran la empresa reciben un aviso 14 días antes de que
  caduque.
- **Renovar** emite otra clave con los mismos permisos y deja la anterior funcionando 0, 24, 72 o
  168 horas, a elegir, para cambiarla sin cortes. **Revocar** la detiene en el acto.
- Una clave solo abre `/api/v1/public`. En cualquier otra ruta recibe 403.

## 2. Facturar un pedido

```bash
curl https://<servidor>/api/v1/public/invoices \
  -H "Authorization: Bearer $VIRTEX_API_KEY" \
  -H "Idempotency-Key: pedido-1042" \
  -H "Content-Type: application/json" \
  -d '{
    "customerId": "0b6f0f0e-6f0e-4b43-9a57-6f3f0a1f2c11",
    "issueDate": "2027-01-15",
    "dueDate": "2027-02-14",
    "externalReference": "pedido-1042",
    "issue": true,
    "lines": [{ "productId": "5d2f8c7a-1b1e-4c55-8a53-0c8f5f0b7d22", "quantity": 2 }]
  }'
```

- **Los importes los calcula VIRTEX.** Se envían cantidades, precios y descuentos; el impuesto y los
  totales llegan en la respuesta. Compáralos con los tuyos antes de cobrar.
- **`issue: false`** deja un borrador que una persona revisa en VIRTEX. **`issue: true`** toma el
  número fiscal, la contabiliza y envía el documento a la autoridad tributaria: después solo se
  corrige con una nota de crédito, que se hace en VIRTEX.
- **Emitida no es aceptada.** `fiscal.status` empieza en `PENDING` o `SENT`; la respuesta de la
  autoridad llega después (`ACCEPTED`, `ACCEPTED_WITH_OBSERVATIONS` o `REJECTED`). Entérate con el
  webhook `invoice.fiscal_status_changed`; preguntar sin parar gasta tu límite.
- **`externalReference`** es el número con el que tu sistema conoce la operación. Aparece en la
  factura dentro de VIRTEX y se busca con `GET /invoices?externalReference=…`.

## 3. Repetir sin duplicar

Si la conexión se corta, no sabes si la factura se creó. Por eso todo `POST` exige
`Idempotency-Key`: un valor que nombra **la operación**, no el intento. Lo mejor es derivarlo de tu
sistema (`pedido-1042`).

| Al repetir con la misma clave | Respuesta |
|---|---|
| El mismo cuerpo, y el primer intento terminó | La respuesta original; no se hace dos veces |
| El primer intento falló con un error | Se vuelve a intentar: corrige la causa y repite |
| Otro cuerpo u otra operación | 409: esa clave ya nombra otra cosa |
| El primer intento sigue en curso | 409: espera unos segundos y repite |

Las claves se recuerdan 90 días. Si el 409 «en curso» no desaparece en dos minutos, no uses una clave nueva
a ciegas: pregunta primero con `externalReference` si la factura existe.

## 4. Errores y límites

Los errores son `application/problem+json` (RFC 9457). Decide con `code` o `type`, que no cambian;
`detail` es para personas y sale en el idioma de `Accept-Language` (es, en o pt). Guarda `requestId`:
con él se encuentra la petición en los registros.

| Estado | Qué hacer |
|---|---|
| 400, 422 | Corregir la petición; `errors` dice qué campo. Repetir igual no sirve |
| 401 | La clave no existe, caducó o se revocó: hace falta otra |
| 403 | A la clave le falta el permiso, o el plan de la empresa no lo incluye |
| 404 | No existe en la empresa de la clave |
| 409 | Ver el apartado 3, o el registro no está en un estado que lo permita |
| 429, 503 | Esperar los segundos de `Retry-After` y repetir |
| 5xx, o sin respuesta | Repetir con la misma `Idempotency-Key`, cada vez más espaciado |

Cada clave puede hacer 600 peticiones por minuto, salvo que la instalación fije otro límite.
`X-RateLimit-Limit`, `X-RateLimit-Remaining` y `X-RateLimit-Reset` van en todas las respuestas.

## 5. Leer listas

`limit` (hasta 200) y `cursor`. Pide otra vez con el `nextCursor` recibido hasta que sea `null`. El
cursor es opaco: no lo construyas ni lo interpretes. Para mantener una copia al día, léela entera
una vez y después aplica los webhooks.

## 6. Webhooks

En **Configuración › Integraciones › Nuevo webhook** se registra una dirección `https` accesible
desde internet (hasta 10 por empresa) y se elige de qué avisar.

| Evento | Cuándo |
|---|---|
| `customer.created` | Se creó un cliente |
| `customer.updated` | Cambió algo de lo que la API muestra de él |
| `customer.deleted` | Se eliminó un cliente sin documentos |
| `customer_payment.received` | Se registró un cobro |
| `customer_payment.voided` | Se anuló un cobro: sus facturas vuelven a deber |
| `invoice.issued` | Se emitió una factura o una nota |
| `invoice.voided` | Dejó de tener efecto. Si es una nota de crédito, la factura que corregía se debe otra vez |
| `invoice.fiscal_status_changed` | La autoridad tributaria recibió, aceptó o rechazó el documento |

Las ventas del punto de venta no son facturas: no producen `invoice.issued`.

### Comprobar la firma

Hazlo **antes** de leer el mensaje, sobre el cuerpo tal como llegó, byte por byte: si lo interpretas
y lo vuelves a escribir, la firma ya no coincide. Es [Standard Webhooks](https://www.standardwebhooks.com),
que tiene bibliotecas para la mayoría de los lenguajes. Sin biblioteca, en Node:

```js
const { createHmac, timingSafeEqual } = require('node:crypto');

/** El mensaje, si es de VIRTEX, está entero y es reciente; si no, un error. */
function readWebhook(headers, rawBody, secret) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  if (!id || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) throw new Error('Mensaje sin fecha válida o antiguo');

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(rawBody).digest();
  // Mientras se cambia la clave de firma llegan dos firmas, separadas por un espacio: basta una.
  const signed = String(headers['webhook-signature']).split(' ').some((signature) => {
    const received = Buffer.from(signature.replace(/^v1,/, ''), 'base64');
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
  if (!signed) throw new Error('Firma no válida');
  return JSON.parse(rawBody.toString('utf8'));
}
```

### Recibir bien

1. **Contesta 2xx enseguida** y trabaja después. A los 10 segundos sin respuesta se da por fallido.
2. **Descarta lo repetido.** Cada mensaje se entrega al menos una vez, y puede llegar dos. Guarda
   `webhook-id`: es el mismo en cada reintento y en cada reenvío.
3. **No supongas un orden.** Si llegan dos cambios del mismo cliente, vale el de `timestamp` más
   reciente.
4. **Ignora lo que no conozcas.** Dentro de `v1` pueden aparecer campos, eventos y valores nuevos;
   ninguno se quita ni cambia de significado.

### Si tu servidor falla

Se hacen 10 intentos en unas 72 horas, cada vez más espaciados. A las 24 horas de fallos se avisa a
quienes administran la empresa. Si se agotan los intentos sin que nada llegue, o si contestas 410,
los avisos se detienen hasta que alguien los reactive en VIRTEX. No se siguen redirecciones.

El **registro de entregas** guarda 30 días cada mensaje, lo que respondió tu servidor y un botón para
reenviarlo. **Enviar prueba** manda `webhook.test`: contéstalo como cualquiera y no hagas nada más.

## 7. Lo que todavía no hay

- Aplicaciones de terceros que se conecten con el consentimiento de cada empresa (OAuth), SDK, y un
  entorno de pruebas para integradores. Para probar, usa una empresa que no emita documentos reales.
- Compras, contabilidad, notas de crédito y cobros por la API pública: los cobros y las notas se
  hacen en VIRTEX y llegan por webhook.
- Pasarelas de tarjeta locales y conexión directa con bancos: dependen del contrato de cada empresa
  con su adquirente o su banco. Los extractos bancarios se importan por archivo.
