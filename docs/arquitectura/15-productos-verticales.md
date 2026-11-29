# 15 · Productos verticales

Decisión: [ADR-0025](adr/0025-marco-de-producto-vertical.md). Capa 3 de la propuesta: los doce
productos que dan a cada industria su operación completa —Retail, Trade, Food, Factory, Build,
Estate, Stay, Logistics, Auto, Health, Agro y Pharma— sobre la plataforma (capa 1) y las
capacidades de negocio compartidas (capa 2). Relacionados: [ADR-0014](adr/0014-aplicaciones-por-vertical.md)
(una aplicación por vertical), [ADR-0019](adr/0019-mercado-y-producto-iniciales.md) (Retail primero),
[02 §6](02-tenencia-y-datos.md) (licencias), [03](03-dominios-y-contextos.md) (módulos),
[07](07-localizacion.md) (países), [08](08-aplicaciones-y-experiencia.md) (aplicaciones) y
[12](12-hoja-de-ruta.md) (fases 3 a 6).

**Estado (29-11-2026).** Ninguno de los doce existe todavía como producto: no hay aplicación,
navegación, terminología ni flujos propios de una industria (`docs/plataforma/01-evaluacion-de-la-propuesta.md`,
B.5). Lo que sí existe desde la entrega V1:

- los doce en el catálogo (`PRODUCT_CODES`, `control_plane.products`): Retail en `preview`, los
  demás en `planned`;
- lo que cada uno necesita, declarado en el código (`PRODUCT_DEFINITIONS`), y el estado de cada
  capacidad compartida (`SHARED_CAPABILITIES`);
- la regla que impide venderlos antes de tiempo: el arranque se niega a servir un vertical en `ga`
  mientras le falte una capacidad que requiere.

## 1. Qué es un producto vertical

Un producto vertical es un producto del catálogo que resuelve la operación completa de una
industria. Cumple seis condiciones:

1. **Se construye sobre lo compartido.** Usa la plataforma y las capacidades de negocio comunes por
   sus contratos. Nunca las copia ni las bifurca.
2. **Es dueño de su dominio.** Lo que solo existe en su industria (mesas y cocina, habitaciones y
   reservas, la historia clínica) es un módulo propio, con sus datos y su interfaz pública.
3. **Tiene su experiencia.** Su aplicación, su navegación, su vocabulario, sus tableros, sus flujos
   y sus informes (ADR-0014).
4. **Se licencia y se habilita.** La organización lo contrata con un plan; lo habilita para las
   empresas que quiere y, donde aplica, por sucursal. El servidor niega lo que no está habilitado
   ([02 §6](02-tenencia-y-datos.md)).
5. **Contabiliza en el núcleo común.** Sus operaciones generan asientos por los puertos de
   contabilidad existentes; ningún vertical lleva un libro propio (ADR-0010).
6. **Declara lo que la ley le pide en cada país.** Los requisitos regulatorios de su industria viven
   en los paquetes de país, a verificar con contador o abogado local.

No es un filtro de menús del ERP, ni una opción de configuración. Hoy `organizations.industry` se
guarda y solo lo lee el SII de Chile. Tampoco es una copia del núcleo con otro nombre.

## 2. El marco

| Pieza | Qué decide | Dónde | Control | Estado |
|---|---|---|---|---|
| Definición como código | Los módulos de plataforma sobre los que corre cada producto y las capacidades compartidas sin las que no puede estar disponible | `control-plane/catalog/product-definitions.ts` | `product-catalog.spec.ts` | ✅ V1 |
| Ciclo de vida | `planned`, `preview`, `ga` o `retired`; un vertical en `ga` debe tener todas sus capacidades disponibles | `control_plane.products` | El arranque (`ProductCatalogService`) y su prueba | ✅ V1 |
| Capacidades compartidas | Qué existe, qué es parcial y qué falta, con su módulo dueño y su evidencia | `control-plane/catalog/shared-capabilities.ts` | La matriz de §4, generada y comprobada en CI (`verify:architecture-docs`) | ✅ V1 (el registro; las capacidades, por construir) |
| Licencia | Suscripción por organización y producto; habilitación por empresa; capacidades por sucursal | `control_plane.subscriptions`, `product_enablements` (`SubscriptionsService`); `branch_capabilities` cuando Retail las use | `verify:tenancy-migration`, `subscriptions.spec.ts` | ✅ V2 (las capacidades por sucursal, con Retail) |
| Puerta del servidor | Cada controlador declara a qué producto sirve, o que es de la plataforma. El guard responde 403 a la empresa que no tiene ese producto habilitado | `@ProductScope` y su guard | Una puerta que exige la declaración; una prueba de 403 por producto | 1.4c |
| Experiencia | Una aplicación por producto, con su navegación, su vocabulario y sus tableros | `apps/<producto>`; textos en `vertical.<código>.*` | `i18n:verify`, `verify:advertised-products` | Fases 3 a 6 |
| Requisitos por país | Lo que la ley de cada país exige a esa industria | `markets/<cc>` | `verify:country-neutrality` | Fases 3 a 6 |

