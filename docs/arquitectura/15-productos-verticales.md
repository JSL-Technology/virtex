# 15 · Productos verticales

Decisión: [ADR-0025](adr/0025-marco-de-producto-vertical.md). Capa 3 de la propuesta: los productos
que dan a cada industria su operación completa sobre la plataforma (capa 1) y las capacidades de
negocio compartidas (capa 2). Son trece:
- los doce de la propuesta: Retail, Trade, Food, Factory, Build, Estate, Stay, Logistics, Auto,
  Health, Agro y Pharma;
- VIRTEX Accounting, para firmas contables ([ADR-0029](adr/0029-virtex-accounting.md)). Relacionados: [ADR-0014](adr/0014-aplicaciones-por-vertical.md)
(una aplicación por vertical), [ADR-0027](adr/0027-prioridad-de-los-verticales.md) (la prioridad: Retail,
Farmacia, Restaurantes y Real Estate),
[02 §6](02-tenencia-y-datos.md) (licencias), [03](03-dominios-y-contextos.md) (módulos),
[07](07-localizacion.md) (países), [08](08-aplicaciones-y-experiencia.md) (aplicaciones) y
[12](12-hoja-de-ruta.md) (fases 3 a 7).

**Estado (30-11-2026).** [ADR-0025](adr/0025-marco-de-producto-vertical.md) está aceptado sin
modificaciones como principio arquitectónico oficial. Ninguno de los trece existe todavía como producto: no hay aplicación,
navegación, terminología ni flujos propios de una industria (`docs/plataforma/01-evaluacion-de-la-propuesta.md`,
B.5). Lo que sí existe desde la entrega V1:

- los trece en el catálogo (`PRODUCT_CODES`, `control_plane.products`): Retail en `preview`, los
  demás en `planned`;
- lo que cada uno necesita, declarado en el código (`PRODUCT_DEFINITIONS`), y el estado de cada
  capacidad compartida (`SHARED_CAPABILITIES`);
- la regla que impide venderlos antes de tiempo: el arranque se niega a servir un vertical en `ga`
  mientras le falte una capacidad que requiere.
