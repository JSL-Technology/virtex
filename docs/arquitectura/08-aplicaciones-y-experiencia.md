# 08 · Aplicaciones y experiencia de uso

Decisión: [ADR-0014](adr/0014-aplicaciones-por-vertical.md). Una familia de aplicaciones Angular
especializadas, no una interfaz genérica que oculta menús según la licencia.

## 1. Estado actual

| Aplicación | Qué es | Dónde |
|---|---|---|
| client-web | El ERP completo: todos los módulos, un menú filtrado por plan y permisos | `apps/core/client-web` |
| pos | Punto de venta, servido en `/pos/` del mismo origen para compartir la sesión | `apps/pos` |
| desktop | Electron que empaqueta el POS, con política de seguridad y cadena de suministro verificadas | `apps/desktop` |
| Bibliotecas compartidas | Tipos, catálogos de idioma, accesibilidad, avisos antes de actuar, internacionalización, permisos | `libs/shared/{types,locales,ui-a11y,ui-consent,ui-i18n,util-auth}` |

Hay un sistema de diseño con fichas y contraste verificados (`docs/design-system.md`,
`lint:design-system`, `lint:tokens`, `lint:contrast`) y accesibilidad de formularios
(`verify:form-a11y`). No hay portal central, ni aplicaciones por vertical, ni subdominios.

**Hallazgo PLAT-01 (fase 0, resuelto).** `layout/main/components/app-launcher` anunciaba seis
productos que no existen (`shopfloor`, `store`, `wms`, `lunch`, `hr`, `crm` en `*.virtex.com`), con sus
nombres en el catálogo de textos (`apps.json`), y nadie lo usaba. Violaba el innegociable 8. Se
eliminó con sus nombres; `verify:advertised-products` impide volver a escribir una dirección de
producto en el código de las aplicaciones. El lanzador del Workspace se construye sobre el catálogo de
productos (§3).

## 2. La familia de aplicaciones

| Subdominio | Aplicación | Experiencia propia |
|---|---|---|
| `app.virtex.com` | **Workspace**: organizaciones, empresas, productos contratados, miembros, licencias, seguridad, facturación, lanzador | Administración |
| `auth.virtex.com` | Autenticación del IdP central (marca VIRTEX) | Inicio de sesión, MFA, passkeys, recuperación |
| `retail.virtex.com` | **VIRTEX Retail**, con el POS | Venta rápida con teclado, escáner y pantalla táctil; caja; sin conexión |
| `pharma.virtex.com` | **VIRTEX Pharma**, con el POS de farmacia (fase 4) | Venta con receta, lotes y caducidad a la vista, sustancias controladas, retiros; sin conexión |
| `food.virtex.com` | **VIRTEX Food** (fase 5) | Comandas, cocina, mesas, delivery, recetas y mermas |
| `estate.virtex.com` | **VIRTEX Estate**, con el portal del inquilino (fase 6) | Inmuebles y unidades, contratos, cobro recurrente, mantenimiento, liquidación a propietarios |
| `accounting.virtex.com` | **VIRTEX Accounting**, con el portal del cliente de la firma (fase 7) | La cartera multicliente: calendario fiscal, tareas, documentos que faltan, declaraciones por preparar y aprobar, cierres; contratos, horas y honorarios; el trabajo en cada cliente por acceso delegado |
| `developers.virtex.com` | Portal de integradores | Documentación OpenAPI, claves, sandbox, webhooks |
| `status.virtex.com` | Estado del servicio | Disponibilidad medida por producto y región |
| Los demás verticales | Trade, Factory, Build, Stay, Logistics, Auto, Health y Agro | Placeholders: su subdominio existe solo cuando se priorizan ([ADR-0027](adr/0027-prioridad-de-los-verticales.md), [15](15-productos-verticales.md)) |

Reglas:

1. **Una aplicación, un cliente OIDC** con su sesión de host. Ninguna cookie se comparte entre
   subdominios; el SSO lo da el IdP (ADR-0006).