## 3. Reglas

1. **Una capacidad, un dueño.** Lo que un vertical necesita y otro también —lotes, una agenda,
   órdenes de trabajo— se construye una vez, en el módulo que la registra en §4, y el vertical la
   consume por su contrato. Si un vertical construye dentro de sí algo que la matriz atribuye a otro
   módulo, la revisión lo rechaza.
2. **El vertical arriba del grafo.** Cada vertical es un módulo de `module-boundaries.config.mjs`
   (`retail`, `food`, …). Depende de los módulos compartidos que su definición nombra, y ninguno de
   ellos depende de él.
3. **El mismo aislamiento.** Las tablas de un vertical llevan `organization_id` y la política
   `tenant_isolation`, y se clasifican como todas (`verify:rls`). Los datos especialmente protegidos
   añaden lo que exige §6, nunca menos.
4. **Nada se anuncia ni se vende antes de existir.** Un vertical aparece solo si está desplegado,
   habilitado y disponible (innegociable 8). No pasa a `ga` mientras le falte una capacidad
   requerida (innegociable 10): lo impide el arranque, no la memoria de alguien.
5. **El país es un paquete.** Una regla de un vertical que cambia con el país (el cargo por servicio
   de un restaurante, el registro de huéspedes, el libro de sustancias controladas) vive en
   `markets/<cc>`, no en el módulo del vertical. Se verifica con contador o abogado local antes de
   declararla.
6. **El vocabulario se traduce, no se bifurca.** Una pantalla compartida habla el idioma de la
   industria por su espacio de textos (paciente, huésped, inquilino, comensal), no por una copia de
   la pantalla. La persona detrás de cada uno es un tercero con un rol (§4, «Terceros con rol»).

## 4. Capacidades compartidas