- la prioridad ([ADR-0027](adr/0027-prioridad-de-los-verticales.md)): Retail, Pharma, Food y Estate,
  en ese orden, y Accounting después ([ADR-0029](adr/0029-virtex-accounting.md)). Los otros ocho (Trade, Factory, Build, Stay, Logistics, Auto, Health y Agro) quedan
  en `planned` como placeholders, sin trabajo ni fecha.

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
| Puerta del servidor | Cada controlador declara el módulo de plataforma al que pertenece, o los productos a los que sirve. Pasa la empresa con un producto en servicio que corre sobre ese módulo; si no, 403 nombrando el producto. Una empresa que el plano de control no deja servir (suspendida, cerrada, en mudanza, en otra celda) recibe su motivo | `@InModule`, `@ForProducts`, `ProductAccessGuard`, `CompanyPlacementGuard` | `verify:product-scope` (los 133 controladores); la matriz producto × módulo de `product-access.guard.spec.ts`; `verify:control-plane-access` por HTTP, como dueño y como `virtex_app` | ✅ V3 |
| Experiencia | Una aplicación por producto, con su navegación, su vocabulario y sus tableros | `apps/<producto>`; textos en `vertical.<código>.*` | `i18n:verify`, `verify:advertised-products` | Fases 3 a 7 |
| Requisitos por país | Lo que la ley de cada país exige a esa industria | `markets/<cc>` | `verify:country-neutrality` | Fases 3 a 7 |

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
| Sesiones de caja | Apertura, arqueo, cierre y la diferencia contabilizada | El turno con fondo inicial, efectivo esperado y diferencia explicada (`pos-shift.entity.ts`); la diferencia se contabiliza al cerrar, y por encima del umbral de la empresa la acepta un supervisor (`pos-posting.service.ts`, INV-03) | El arqueo por denominación |
| Venta sin conexión | Vender, cobrar y emitir con numeración reservada por caja; sincronizar con reglas explícitas | El POS muestra si está en línea | Todo: almacén local, numeración reservada, cola, conflictos, contingencia fiscal |
| Dispositivos de tienda | Impresora, balanza, cajón, pantalla del cliente, lector | La impresora del POS y el escritorio Electron | Balanza y etiquetas con peso (PLU), cajón, pantalla del cliente |
| Promociones | Reglas con vigencia, prioridad y exclusividad: descuentos, combos, cupones, precios por volumen | Listas de precios; el descuento manual en caja, por línea o al ticket, dentro del límite del cajero o concedido por un supervisor, contabilizado en descuentos en ventas y llevado al ticket, a la nota de crédito y al e-CF (`till-discounts.ts`, INV-04) | El motor de reglas: vigencia, prioridad, exclusividad, combos, cupones y precios por volumen |
| Listas de precios | Precio por cliente, moneda y vigencia | `price-lists` | — |
| Facturación electrónica | El documento fiscal de cada régimen por el outbox | `einvoicing` y los constructores de `markets/<cc>` | La transmisión y la certificación son del país ([07](07-localizacion.md)) |
| Facturación recurrente | Contratos que facturan con un calendario, con indexación y depósitos | Asientos recurrentes en contabilidad | Contratos y facturas recurrentes |
| Portal del cliente | El cliente ve sus casos y sus facturas | `customer-portal.controller.ts` | — |
| Terceros con rol | Paciente, huésped, inquilino, conductor: un tercero con su rol y sus datos propios | Clientes, proveedores y empleados por separado | El modelo de tercero con roles |
| Lotes, series y caducidad | Saldos y movimientos por lote o serie, FEFO, retiro de lotes, trazabilidad hacia atrás y hacia adelante | ✅ V4: `stock_lots`, `stock_lot_levels` y `stock_lot_events`; cada movimiento de un producto con seguimiento lleva su lote (`StockLotAllocation`, el único escritor sigue siendo `StockLedgerService.move`); FEFO, cuarentena, retiro y corrección de fechas con motivo; recepción, factura, nota de crédito, ajuste, transferencia, caja, factura de proveedor, devoluciones, producción y saldo inicial nombran o reciben sus lotes; pantallas Lotes y series y la ficha de trazabilidad del lote | Lotes de producción en pantalla (no hay pantalla de manufactura: V15) |
| Almacenes y ubicaciones | Almacenes, ubicaciones, movimientos y costo de importación | Existencias por almacén con su kárdex, conteos y transferencias (`supply-chain`, `stock-ledger.service.ts`); reservas para cotizaciones aceptadas y las facturas en que se convierten, que ninguna otra venta puede tomar, y la caja que vende lo libre del almacén de su terminal (`stock-reservations.service.ts`, INV-07) | Las ubicaciones dentro del almacén y el costo de importación prorrateado a la mercancía (INV-23) |
| Listas de materiales | Listas de materiales y órdenes de producción | `manufacturing`: listas con sus líneas en orden, centros de trabajo y órdenes que se liberan (copian la lista en la unidad de existencias de cada componente, convirtiendo la línea escrita en gramos, libras o en un empaque del componente: INV-14), reportan producción, se completan o se cancelan; cada reporte saca los componentes y entra el producto terminado a su costo, con su asiento (`production-stock.service.ts`, INV-20) | La pantalla; la producción en proceso y la entrega de materiales antes de reportar; el costo de ruta y de mano de obra; el consumo al vender (V15) |
| Planificación (MRP) | Necesidades de materiales y capacidad | — | Todo |
| Control de calidad | Inspecciones, muestras, no conformidades y cuarentena | — | Todo |
| Agenda y reservas | Citas y reservas de recursos con capacidad y calendario (un médico, una habitación, una bahía de taller, una mesa) | — | Todo |
| Órdenes de trabajo | Una orden con tareas, mano de obra y repuestos, y su estado | Casos de servicio al cliente, que son tickets | Todo |
| Activos operativos | Flota, maquinaria e inmuebles en operación: medidores, ubicación, mantenimiento | El registro contable de activos fijos | La operación del activo |
| Costeo por proyecto | Proyectos, tareas y horas con su costo | `projects`: tareas y partes de horas | El costo acumulado por proyecto |
| Movilidad en campo | Una aplicación móvil que trabaja sin conexión para vendedores, conductores y cuadrillas | — | Todo |
| Protección de datos sensibles | Cifrado por campo con llaves del tenant, auditoría de cada lectura, acceso de emergencia registrado | La RLS por empresa | Todo |
| Acceso delegado | Un tercero, como una firma contable, actúa en la empresa de un cliente por una concesión explícita, acotada por módulo y acción, con vigencia, revocable, solo para los asignados y auditada en cada acceso | La pertenencia (`user_organizations`), que da todo o nada | Todo |
| Gestión documental | Expedientes por cliente y período, versiones, retención por tipo y país, solicitudes de documentos con seguimiento | Carpetas y archivos por empresa (`documents`), correo entrante (`inbound-mail`) | Versiones, retención y solicitudes |
| Firma electrónica | Firmar un contrato, una carta de compromiso o un informe con validez y evidencia | — | Todo |
| Revisión y aprobación | Preparar, revisar y aprobar por personas distintas como regla, con lista de comprobación y rastro | Políticas de aprobación (`workflows`) y el cierre de períodos | La segregación como regla, las listas y el rastro de cada revisión |
| Calendario de obligaciones | El vencimiento de cada obligación por mercado y por empresa, y el calendario que los reúne | Las presentaciones con su acuse (`fiscal_report_filings`) | Los vencimientos y el calendario |

