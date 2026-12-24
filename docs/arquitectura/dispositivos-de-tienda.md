# Dispositivos de tienda (doc 15, V6)

Cómo habla la caja (`apps/pos`) con la impresora de recibos, el cajón, la balanza, el lector y la pantalla del cliente. También qué guarda el servidor para ello. Las terminales de pago tienen su propio documento cuando se integren (V6b).

## Principios

- **Un dispositivo que falla nunca pierde una venta.** La venta es del servidor y ya quedó registrada. Si falla la impresión, la caja lo dice (`DevicesService.lastFailure`, aviso `pos.devices.print_failed`); el cajero reimprime o abre el cajón con la llave.
- **Un solo controlador por protocolo.** Lo mismo maneja el hardware real y el simulador. Los controladores solo ven un `ByteChannel` (`write`, `request`, `close`). Cada transporte es un canal: puerto serie (Web Serial), impresora de red (puente del escritorio) y simuladores.
- **Las reglas son funciones puras compartidas.** El servidor (que valida), la caja (que lee) y el ERP (que configura) usan el mismo código de `libs/shared/types/src/lib/store-devices/`.
- **Simuladores solo fuera de producción** (`SIMULATORS_ALLOWED = !environment.production`). Un build de producción no ofrece «Simulador» ni lo acepta de la configuración guardada.
- **La configuración del hardware es de cada caja.** Se guarda en `localStorage`, en `virtex.pos.devices`, y se limpia con `sanitize`: un valor que no se reconoce vuelve al predeterminado. Lo que es de la empresa (formatos de etiqueta y el PLU de cada producto) está en el servidor.

## Arquitectura

```
 Caja (Angular)                                    Escritorio (Electron)
 ─────────────────────────────────────────         ──────────────────────────────────
 TillStore ── resolveScan ── catálogo/contexto      preload: virtexDesktop.devices
    │                                                 printRaw(host, port, bytes) ──► IPC
 DevicesService ── escPosDocument / readScaleReply    openCustomerDisplay()       ──► IPC
    │                                               main: device-policy.js (puro)
 ByteChannel ─┬─ SerialChannel (Web Serial) ◄─────── select-serial-port: solo el origen POS
              ├─ NetworkPrinterChannel ─────────────► network-printer.js: TCP 9100–9109
              └─ SimulatedPrinter / SimulatedScale
 CustomerDisplayPublisher ── BroadcastChannel ──► /display (ventana en la 2.ª pantalla)
```

## Impresora de recibos (ESC/POS)

`apps/pos/src/app/devices/escpos.ts` convierte un `PrintDocument` en bytes. Es el mismo documento que se imprime por el navegador (`printDocumentHtml`), así que recibo, nota de devolución y reporte de turno se construyen una sola vez (`receiptDocument`, `returnReceiptDocument`, `shiftReportDocument`).

| Comando | Bytes | Uso |
|---|---|---|
| Inicializar | `ESC @` | Al inicio de cada trabajo |
| Página de códigos 858 | `ESC t 19` | Español y portugués, con el signo `€` |
| Alineación | `ESC a n` | Títulos y textos centrados |
| Negrita | `ESC E n` | Total y comprobante |
| Doble tamaño | `GS ! 0x11` | Título y sello (ANULADO) |
| QR | `GS ( k` (modelo 2, corrección M) | La impresora dibuja el QR de la e-CF |
| Corte parcial | `GS V 66 3` | Al final, salvo `cut: false` |
| Pulso del cajón | `ESC p 0 25 250` | Pin 2: 50 ms encendido, 500 ms apagado |

- **Anchos:** 48 columnas (80 mm), 42 y 32 (58 mm).
- **Texto:** se ajusta por palabras y los importes van alineados a la derecha (`rowLines`).
- **Caracteres fuera de CP858:** si la letra existe sin el acento, se imprime así; si no, se imprime `?`.
- **Lectura de vuelta:** `decodeEscPos` lee exactamente el subconjunto que se escribe. Lo usan el simulador y las pruebas.

## Cajón

El cajón va conectado a la impresora y se abre con el pulso. Se abre en estos casos:

- **Venta en efectivo:** con el mismo trabajo de impresión del recibo, o con un pulso solo si la impresión automática está apagada.
- **Devolución en efectivo.**
- **Apertura y cierre del turno.**
- **Apertura sin venta:**
  - La pide un supervisor (`pos:manage_shifts`) desde el diálogo del turno, con un motivo.
  - Primero se registra en el servidor (`POST /pos/shifts/:id/drawer-openings`, tabla `pos_drawer_openings`) y solo entonces se abre.
  - Un cajero recibe 403.
  - La tabla es de solo inserción para `virtex_app` (RLS forzado).
  - El reporte del turno lista cada apertura.

## Balanza

`readScaleReply` (`scale-reading.contract.ts`) entiende dos tipos de respuesta:

- **Con cabecera de estado:** `ST,GS,+001.234kg`, donde `ST` significa estable, `US` inestable y `OL` sobrecarga.
- **Peso enmarcado o plano:** `?`, `M` o `U` indican movimiento.

La caja envía el comando configurado (`W`, `P` o `ENQ`) y espera hasta 1,5 s por respuesta. Mientras el peso se mueve vuelve a preguntar, hasta 8 veces cada 250 ms. **Nunca cobra un peso inestable.** El diálogo de pesaje solo acepta una lectura estable y la convierte a la unidad del producto (`convertMass`, tabla `MASS_UNIT_KILOGRAMS`, la misma de las unidades sembradas). Sin balanza, el cajero escribe el peso.