| Capacidad | Qué es | Lo que hay hoy | Lo que falta |
|---|---|---|---|
| Punto de venta | Venta en mostrador con su comprobante fiscal y su asiento | `pos`, la aplicación `apps/pos` y su contabilización (`pos-posting.service.ts`) | — |
| Sesiones de caja | Apertura, arqueo, cierre y la diferencia contabilizada | El turno con fondo inicial, efectivo esperado y diferencia explicada (`pos-shift.entity.ts`) | El asiento de la diferencia; el arqueo por denominación |
| Venta sin conexión | Vender, cobrar y emitir con numeración reservada por caja; sincronizar con reglas explícitas | El POS muestra si está en línea | Todo: almacén local, numeración reservada, cola, conflictos, contingencia fiscal |
| Dispositivos de tienda | Impresora, balanza, cajón, pantalla del cliente, lector | La impresora del POS y el escritorio Electron | Balanza y etiquetas con peso (PLU), cajón, pantalla del cliente |
| Promociones | Reglas con vigencia, prioridad y exclusividad: descuentos, combos, cupones, precios por volumen | Listas de precios | Todo el motor de promociones y su asiento |
| Listas de precios | Precio por cliente, moneda y vigencia | `price-lists` | — |
| Facturación electrónica | El documento fiscal de cada régimen por el outbox | `einvoicing` y los constructores de `markets/<cc>` | La transmisión y la certificación son del país ([07](07-localizacion.md)) |
| Facturación recurrente | Contratos que facturan con un calendario, con indexación y depósitos | Asientos recurrentes en contabilidad | Contratos y facturas recurrentes |
| Portal del cliente | El cliente ve sus casos y sus facturas | `customer-portal.controller.ts` | — |
| Terceros con rol | Paciente, huésped, inquilino, conductor: un tercero con su rol y sus datos propios | Clientes, proveedores y empleados por separado | El modelo de tercero con roles |
| Lotes, series y caducidad | Saldos y movimientos por lote o serie, FEFO, retiro de lotes, trazabilidad hacia atrás y hacia adelante | `products.tracking_method` dice LOT o SERIAL_NUMBER, y ningún saldo ni movimiento los registra | Todo el modelo |
| Almacenes y ubicaciones | Almacenes, ubicaciones, movimientos y costo de importación | `supply-chain` | — |
| Listas de materiales | Listas de materiales y órdenes de producción | `manufacturing`: listas, órdenes y centros de trabajo | Que la orden consuma existencias y contabilice su costo |
| Planificación (MRP) | Necesidades de materiales y capacidad | — | Todo |
| Control de calidad | Inspecciones, muestras, no conformidades y cuarentena | — | Todo |
| Agenda y reservas | Citas y reservas de recursos con capacidad y calendario (un médico, una habitación, una bahía de taller, una mesa) | — | Todo |
| Órdenes de trabajo | Una orden con tareas, mano de obra y repuestos, y su estado | Casos de servicio al cliente, que son tickets | Todo |
| Activos operativos | Flota, maquinaria e inmuebles en operación: medidores, ubicación, mantenimiento | El registro contable de activos fijos | La operación del activo |
| Costeo por proyecto | Proyectos, tareas y horas con su costo | `projects`: tareas y partes de horas | El costo acumulado por proyecto |
| Movilidad en campo | Una aplicación móvil que trabaja sin conexión para vendedores, conductores y cuadrillas | — | Todo |
| Protección de datos sensibles | Cifrado por campo con llaves del tenant, auditoría de cada lectura, acceso de emergencia registrado | La RLS por empresa | Todo |

La matriz siguiente se genera desde el código (`npm run architecture:vertical-matrix -- --write`) y el
CI comprueba que coincide. Es la misma declaración con la que el arranque decide si un vertical puede
estar disponible.

<!-- matriz-verticales:inicio -->
| Capacidad | Dueño | Estado | Ret | Tra | Foo | Fac | Bui | Est | Sta | Log | Aut | Hea | Agr | Pha |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Punto de venta | `ventas` | ✅ | ● |  | ● |  |  |  | ● |  |  |  |  | ● |
| Sesiones de caja | `ventas` | ◐ | ● |  | ● |  |  |  |  |  |  |  |  | ● |
| Venta sin conexión | `ventas` | — | ● |  | ● |  |  |  |  |  |  |  |  | ● |
| Dispositivos de tienda | `ventas` | ◐ | ● |  | ● |  |  |  |  |  |  |  |  | ● |
| Promociones | `ventas` | — | ● | ● |  |  |  |  |  |  |  |  |  |  |
| Listas de precios | `ventas` | ✅ | ● | ● |  |  |  |  |  |  |  |  |  |  |
| Facturación electrónica | `ventas` | ✅ | ● | ● | ● |  | ● | ● | ● | ● | ● | ● |  | ● |
| Facturación recurrente | `ventas` | — |  |  |  |  |  | ● |  |  |  |  |  |  |
| Portal del cliente | `ventas` | ✅ |  |  |  |  |  | ● | ● |  | ● | ● |  |  |
| Terceros con rol | `ventas` | — |  |  |  |  |  | ● | ● |  |  | ● |  |  |
| Lotes, series y caducidad | `inventario` | — | ● | ● | ● | ● |  |  |  |  | ● | ● | ● | ● |
| Almacenes y ubicaciones | `inventario` | ✅ | ● | ● |  | ● | ● |  |  | ● |  |  | ● |  |
| Listas de materiales | `inventario` | ◐ |  |  | ● | ● |  |  |  |  |  |  |  |  |
| Planificación (MRP) | `inventario` | — |  |  |  | ● |  |  |  |  |  |  |  |  |
| Control de calidad | `inventario` | — |  |  |  | ● |  |  |  |  |  |  |  | ● |
| Agenda y reservas | `configuracion` | — |  |  | ● |  |  | ● | ● | ● | ● | ● |  |  |
| Órdenes de trabajo | `configuracion` | — |  |  |  |  |  | ● |  |  | ● |  |  |  |
| Activos operativos | `contabilidad` | ◐ |  |  |  | ● | ● |  |  | ● |  |  | ● |  |
| Costeo por proyecto | `configuracion` | ◐ |  |  |  |  | ● |  |  |  |  |  | ● |  |
| Movilidad en campo | `ventas` | — |  | ● |  |  |  |  |  | ● |  |  | ● |  |
| Protección de datos sensibles | `plataforma` | — |  |  |  |  |  |  |  |  |  | ● |  | ● |