La matriz siguiente se genera desde el código (`npm run architecture:vertical-matrix -- --write`) y el
CI comprueba que coincide. Es la misma declaración con la que el arranque decide si un vertical puede
estar disponible.

<!-- matriz-verticales:inicio -->
| Capacidad | Dueño | Estado | Ret | Tra | Foo | Fac | Bui | Est | Sta | Log | Aut | Hea | Agr | Pha | Acc |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Punto de venta | `ventas` | ✅ | ● |  | ● |  |  |  | ● |  |  |  |  | ● |  |
| Sesiones de caja | `ventas` | ✅ | ● |  | ● |  |  |  |  |  |  |  |  | ● |  |
| Venta sin conexión | `ventas` | — | ● |  | ● |  |  |  |  |  |  |  |  | ● |  |
| Dispositivos de tienda | `ventas` | ✅ | ● |  | ● |  |  |  |  |  |  |  |  | ● |  |
| Promociones | `ventas` | ◐ | ● | ● |  |  |  |  |  |  |  |  |  |  |  |
| Listas de precios | `ventas` | ✅ | ● | ● |  |  |  |  |  |  |  |  |  |  |  |
| Facturación electrónica | `ventas` | ✅ | ● | ● | ● |  | ● | ● | ● | ● | ● | ● |  | ● | ● |
| Facturación recurrente | `ventas` | — |  |  |  |  |  | ● |  |  |  |  |  |  | ● |
| Portal del cliente | `ventas` | ✅ |  |  |  |  |  | ● | ● |  | ● | ● |  |  | ● |
| Terceros con rol | `ventas` | — |  |  |  |  |  | ● | ● |  |  | ● |  |  |  |
| Lotes, series y caducidad | `inventario` | ✅ | ● | ● | ● | ● |  |  |  |  | ● | ● | ● | ● |  |
| Almacenes y ubicaciones | `inventario` | ◐ | ● | ● |  | ● | ● |  |  | ● |  |  | ● |  |  |
| Listas de materiales | `inventario` | ◐ |  |  | ● | ● |  |  |  |  |  |  |  |  |  |
| Planificación (MRP) | `inventario` | — |  |  |  | ● |  |  |  |  |  |  |  |  |  |
| Control de calidad | `inventario` | — |  |  |  | ● |  |  |  |  |  |  |  | ● |  |
| Agenda y reservas | `configuracion` | — |  |  | ● |  |  | ● | ● | ● | ● | ● |  |  |  |
| Órdenes de trabajo | `configuracion` | — |  |  |  |  |  | ● |  |  | ● |  |  |  |  |
| Activos operativos | `contabilidad` | ◐ |  |  |  | ● | ● |  |  | ● |  |  | ● |  |  |
| Costeo por proyecto | `configuracion` | ◐ |  |  |  |  | ● |  |  |  |  |  | ● |  | ● |
| Movilidad en campo | `ventas` | — |  | ● |  |  |  |  |  | ● |  |  | ● |  |  |
| Protección de datos sensibles | `plataforma` | — |  |  |  |  |  |  |  |  |  | ● |  | ● |  |
| Acceso delegado | `identidad` | — |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| Gestión documental | `configuracion` | ◐ |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| Firma electrónica | `plataforma` | — |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| Revisión y aprobación | `configuracion` | ◐ |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| Calendario de obligaciones | `ventas` | ◐ |  |  |  |  |  |  |  |  |  |  |  |  | ● |