2. **Compartir componentes, no experiencias.** La biblioteca de diseño (fichas, componentes,
   accesibilidad, i18n) es común; la navegación, los flujos y la densidad de cada producto son suyos.
3. **Todas llaman a la misma API** del monolito modular, con el producto como audiencia del token:
   el servidor sabe desde qué producto llega cada petición y autoriza en consecuencia.
4. **Evolución independiente**: cada aplicación tiene su proyecto Nx, su compilación y su versión;
   un cambio en Food no obliga a desplegar Retail.

## 3. Catálogo de productos

Un producto aparece en el Workspace solo si el catálogo dice que está **desplegado**, **habilitado
para la empresa** y **disponible** en su región (innegociable 8):

| Campo | Significado |
|---|---|
| `code`, nombre por idioma, icono | Identidad del producto |
| `lifecycle` | `planned` (no se muestra), `preview` (solo a quien se invita), `ga` |
| Despliegue por región o celda | Dónde está desplegado y con qué versión |
| Dependencias | Módulos de la plataforma que requiere (Inventory, Sales…) |
| Localizaciones requeridas | Mercados en estado Implemented o superior |
| URL | La del subdominio, **del catálogo**, nunca escrita en el código del cliente |

`verify:advertised-products` impide URLs de producto codificadas en el código de las aplicaciones:
el catálogo es la única fuente.

**Estado (1.4a).** El catálogo existe:

| Pieza | Dónde |
|---|---|
| Códigos | `PRODUCT_CODES`, en `@virtex/shared/types` |
| Nombres y descripciones | `catalog.products.<código>.*` |
| Ciclo de vida | `control_plane.products`: `erp` en `ga`, `retail` en `preview`, los otros once verticales en `planned` |
| Módulos y capacidades de cada producto | `PRODUCT_DEFINITIONS`, con las capacidades compartidas de `SHARED_CAPABILITIES` ([15](15-productos-verticales.md)) |
| Despliegue | La configuración de cada celda: `CELL_CODE`; el ERP en `FRONTEND_URL`; los demás productos en `PRODUCT_URLS` |

El arranque comprueba que las tres fuentes coinciden, y que ningún vertical está en `ga` mientras le
falte una capacidad compartida que requiere ([ADR-0025](adr/0025-marco-de-producto-vertical.md)).

**Estado (1.4c).** El lanzador pregunta al servidor qué ofrecer: `GET /api/v1/catalog/products`
(`CatalogController`). La respuesta trae cada producto que cumple tres condiciones a la vez:
- **desplegado** en la celda, porque su configuración da su dirección;
- **habilitado** para la empresa, porque trabaja bajo una suscripción de él;
- en un ciclo de vida que se puede mostrar: `ga`, `preview` (habilitarlo es cómo se ofrece un
  preview) o `retired` (una suscripción vigente sigue hasta su fin). `planned`, nunca.

Cada producto llega con su código, su ciclo de vida, las claves de su nombre y su descripción, su
dirección y si está en servicio. Un producto vencido se muestra marcado, para llevar a facturación
en lugar de no mostrar nada. La sesión dice lo mismo (`organization.products`) y además si la
empresa se puede servir (`organization.availability`), para que el cliente explique una suspensión
en lugar de mostrar una pantalla de rechazos. El servidor decide cada petición igual
(`ProductAccessGuard`, `CompanyPlacementGuard`).

Las localizaciones requeridas por producto quedan pendientes.

**Estado (1.4d).** El cliente ofrece solo lo que la empresa de la ventana puede usar
([02 §6](02-tenencia-y-datos.md)):
- la sesión describe la empresa de la ruta, y se vuelve a leer al cambiar de empresa;
- el menú, las rutas, las pestañas y `*canOpen` aplican una sola regla: permiso → producto → plan;
- una empresa que no se puede atender lleva a `/unavailable`, que dice por qué y ofrece reintentar
  cuando el motivo pasa solo, las otras empresas de la persona y cerrar la sesión.