✅ disponible · ◐ parcial · — falta · ● la requiere para estar disponible en general

| Producto | Requiere | ✅ | ◐ | — | Lo que le falta para estar disponible |
|---|:-:|:-:|:-:|:-:|---|
| Retail | 9 | 4 | 2 | 3 | Sesiones de caja, Venta sin conexión, Dispositivos de tienda, Promociones, Lotes, series y caducidad |
| Trade | 6 | 3 | 0 | 3 | Promociones, Lotes, series y caducidad, Movilidad en campo |
| Food | 8 | 2 | 3 | 3 | Sesiones de caja, Venta sin conexión, Dispositivos de tienda, Listas de materiales, Lotes, series y caducidad, Agenda y reservas |
| Factory | 6 | 1 | 2 | 3 | Listas de materiales, Planificación (MRP), Control de calidad, Lotes, series y caducidad, Activos operativos |
| Build | 4 | 2 | 2 | 0 | Costeo por proyecto, Activos operativos |
| Estate | 6 | 2 | 0 | 4 | Facturación recurrente, Órdenes de trabajo, Agenda y reservas, Terceros con rol |
| Stay | 5 | 3 | 0 | 2 | Agenda y reservas, Terceros con rol |
| Logistics | 5 | 2 | 1 | 2 | Activos operativos, Agenda y reservas, Movilidad en campo |
| Auto | 5 | 2 | 0 | 3 | Órdenes de trabajo, Agenda y reservas, Lotes, series y caducidad |
| Health | 6 | 2 | 0 | 4 | Agenda y reservas, Terceros con rol, Lotes, series y caducidad, Protección de datos sensibles |
| Agro | 5 | 1 | 2 | 2 | Lotes, series y caducidad, Costeo por proyecto, Activos operativos, Movilidad en campo |
| Pharma | 8 | 2 | 2 | 4 | Lotes, series y caducidad, Sesiones de caja, Venta sin conexión, Dispositivos de tienda, Control de calidad, Protección de datos sensibles |
<!-- matriz-verticales:fin -->

De lo que falta, lotes, series y caducidad es lo que más verticales necesitan, Retail entre ellos.
Por eso es la primera capacidad que se construye después de la licencia y la puerta (§8).

## 5. Los doce