✅ disponible · ◐ parcial · — falta · ● la requiere para estar disponible en general

| Producto | Requiere | ✅ | ◐ | — | Lo que le falta para estar disponible |
|---|:-:|:-:|:-:|:-:|---|
| Retail | 9 | 6 | 2 | 1 | Venta sin conexión, Promociones, Almacenes y ubicaciones |
| Trade | 6 | 3 | 2 | 1 | Promociones, Almacenes y ubicaciones, Movilidad en campo |
| Food | 8 | 5 | 1 | 2 | Venta sin conexión, Listas de materiales, Agenda y reservas |
| Factory | 6 | 1 | 3 | 2 | Listas de materiales, Planificación (MRP), Control de calidad, Almacenes y ubicaciones, Activos operativos |
| Build | 4 | 1 | 3 | 0 | Costeo por proyecto, Activos operativos, Almacenes y ubicaciones |
| Estate | 6 | 2 | 0 | 4 | Facturación recurrente, Órdenes de trabajo, Agenda y reservas, Terceros con rol |
| Stay | 5 | 3 | 0 | 2 | Agenda y reservas, Terceros con rol |
| Logistics | 5 | 1 | 2 | 2 | Almacenes y ubicaciones, Activos operativos, Agenda y reservas, Movilidad en campo |
| Auto | 5 | 3 | 0 | 2 | Órdenes de trabajo, Agenda y reservas |
| Health | 6 | 3 | 0 | 3 | Agenda y reservas, Terceros con rol, Protección de datos sensibles |
| Agro | 5 | 1 | 3 | 1 | Costeo por proyecto, Activos operativos, Movilidad en campo, Almacenes y ubicaciones |
| Pharma | 8 | 5 | 0 | 3 | Venta sin conexión, Control de calidad, Protección de datos sensibles |
| Accounting | 9 | 2 | 4 | 3 | Acceso delegado, Gestión documental, Firma electrónica, Revisión y aprobación, Calendario de obligaciones, Facturación recurrente, Costeo por proyecto |
<!-- matriz-verticales:fin -->

De lo que falta, lotes, series y caducidad es lo que más verticales necesitan, Retail entre ellos.
Por eso es la primera capacidad que se construye después de la licencia y la puerta (§8).

## 5. Los trece