## 4. VIRTEX Retail: lo que la experiencia exige

| Requisito | Criterio |
|---|---|
| Velocidad | Agregar un artículo por escáner y por teclado sin tocar el ratón; tiempo de respuesta de la interfaz por debajo de 100 ms en el equipo de referencia |
| Dispositivos | Escáner, cajón, impresora fiscal o térmica, balanza y pantalla del cliente detrás de adaptadores del escritorio |
| Sin conexión | Vender, cobrar en efectivo y emitir comprobantes con la numeración reservada para la caja; sincronizar al volver la conexión, con conflictos resueltos por reglas explícitas, nunca en silencio |
| Fiscal | e-CF por la vía del outbox; contingencia según la norma de la DGII (**verificar con contador local**) |
| Caja | Apertura, arqueo, cierre y diferencias con su asiento; un cajero no ve lo de otro |
| Accesibilidad e idioma | Contraste y foco verificados; español, inglés y portugués |

**Estado (caja, auditoría 2026-11-07 INV-02, INV-03 e INV-04).**
- Donde el mercado exige el comprobante fiscal (DO), sin comprobante no hay venta. La caja avisa
  antes de cobrar y dice dónde registrar el rango. La confirmación de la venta muestra el
  comprobante entregado («Factura de Consumo · NCF: …»), igual que el ticket impreso.
- El cierre de turno contabiliza la diferencia del arqueo en la misma transacción que lo cierra.
  Un faltante es un débito a la cuenta de faltantes y sobrantes de caja (rol `CASH_OVER_SHORT`,
  5160) contra caja; un sobrante es lo contrario. Si la cuenta falta, el cierre se rechaza y el turno
  sigue abierto.
- Por encima del umbral de la empresa (Ajustes › Políticas contables › Punto de venta), la
  diferencia la acepta un supervisor (`pos:manage_shifts`). El fondo de caja no se contabiliza: sale
  de la misma cuenta de caja; si viene del banco, es una transferencia de tesorería.
- La caja concede descuentos por línea y al ticket, en porcentaje o en importe. El del ticket se
  reparte entre las líneas; el impuesto se calcula sobre lo que queda.
- Un cajero concede hasta el límite de la empresa: Ajustes › Políticas contables › Punto de venta
  › «Descuento máximo que concede un cajero», en porcentaje de la línea antes del descuento. Con 0,
  el valor por defecto, todo descuento lo concede un supervisor.
- Por encima del límite, el servidor rechaza la venta (403) salvo a quien tiene
  `pos:manage_shifts`. El supervisor lo concede con su propia sesión, también en la caja de otro
  cajero, y la venta queda a su nombre. La caja lo dice antes de cobrar.
- Una venta sin conexión ya entregó su comprobante. Si llega con un descuento por encima del límite,
  se acepta y queda en el registro con un aviso.
- El ingreso se contabiliza bruto y el descuento se debita a descuentos en ventas (rol
  `SALES_DISCOUNTS`, 4300); sin esa cuenta, se resta del ingreso. La devolución acredita su parte
  del descuento.
- El descuento aparece en el ticket, en la nota de crédito, en el e-CF (`DescuentoMonto`) y en los
  reportes X y Z.
- Las devoluciones se registran en el turno abierto de la caja, aunque el de la venta ya esté
  cerrado (685560d9). El comprobante con crédito fiscal (B01/E31) lleva el RNC del comprador
  (b451b267). El tratamiento fiscal del descuento queda por **verificar con contador local**.

## 5. Internacionalización y accesibilidad

- Toda la interfaz sale de catálogos (`libs/shared/locales`, `i18n:verify`); ningún texto en el
  código (`verify:typescript-prose`).
- Meta: WCAG 2.2 nivel AA en todas las aplicaciones, con las puertas actuales como base y pruebas
  de navegación por teclado en los flujos de caja.