| Producto | Para quién | Su dominio | Superficies | Lo regulatorio (verificar con contador o abogado local) | Fase |
|---|---|---|---|---|---|
| **Retail** | Tiendas, supermercados y cadenas | Tiendas y cajas, venta en mostrador y devoluciones, promociones y fidelización, balanzas y PLU, mermas, reposición por sucursal | `retail.`; POS de escritorio sin conexión; pantalla del cliente | El comprobante fiscal y su contingencia (en República Dominicana, el e-CF de la DGII); las devoluciones según la protección al consumidor | 3 |
| **Trade** | Distribuidores y mayoristas | Rutas, preventa y autoventa, vendedores y comisiones, crédito comercial, consignación, precios por volumen | `trade.`; aplicación del vendedor sin conexión | Los documentos de transporte de mercancía donde la ley los pide; retenciones | 4 |
| **Food** | Restaurantes, cafeterías y cocinas oscuras | Salones y mesas, comandas, pantalla de cocina, menú con modificadores, recetas y su costo, mermas, delivery y agregadores, propinas | `food.`; POS; pantalla de cocina; tabletas | El cargo por servicio y las propinas (en República Dominicana, la propina legal del 10 %); las normas sanitarias | 5 |
| **Factory** | Manufactura discreta y por procesos | Planificación, rutas de producción, consumo y declaración de producción, calidad, costo de lo que está en proceso, mantenimiento de planta | `factory.`; terminales de planta | — | 6 |
| **Build** | Constructoras y contratistas | Obras, presupuesto por partidas y análisis de precios unitarios, certificaciones de avance, subcontratos, retención de garantía, materiales y equipos en obra | `build.`; móvil de obra | La retención de garantía; los impuestos y permisos de la construcción | 6 |
| **Estate** | Administradoras de inmuebles, propietarios y condominios | Inmuebles y unidades, contratos de alquiler, cobro recurrente con indexación, depósitos, mantenimiento, cuotas de condominio, comisiones de corretaje | `estate.`; portal del inquilino | La ley de alquileres y depósitos; la NIIF 16 del arrendador | 6 |
| **Stay** | Hoteles, apartahoteles y hostales | Habitaciones y tipos, tarifas y disponibilidad, reservas y canales, entrada y salida, cuenta del huésped, limpieza; restaurante y bar por Food o el POS | `stay.`; recepción; móvil de limpieza | Los impuestos turísticos; el registro de huéspedes ante la autoridad | 6 |
| **Logistics** | Transportistas, operadores logísticos y mensajería | Envíos y órdenes de transporte, rutas y despacho, flota y conductores, prueba de entrega, tarifas de flete, almacén de terceros | `logistics.`; aplicación del conductor sin conexión | Los documentos de transporte (p. ej., el complemento Carta Porte en México o la guía de remisión electrónica en Perú) | 6 |
| **Auto** | Talleres, concesionarios y casas de repuestos | Vehículos por VIN, citas, órdenes de reparación con mano de obra y repuestos, presupuestos, garantías, venta de vehículos | `auto.`; portal del cliente | Las garantías al consumidor; la matrícula y el traspaso | 6 |
| **Health** | Clínicas, consultorios y laboratorios | Pacientes, citas, historia clínica, órdenes y resultados, consentimientos, facturación a aseguradoras (en República Dominicana, las ARS), farmacia interna | `health.`; portal del paciente | HIPAA cuando aplique, con BAA ([ADR-0023](adr/0023-programa-de-cumplimiento.md)); la privacidad de los datos de salud y la conservación de la historia clínica de cada país | 6 |
| **Agro** | Productores, agroexportadoras y cooperativas | Fincas y parcelas, campañas y cosechas, aplicaciones de insumos con su lote, labores y jornales, maquinaria, certificaciones (p. ej., GlobalG.A.P.), ganado | `agro.`; aplicación de campo sin conexión | El registro de agroquímicos; la trazabilidad que exige la exportación | 6 |
| **Pharma** | Farmacias, cadenas y distribuidoras | Registro sanitario por producto, lotes y caducidad obligatorios, sustancias controladas con su libro, recetas, retiros de lotes, cadena de frío, serialización (p. ej., GS1) | `pharma.`; POS de farmacia | La autoridad sanitaria de cada país; las sustancias controladas; la receta como dato de salud | 6 |

## 6. Datos, seguridad y cumplimiento

- **Aislamiento.** Igual que todo: RLS forzada, `virtex_app` sin `BYPASSRLS` y clasificación en
  `tenant-table-classification.ts` ([02 §3](02-tenencia-y-datos.md)).
- **Datos de salud** (Health, y Pharma por las recetas). Son una categoría especial: el artículo 9
  del GDPR, PHI en HIPAA y lo que diga la ley de cada país. Antes de que estos productos estén
  disponibles debe existir la capacidad «Protección de datos sensibles»:
  - cifrado por campo con llaves del tenant (KMS, [06](06-infraestructura-y-operacion.md));
  - auditoría de cada lectura;
  - acceso de emergencia con justificación registrada;
  - minimización en la analítica y en la IA ([ADR-0018](adr/0018-datos-analitica-e-ia.md)).

  Lo exige la puerta de `ga`, que no deja pasar a ninguno de los dos sin ella.
- **Pagos con tarjeta** (Retail, Food, Stay, Pharma). Ningún dato de tarjeta pasa por VIRTEX. El
  terminal o el proveedor lo tokeniza, y el alcance PCI DSS queda en ellos.
- **Trazabilidad regulada** (Pharma, Food, Agro). El retiro de un lote debe encontrar, en minutos,
  a quién se vendió y de qué compra vino. Es un criterio de aceptación de «Lotes, series y
  caducidad», no del vertical.

## 7. La experiencia

Rige [ADR-0014](adr/0014-aplicaciones-por-vertical.md): una aplicación por producto, con la
biblioteca de diseño común. Cada vertical aporta:

- su navegación y sus flujos, con la densidad que pide su trabajo (la caja de Retail, la cocina de
  Food, la recepción de Stay);
- su vocabulario: el espacio de textos `vertical.<código>.*`, para que las pantallas compartidas
  digan «paciente», «huésped» o «inquilino» donde el ERP dice «cliente»;
- sus tableros e informes, sobre los informes comunes;
- plantillas de arranque por industria y país: categorías, artículos tipo, impuestos y cuentas
  sugeridas sobre el plan de cuentas del mercado.

## 8. Secuencia

El orden sigue a [ADR-0019](adr/0019-mercado-y-producto-iniciales.md): Retail, Trade, Food y luego el
resto. Dentro de cada paso, primero lo que comparten varios.

| Paso | Entregable | Depende de | Criterio de aceptación |
|---|---|---|---|
| **V1** | Este diseño y los doce en el catálogo | — | ✅ Los doce en `control_plane.products`; capacidades y requisitos declarados; matriz generada y comprobada en CI; el arranque niega `ga` a un vertical con capacidades faltantes (prueba) |
| **V2** | Licencia por producto (1.4b) | 1.1 | ✅ Suscripción por organización y producto, y habilitación por empresa, con los derechos de cada empresa idénticos antes y después (`verify:tenancy-migration`). Una suscripción del proveedor es un contrato, y un cliente del proveedor paga por una sola organización |
| **V3** | La puerta del servidor (1.4c) | V2 | Cada controlador declara su producto o que es de la plataforma; una puerta lo exige; prueba de 403 por producto |
| **V4** | Lotes, series y caducidad | — | Saldos y movimientos por lote y serie; FEFO; retiro con trazabilidad hacia atrás y hacia adelante; conciliado con el mayor; probado contra PostgreSQL y como `virtex_app` |
| **V5** | Promociones | — | Reglas con vigencia, prioridad y exclusividad; el precio de cada línea se explica; el descuento se contabiliza bien |
| **V6** | Sesiones de caja completas | — | La diferencia del arqueo se contabiliza; un cajero no ve lo de otro |
| **V7** | Módulo `retail` | V3 | El POS y la caja pasan de `ventas` a `retail`, con `@ProductScope('retail')` |
| **V8** | Venta sin conexión | V6, V7 | Vender, cobrar en efectivo y emitir con la numeración reservada de la caja; sincronizar sin perder ni duplicar; contingencia fiscal **verificada con contador local** |
| **V9** | La aplicación `retail.` | 1.2, 1.3, V7 | Su propio cliente OIDC; aparece en el lanzador del Workspace solo para quien la tiene habilitada |

Con V9 y los criterios de la fase 3 ([12](12-hoja-de-ruta.md)) Retail pasa a `ga`. Siguen Trade
(fase 4) y Food (fase 5).

Para la fase 6, este plan **propone** un orden por reutilización. Cada producto construye sobre lo
que dejó el anterior:

1. Pharma: lotes y POS.
2. Factory: listas de materiales y calidad.
3. Auto: órdenes de trabajo y agenda.
4. Health: agenda, terceros y protección de datos sensibles.
5. Stay: agenda y POS.
6. Estate: facturación recurrente.
7. Build: costeo por proyecto.
8. Logistics: activos operativos y movilidad.
9. Agro: lotes, costeo y movilidad.

El orden lo fija el responsable del producto; ADR-0019 solo fija los tres primeros.

## 9. Cómo se verifica

| Qué | Control |
|---|---|
| Cada producto del catálogo está definido, en orden, sobre módulos que la puerta de fronteras conoce, y cada vertical requiere capacidades registradas | `control-plane/catalog/product-catalog.spec.ts` |
| Cada capacidad tiene un dueño conocido, y la evidencia de lo que existe apunta a archivos que existen | Ídem |
| Un vertical en `ga` con una capacidad faltante impide el arranque en producción | Ídem, contra PostgreSQL; `ProductCatalogService` en cada arranque |
| La matriz de §4 dice lo mismo que el código | `verify:architecture-docs` (`architecture:vertical-matrix -- --check`) |
| El servidor niega lo no habilitado | Prueba de 403 por producto (V3) |
| Cada vertical cumple su fase | Los criterios de aceptación de [12](12-hoja-de-ruta.md) |