| Producto | Para quién | Su dominio | Superficies | Lo regulatorio (verificar con contador o abogado local) | Fase |
|---|---|---|---|---|---|
| **Retail** | Tiendas, supermercados y cadenas | Tiendas y cajas, venta en mostrador y devoluciones, promociones y fidelización, balanzas y PLU, mermas, reposición por sucursal | `retail.`; POS de escritorio sin conexión; pantalla del cliente | El comprobante fiscal y su contingencia (en República Dominicana, el e-CF de la DGII); las devoluciones según la protección al consumidor | 3 |
| **Trade** | Distribuidores y mayoristas | Rutas, preventa y autoventa, vendedores y comisiones, crédito comercial, consignación, precios por volumen | `trade.`; aplicación del vendedor sin conexión | Los documentos de transporte de mercancía donde la ley los pide; retenciones | Placeholder |
| **Food** | Restaurantes, cafeterías y cocinas oscuras | Salones y mesas, comandas, pantalla de cocina, menú con modificadores, recetas y su costo, mermas, delivery y agregadores, propinas | `food.`; POS; pantalla de cocina; tabletas | El cargo por servicio y las propinas (en República Dominicana, la propina legal del 10 %); las normas sanitarias | 5 |
| **Factory** | Manufactura discreta y por procesos | Planificación, rutas de producción, consumo y declaración de producción, calidad, costo de lo que está en proceso, mantenimiento de planta | `factory.`; terminales de planta | — | Placeholder |
| **Build** | Constructoras y contratistas | Obras, presupuesto por partidas y análisis de precios unitarios, certificaciones de avance, subcontratos, retención de garantía, materiales y equipos en obra | `build.`; móvil de obra | La retención de garantía; los impuestos y permisos de la construcción | Placeholder |
| **Estate** | Administradoras de inmuebles, propietarios y condominios | Inmuebles y unidades, contratos de alquiler, cobro recurrente con indexación, depósitos, mantenimiento, cuotas de condominio, comisiones de corretaje | `estate.`; portal del inquilino | La ley de alquileres y depósitos; la NIIF 16 del arrendador | 6 |
| **Stay** | Hoteles, apartahoteles y hostales | Habitaciones y tipos, tarifas y disponibilidad, reservas y canales, entrada y salida, cuenta del huésped, limpieza; restaurante y bar por Food o el POS | `stay.`; recepción; móvil de limpieza | Los impuestos turísticos; el registro de huéspedes ante la autoridad | Placeholder |
| **Logistics** | Transportistas, operadores logísticos y mensajería | Envíos y órdenes de transporte, rutas y despacho, flota y conductores, prueba de entrega, tarifas de flete, almacén de terceros | `logistics.`; aplicación del conductor sin conexión | Los documentos de transporte (p. ej., el complemento Carta Porte en México o la guía de remisión electrónica en Perú) | Placeholder |
| **Auto** | Talleres, concesionarios y casas de repuestos | Vehículos por VIN, citas, órdenes de reparación con mano de obra y repuestos, presupuestos, garantías, venta de vehículos | `auto.`; portal del cliente | Las garantías al consumidor; la matrícula y el traspaso | Placeholder |
| **Health** | Clínicas, consultorios y laboratorios | Pacientes, citas, historia clínica, órdenes y resultados, consentimientos, facturación a aseguradoras (en República Dominicana, las ARS), farmacia interna | `health.`; portal del paciente | HIPAA cuando aplique, con BAA ([ADR-0023](adr/0023-programa-de-cumplimiento.md)); la privacidad de los datos de salud y la conservación de la historia clínica de cada país | Placeholder |
| **Agro** | Productores, agroexportadoras y cooperativas | Fincas y parcelas, campañas y cosechas, aplicaciones de insumos con su lote, labores y jornales, maquinaria, certificaciones (p. ej., GlobalG.A.P.), ganado | `agro.`; aplicación de campo sin conexión | El registro de agroquímicos; la trazabilidad que exige la exportación | Placeholder |
| **Pharma** | Farmacias, cadenas y distribuidoras | Registro sanitario por producto, lotes y caducidad obligatorios, sustancias controladas con su libro, recetas, retiros de lotes, cadena de frío, serialización (p. ej., GS1) | `pharma.`; POS de farmacia | La autoridad sanitaria de cada país; las sustancias controladas; la receta como dato de salud | 4 |
| **Accounting** | Firmas contables, despachos, outsourcing contable, asesoría fiscal, auditoría, consultoras y departamentos externos de contabilidad | La firma: prospectos, clientes y expedientes, contratos de servicio y cartas de compromiso, tareas recurrentes y vencimientos, horas, honorarios, equipo y rentabilidad. Sus clientes, por acceso delegado: contabilidad, impuestos, comprobantes, nómina, bancos, documentos, papeles de trabajo, revisión y portal | `accounting.`; portal del cliente de la firma | Las obligaciones de cada país, con la evidencia de su presentación (en República Dominicana, ITBIS, retenciones, ISR, anticipos, e-CF, los reportes de la DGII y la TSS); **verificar con especialistas fiscales locales** | 7 |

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
- **Acceso delegado** (Accounting, [ADR-0029](adr/0029-virtex-accounting.md)). Una firma nunca es
  miembro de las empresas de sus clientes, y administrar a un cliente nunca da acceso a otro. La
  concesión:
  - la otorga el cliente;
  - se acota por módulo y por acción;
  - tiene vigencia y se revoca en la petición siguiente;
  - vale solo para los miembros asignados.

  Cada acceso queda en el registro de auditoría de la empresa del cliente. La cartera multicliente
  es un modelo de lectura en el tenant de la firma, alimentado por eventos limitados al alcance
  concedido, nunca una consulta que cruce tenants.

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