Un producto se vende por peso (`weighed`) cuando su unidad es de masa (G, KG, LB, OZ, QQ, TON). La línea conserva la fracción con los seis decimales del servidor. Para que la línea crezca hay que volver a pesar, nunca se suma «un kilo»; para que baje, se quita la línea.

## Etiquetas de balanza (EAN-13 con prefijo 20–29)

Cada empresa configura los formatos en el ERP, en **Configuración → Operaciones → Etiquetas de balanza** (`GET/PUT /pos/scale-label-formats`, tabla `pos_scale_label_formats`). Hay uno por prefijo:

| Campo | Valores |
|---|---|
| Prefijo | 20–29 |
| Dígitos del PLU | 4–6 |
| La etiqueta lleva | `WEIGHT` (peso en la unidad indicada) o `PRICE` (importe) |
| Decimales | 0–3 |
| Dígito de control del valor | Dígito de control de precio GS1 (factores de 4 o 5 dígitos), solo con 4 o 5 dígitos de valor |

Una regla, `scaleLabelLayoutProblem`, se aplica en el ERP (antes de guardar), en el servidor (antes de escribir) y en la caja (al leer). El ERP muestra junto a cada fila la etiqueta que imprimiría para el PLU 123, para compararla con una real.

El PLU del producto (`products.scale_plu`) se guarda sin ceros a la izquierda y es único por empresa. Una etiqueta de 4, 5 o 6 dígitos encuentra el mismo artículo. Un duplicado responde 409 nombrando el campo, también bajo RLS: el filtro de errores lo resuelve por el nombre del índice único (`describeDuplicateByConstraint`), porque PostgreSQL oculta el detalle en tablas con RLS.

## Lector 1D/2D

El lector funciona como teclado y la caja interpreta el código con `resolveScan` (`apps/pos/src/app/domain/scan.ts`), en este orden:

1. **Código exacto:** el código de barras o el SKU registrado gana siempre.
2. **Etiqueta de balanza** de uno de los prefijos configurados:
   - Con peso, la cantidad es el peso convertido.
   - Con precio, la cantidad es el importe entre el precio unitario.
   - Se rechazan, diciendo el motivo, la etiqueta mal leída, el PLU desconocido y el producto que no se vende por peso.
3. **GS1:** DataMatrix (`]d2`), GS1 QR (`]Q3`), GS1-128 (`]C1`) o la forma con paréntesis.
   - Identificadores de aplicación 01/02 (GTIN, que se compara en 8, 12, 13 y 14 dígitos), 10 (lote), 21 (serie), 11/13/15/17 (fechas), 30/37 (cantidad) y 310n (peso neto).
   - Un producto con serie se agrega con la serie del código, sin pedirla.
   - **Un paquete vencido se rechaza en el mostrador** (`pos.scan.gs1_expired`). Se compara con el día local del equipo, así que lo que vence hoy se vende hoy.

## Pantalla del cliente

La caja publica el estado del ticket ya formateado en un `BroadcastChannel` por terminal (`customerDisplayChannelName`). Los mensajes son `idle`, `ticket`, `paid` y `hello`; este último lo envía la pantalla al abrir para recibir el estado actual. La página `/display` no tiene controles ni guarda de sesión, porque no muestra nada que no publique la caja del mismo origen y sesión. En el escritorio se abre a pantalla completa en el segundo monitor y no toma el foco (`customerDisplayPlacement`). Sin segundo monitor se abre como ventana normal. En el navegador se abre como ventana emergente.

## Puente del escritorio (`window.virtexDesktop.devices`)

| Método | Política (`apps/desktop/src/device-policy.js`) |
|---|---|
| `printRaw(host, port, bytes)` | Solo desde el origen de la caja. El host debe ser una IPv4 privada (RFC 1918) o de enlace local, o un nombre que **resuelva** a una. Se marca la dirección resuelta, así que un nombre no se puede redirigir a un host público. Loopback solo en desarrollo. Puertos 9100–9109. Hasta 256 KiB. Tiempo máximo de 5 s. La página no recibe nada de lo que diga la impresora. |
| `openCustomerDisplay()` | Solo desde el origen de la caja. Usa la misma configuración endurecida de las demás ventanas. Solo navega a orígenes de confianza y no puede abrir ventanas. |
| Puertos serie | El permiso `serial` se concede solo al origen de la caja. Si un único puerto coincide con los filtros, se elige ese; si hay varios, el cajero elige en una lista nativa. |

Pruebas: `node --test apps/desktop/src/device-policy.test.js`. Incluyen una impresora simulada en TCP, la redirección por DNS y el tiempo máximo.

## Pruebas y evidencia

- **Contratos compartidos:** `libs/shared/types/src/lib/store-devices/store-devices.contract.spec.ts`.
- **Caja:**
  - `devices/escpos.spec.ts`
  - `devices/devices.service.spec.ts`: simuladores, puerto serie en memoria y puente de red.
  - `domain/scan.spec.ts`
  - `domain/cart.spec.ts`: líneas por peso.
  - `state/till.store.spec.ts`: pesaje, escaneo y cajón.
- **ERP:** `settings/operations/scale-labels/scale-labels.page.spec.ts` y `inventory/product-form/product-form.spec.ts`.
- **API:** `pos/pos-store-devices.spec.ts` e `i18n/i18n-exception.filter.spec.ts` (duplicado bajo RLS).
- **De punta a punta:** `npm run verify:pos`, como dueño y como `virtex_app`:
  - formatos y sus rechazos;
  - PLU normalizado y único;
  - catálogo con `weighed`;
  - venta de 1,235 kg cobrada en 494,00 que descuenta 1,235 kg del inventario;
  - apertura del cajón (403 para el cajero, registrada para el supervisor, en el reporte, solo inserción, rechazada con el turno cerrado).