El orden lo fijó el responsable del producto ([ADR-0027](adr/0027-prioridad-de-los-verticales.md)):
Retail, Pharma (farmacias), Food (restaurantes) y Estate (inmobiliario). Accounting (firmas
contables) va quinto ([ADR-0029](adr/0029-virtex-accounting.md)), hasta que el responsable del
producto fije su lugar.
- Dentro de cada fase va primero lo que comparten varios.
- Cada capacidad se construye completa, en su módulo dueño, para todos los que la requieren.
- Una capacidad que solo pide un placeholder espera.

| Paso | Entregable | Para | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| **V1** | Este diseño y los doce en el catálogo | Todos | — | ✅ Los doce en `control_plane.products`; capacidades y requisitos declarados; matriz generada y comprobada en CI; el arranque niega `ga` a un vertical con capacidades faltantes (prueba) |
| **V2** | Licencia por producto (1.4b) | Todos | 1.1 | ✅ Suscripción por organización y producto, y habilitación por empresa, con los derechos de cada empresa idénticos antes y después (`verify:tenancy-migration`). Una suscripción del proveedor es un contrato, y un cliente del proveedor paga por una sola organización |
| **V3** | La puerta del servidor (1.4c) | Todos | V2 | ✅ Cada controlador declara su módulo, o los productos a los que sirve, y `verify:product-scope` lo exige; 403 por producto en la matriz 13 × 11 y por HTTP; el tenant y el cliente suspendidos, cerrados o en mudanza se niegan con su motivo; la sesión y el lanzador lo dicen |
| | **Fase 3 — Retail** | | | |
| **V4** | Lotes, series y caducidad | Retail, Pharma, Food | — | ✅ Saldos y movimientos por lote y serie; FEFO; retiro con trazabilidad hacia atrás (proveedor, recepción) y hacia adelante (clientes con su contacto y la cantidad que tienen) en una pantalla; el valor de cada movimiento se reparte entre sus lotes sin perder un centavo, así que el mayor no cambia; `stock-lots.spec.ts` (PostgreSQL, 7: concurrencia de recepciones y de la última serie, reverso exacto, reparto del valor) y `verify:stock-lots` como dueño y como `virtex_app` en CI, con la conciliación lote = almacén = producto = suma de movimientos. La caja pide el número de serie de cada unidad |
| **V5** | Sesiones de caja completas | Retail, Pharma, Food | — | ✅ Arqueo por denominación al abrir y al cerrar: el catálogo de billetes y monedas por moneda (`cash-denominations.contract.ts`, compartido por el servidor y la caja) suma en centavos; el conteo queda en `pos_shift_cash_counts` (RLS, solo inserción para `virtex_app`) y debe sumar el total, o se rechaza; la empresa puede exigirlo. La diferencia se contabiliza (INV-03). Un cajero no ve lo de otro: el turno abierto de otro sin su dinero, ni su reporte, ni sus ventas (403). `verify:pos` como dueño y como `virtex_app` en CI |
| **V6** | Dispositivos de tienda | Retail, Pharma, Food | — | ✅ Impresora ESC/POS (serie, red por el escritorio o navegador), cajón por la impresora con cada cobro en efectivo y, sin venta, solo un supervisor con motivo registrado antes (`pos_drawer_openings`, solo inserción), balanza (lectura estable o nada) y etiquetas 20–29 por formato de la empresa con el PLU único del producto, lector con GS1 (serie del código, vencido rechazado en el mostrador), pantalla del cliente en la segunda pantalla. Protocolo en [dispositivos de tienda](dispositivos-de-tienda.md); probados con simuladores y `verify:pos` como `virtex_app` |
| **V6b** | Terminales de pago | Retail, Pharma, Food | V6 | Verifone, Ingenico y PAX detrás de un contrato común de controlador (venta, anulación, devolución, cierre de lote, estado); el cobro con tarjeta se confirma con la terminal antes de registrarse; nada de datos de tarjeta en la caja ni en el servidor (PCI: solo el comprobante enmascarado); simuladores por marca; certificación con el adquirente **verificar con el adquirente local** |
| **V7** | Promociones | Retail | — | Reglas con vigencia, prioridad y exclusividad; el precio de cada línea se explica; el descuento se contabiliza bien |
| **V8** | Módulo `retail` | Retail | V3 | El POS y la caja pasan de `ventas` a `retail`, un módulo de la puerta de fronteras, y sus rutas sirven solo a quien tiene Retail |
| **V9** | Venta sin conexión | Retail, Pharma, Food | V5, V8 | Vender, cobrar en efectivo y emitir con la numeración reservada de la caja; sincronizar sin perder ni duplicar; contingencia fiscal **verificada con contador local** |
| **V10** | La aplicación `retail.` | Retail | 1.2, 1.3, V8 | Su propio cliente OIDC; aparece en el lanzador solo para quien la tiene habilitada. Con los criterios de la fase 3 ([12](12-hoja-de-ruta.md)), Retail pasa a `ga` |
| | **Fase 4 — Pharma** | | | |
| **V11** | Protección de datos sensibles | Pharma (y Health) | — | Cifrado por campo con llaves del tenant, auditoría de cada lectura, acceso de emergencia registrado y minimización en la analítica y la IA (§6) |
| **V12** | Control de calidad | Pharma (y Factory) | V4 | Inspección al recibir; cuarentena y liberación de lotes; no conformidades; un lote en cuarentena no se vende |
| **V13** | Módulo `pharma` | Pharma | V4, V11, V12 | Registro sanitario por producto, recetas, sustancias controladas con su libro, retiros de lotes, cadena de frío y serialización. Lo de cada país vive en `markets/<cc>` y se **verifica con el regente farmacéutico y abogado local** |
| **V14** | La aplicación `pharma.` | Pharma | V9, V13 | El POS de farmacia y su lanzador. Con los criterios de la fase 4, Pharma pasa a `ga` |
| | **Fase 5 — Food** | | | |
| **V15** | Listas de materiales completas | Food (y Factory) | V4 | La receta consume existencias por lote al vender y contabiliza su costo; mermas; concilia con el mayor |
| **V16** | Agenda y reservas | Food, Estate (y Stay, Health, Auto) | — | Recursos con capacidad y calendario; ninguna reserva se solapa, probado en concurrencia |
| **V17** | Módulo `food` | Food | V15, V16 | Salones y mesas, comandas, pantalla de cocina, menú con modificadores, cuentas divididas, propinas y cargo por servicio (los de cada país en `markets/<cc>`), delivery |
| **V18** | La aplicación `food.` | Food | V9, V17 | Con los criterios de la fase 5, Food pasa a `ga` |
| | **Fase 6 — Estate** | | | |
| **V19** | Terceros con rol | Estate (y Stay, Health) | — | Un tercero con roles (inquilino, propietario, fiador) y sus datos propios, sin duplicar clientes ni proveedores |
| **V20** | Facturación recurrente | Estate | V19 | Contratos con calendario, indexación y depósitos; ningún período se factura dos veces ni se salta, probado con relojes simulados |
| **V21** | Órdenes de trabajo | Estate (y Auto) | — | Una orden con tareas, mano de obra y repuestos, sus estados y su costo |
| **V22** | Módulo `estate` | Estate | V16, V19, V20, V21 | Inmuebles y unidades, contratos de alquiler, depósitos, cuotas de condominio, comisiones de corretaje y liquidación al propietario; la NIIF 16 del arrendador **verificada con contador local** |
| **V23** | La aplicación `estate.` y el portal del inquilino | Estate | V22 | Con los criterios de la fase 6, Estate pasa a `ga` |
| | **Fase 7 — Accounting** ([ADR-0029](adr/0029-virtex-accounting.md)) | | | |
| **V24** | Acceso delegado | Accounting (y todo tercero que preste un servicio) | V3 | Concesión del cliente, acotada por módulo y acción, con vigencia; revocada, deja de valer en la petición siguiente; un miembro no asignado no entra; cada acceso auditado en la empresa del cliente; probado por HTTP como `virtex_app` |
| **V25** | Gestión documental completa | Accounting (y todos) | — | Versiones, retención por tipo y país, solicitud de un documento a un cliente con su seguimiento |
| **V26** | Revisión y aprobación | Accounting (y todos) | — | Preparar, revisar y aprobar por personas distintas, impuesto por el sistema; listas de comprobación; el rastro de cada revisión; los períodos cerrados bloqueados |
| **V27** | Calendario de obligaciones | Accounting (y todos) | — | El vencimiento de cada obligación por mercado y por empresa, República Dominicana primero, **verificado con contador local** |
| **V28** | Firma electrónica | Accounting (y todos) | — | Un contrato o un informe firmado con validez y evidencia, por un proveedor sustituible |
| **V29** | Módulo `practice` | Accounting | V20, V24 | La firma: prospectos y clientes (sobre `ventas`), contratos de servicio y cartas de compromiso, tareas recurrentes y horas facturables (sobre `projects`), honorarios fijos, por hora y por proyecto (sobre la facturación recurrente), la cartera multicliente por eventos, el equipo y su capacidad, la rentabilidad por cliente y servicio |
| **V30** | Papeles de trabajo | Accounting | V25, V26 | Planificación, programas, materialidad y riesgos, evidencias y hallazgos, revisión y aprobación, informes, cada cambio trazado |
| **V31** | La aplicación `accounting.` y el portal del cliente de la firma | Accounting | 1.2, 1.3, V29 | Con los criterios de la fase 7, Accounting pasa a `ga` |

Los otros ocho son placeholders: Trade, Factory, Build, Stay, Logistics, Auto, Health y Agro.
- Siguen en `planned`, con su definición y sus requisitos.
- Reciben hechas las capacidades que comparten con los cinco.
- Pasan a una fase cuando el responsable del producto lo decida.

## 9. Cómo se verifica

| Qué | Control |
|---|---|
| Cada producto del catálogo está definido, en orden, sobre módulos que la puerta de fronteras conoce, y cada vertical requiere capacidades registradas | `control-plane/catalog/product-catalog.spec.ts` |
| Cada capacidad tiene un dueño conocido, y la evidencia de lo que existe apunta a archivos que existen | Ídem |
| Un vertical en `ga` con una capacidad faltante impide el arranque en producción | Ídem, contra PostgreSQL; `ProductCatalogService` en cada arranque |
| La matriz de §4 dice lo mismo que el código | `verify:architecture-docs` (`architecture:vertical-matrix -- --check`) |
| El servidor niega lo no habilitado | `product-access.guard.spec.ts` (13 productos × 11 módulos), `verify:product-scope` y `verify:control-plane-access` (V3) |
| El cliente ofrece solo lo habilitado para la empresa de la ventana, y explica la que no se puede atender | `route-access.spec.ts`, `organization-route.guard.spec.ts`, `session-bootstrap.spec.ts`, `company-availability.spec.ts` y `company-unavailable.page.spec.ts` (1.4d) |
| Cada vertical cumple su fase | Los criterios de aceptación de [12](12-hoja-de-ruta.md) |
| El acceso delegado no da más que lo concedido | Un verificador por HTTP como `virtex_app` (V24): sin asignación no entra, revocado deja de valer, el alcance limita cada ruta, cada acceso queda auditado |
