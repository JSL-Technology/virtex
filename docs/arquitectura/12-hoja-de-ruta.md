# 12 · Hoja de ruta

Ocho fases, en este orden por dependencia arquitectónica. Investigar y diseñar la fase siguiente no
espera a que termine la anterior; **construir** sobre algo que la fase anterior aún no garantiza, sí.
Cada fase termina cuando se cumplen sus criterios de aceptación, con evidencia en el repositorio.

## Fase 0 — Cerrar la auditoría técnica

**Estado (29-11-2026)**: 387 hallazgos accionables de la auditoría 2026-11-07, clasificados por
severidad y familia en `10-verificacion-de-cierre.md`: 109 resueltos (28,2 %), 15 parciales, 263
pendientes. Las 13 críticas están resueltas.

| Entregable | Estado | Criterio de aceptación |
|---|---|---|
| Hallazgos críticos de seguridad e integridad | ✅ 13 de 13 | Resueltos con prueba y verificación viva como `virtex_app` |
| Bloqueos de los módulos financieros (FINB, FIN) | En curso: activos fijos 6 de 7 (FINB-16 parcial: venta por factura) | FINB y FIN sin pendientes de severidad alta |
| Hallazgos de severidad alta | 48 de 116 resueltos, 11 parciales | Ninguno pendiente sin riesgo residual aceptado por escrito |
| Medias y bajas | 38 de 172 y 9 de 70 | Resueltas, o aceptadas como riesgo residual con fecha |
| **PLAT-01** — el lanzador anuncia productos inexistentes | ✅ Lanzador y nombres eliminados; `verify:advertised-products` en CI | Ninguna aplicación anuncia un producto que no esté en el catálogo como desplegado y habilitado; puerta que impide URLs de producto codificadas |
| **PLAT-02** — operaciones de grupo bajo la RLS | ✅ `GroupScope`; consolidación, mapeo e intercompañía; `verify:group-operations` como dueño y como `virtex_app` | Consolidación e intercompañía probadas como `virtex_app` con un contexto multiempresa autorizado ([02 §4](02-tenencia-y-datos.md)) |
| **PLAT-03** — una pertenencia concedida no regía hasta que caducaba la caché | ✅ La caché de identidad se limpia al confirmarse la concesión | Quien crea una filial o acepta una invitación actúa en ella en la petición siguiente |
| **PLAT-04** — una referencia del proveedor de pago podía estar en empresas de clientes distintos: su webhook las actualizaba todas y su portal mostraba las facturas de uno a los otros | ✅ Con M4, una suscripción del proveedor factura un contrato (índice único) y un cliente del proveedor paga por una organización (comprobado al confirmar); el relleno no guarda las referencias compartidas y no cambia ningún derecho | `billing-state.integration.spec.ts` y `verify:tenancy-migration` como `virtex_app`; ninguna referencia sirve a dos clientes |
| Criterios de aceptación y riesgos residuales | Criterios en [09 §2](09-calidad-y-confiabilidad.md); matriz completa en [14](14-registro-de-riesgos.md), con la política de aceptación del 2026-11-29 | Ningún riesgo crítico aceptado; los altos, mitigados o aprobados expresamente; los medios y bajos, con controles, responsable y justificación |

## Fase 1 — Fundación de la plataforma

| # | Entregable | Depende de | Criterio de aceptación |
|---|---|---|---|
| 1.1 | Organization y Tenant (`control_plane`), migraciones M1 a M6. **M1–M3 ✅**: directorio, colocación, mudanza dentro de la celda, grupos en un tenant y `verify:tenancy-migration`; M4–M6 van con 1.4 | PLAT-02 | Prueba de diferencia de permisos en cero; políticas RLS idénticas; alta de empresas en los 19 mercados |
| 1.2 | Puerto de identidad e IdP central OIDC en `auth.` | Decisión del proveedor de identidad | SSO entre Workspace y Retail sin cookies compartidas; MFA y passkeys; revocación propagada; RFC 9700 |
| 1.3 | Portal Workspace (`app.`) | 1.1, 1.2, 1.4 | Organizaciones, empresas, productos, miembros, licencias, seguridad y facturación; lanzador desde el catálogo |
| 1.4 | Catálogo de productos y módulos; licencias por organización, habilitación por empresa y capacidades por sucursal. **1.4a ✅** catálogo; **1.4b ✅** M4: la suscripción de la organización y la habilitación por empresa; **1.4c ✅** M5: el servidor niega por producto y por estado del tenant y del cliente, la sesión y el lanzador lo dicen; **1.4d ✅** el cliente ofrece solo lo habilitado para la empresa de la ventana y explica la empresa que no se puede atender; sigue 1.4e (M6) | 1.1 | El servidor niega lo no licenciado (prueba de 403 por producto); el cliente lo oculta |
| 1.5 | API pública, clientes OAuth, claves con scopes, webhooks firmados, portal de desarrolladores básico | 1.2, 1.6 | Un integrador de prueba se autentica, lee con su scope y recibe un webhook firmado y verificable; ninguna llamada puede más que su scope |
| 1.6 | Arquitectura modular formalizada: metas por fase en `verify:boundaries`, reglas nuevas, outbox e inbox genéricos, puerto `MessageBus` | — | Metas de fin de fase 1 de [03 §5](03-dominios-y-contextos.md); eventos de negocio entregados al menos una vez, sin duplicar efectos |
| 1.7 | Observabilidad con OpenTelemetry | — | Una venta trazada desde el navegador hasta el asiento, el e-CF y el webhook con un mismo identificador |
| 1.8 | Copias, restauración y recuperación: IaC de una celda, procedimientos y ejercicio | Decisión del proveedor cloud para aplicarlo | `terraform validate` y políticas en CI; ejercicio de restauración medido en un entorno de pruebas |
| 1.9 | Programa de seguridad: ASVS nivel 2 mapeado, SAST, SCA, análisis de imágenes, SBOM. **SCA de npm y PyPI ✅** (`verify:dependency-advisories`: cada copia de `package-lock.json` y cada paquete de la imagen del motor de IA, ningún crítico ni aviso sin calificar, aceptaciones con justificación VEX, caducidad y consumidores, y ningún lockfile sin puerta; [05 §4.1](05-seguridad-y-cumplimiento.md)); siguen SAST con umbral, análisis de imágenes, SBOM del servidor y el mapeo ASVS | — | Las cuatro herramientas bloquean en CI con umbral; mapeo ASVS con evidencia por requisito |

## Fase 2 — Fundación internacional

| Entregable | Criterio de aceptación |
|---|---|
| Versión normativa por paquete y por documento | Cada documento registra la versión con que se calculó; un cambio de reglas no altera lo emitido |
| Registro de validación y de certificación por capacidad y país | La matriz de [07 §5](07-localizacion.md) muestra Validated y Certified desde ese registro |
| República Dominicana: IT-1, IR-17 e IR-3 | Generados desde los datos del período, conciliados con el mayor; **verificar con contador local** |
| República Dominicana: certificación del e-CF | Homologación aprobada por la DGII con el certificado del contribuyente (fuera de este entorno) |
| Modelo fiscal revisado para los países objetivo | Cada país con sus impuestos, retenciones y documentos modelados sin ramas en el núcleo |
| Framework de nómina por país | Motores por mercado más allá de DO, con sus tablas con vigencia |
| Calendarios, formatos y monedas | Feriados y calendarios fiscales por país; formatos por idioma y país |
| Idioma por país ([ADR-0028](adr/0028-idioma-por-pais.md)), adelantado por el responsable del producto | L1: la variante se aplica solo a empresas de su país, con registro de terminología, puerta en CI, selector que la muestra y una prueba por superficie. L2: es-DO completo. L3: las otras dieciséis variantes del español y es-US. L4: pt-BR ([ADR-0024](adr/0024-portugues-de-brasil.md)) y en-US. Revisión de una muestra por un hablante nativo de cada país |

## Fases 3 a 7 — Los productos verticales

El marco común, las capacidades compartidas que cada vertical requiere, su dominio y el orden en que
se construyen están en [15](15-productos-verticales.md) ([ADR-0025](adr/0025-marco-de-producto-vertical.md),
principio arquitectónico oficial). El responsable del producto fijó cuatro verticales, en este orden:
Retail, Farmacia, Restaurantes y Real Estate ([ADR-0027](adr/0027-prioridad-de-los-verticales.md)).
Después va VIRTEX Accounting, para firmas contables ([ADR-0029](adr/0029-virtex-accounting.md)).
Un vertical pasa a disponibilidad general solo con todas sus capacidades requeridas disponibles, y
el arranque lo comprueba. La secuencia empieza por lo que comparten: la licencia por producto (1.4b),
la puerta del servidor (1.4c) y lotes, series y caducidad ([15 §8](15-productos-verticales.md)).

## Fase 3 — VIRTEX Retail

POS sobre el producto Retail, inventario con **lotes, series y caducidad** (hoy no existen) y
reservas, compras, proveedores, clientes, caja, precios y **promociones** (hoy no existen),
perecederos (FEFO), sucursales, contabilidad integrada, e-CF dominicano, reportes y analítica, y
operación sin conexión con sincronización.

Criterios: piloto en República Dominicana con los SLO de [09 §3](09-calidad-y-confiabilidad.md)
medidos durante 30 días, ejercicio de restauración aprobado, prueba de carga con el volumen de una
cadena de tiendas, e-CF certificado y la localización dominicana en Validated.

## Fase 4 — VIRTEX Pharma (farmacias)

Farmacias, cadenas y distribuidoras: registro sanitario por producto, lotes y caducidad obligatorios
(FEFO), sustancias controladas con su libro, la receta como dato de salud protegido, retiros de
lotes, cadena de frío, serialización y un POS de farmacia que vende sin conexión.

Criterios:
- un retiro de lote encuentra en minutos a quién se vendió y de qué compra vino;
- los datos de salud tienen la protección de [15 §6](15-productos-verticales.md): cifrado por campo
  con llaves del tenant y auditoría de cada lectura;
- piloto en República Dominicana con los SLO de [09 §3](09-calidad-y-confiabilidad.md);
- lo regulatorio de cada país verificado con el regente farmacéutico y con abogado local.

## Fase 5 — VIRTEX Food (restaurantes)

Salones y mesas, comandas, pantalla de cocina, menú con modificadores y recetas que consumen
existencias por lote y contabilizan su costo. También mermas, reservas, cuentas divididas, propinas
y cargo por servicio, delivery e integración con el POS.

Criterios:
- el costo de cada plato vendido sale de su receta y concilia con el mayor;
- ninguna comanda se pierde sin conexión;
- piloto con los SLO de [09 §3](09-calidad-y-confiabilidad.md);
- la propina legal y el cargo por servicio de cada país verificados con contador local.

## Fase 6 — VIRTEX Estate (inmobiliario)

Inmuebles y unidades, contratos de alquiler con cobro recurrente, indexación y depósitos,
mantenimiento por órdenes de trabajo, cuotas de condominio, comisiones de corretaje, liquidación a
propietarios y portal del inquilino.

Criterios:
- ningún período se factura dos veces ni se salta, probado con relojes simulados;
- la liquidación al propietario concilia con el mayor;
- piloto;
- la NIIF 16 del arrendador y la ley de alquileres de cada país verificadas con contador y abogado
  local.

## Fase 7 — VIRTEX Accounting (firmas contables)

El ERP y la gestión de la práctica de una firma contable ([ADR-0029](adr/0029-virtex-accounting.md)).
- **La firma:** prospectos, clientes y expedientes, contratos de servicio y cartas de compromiso,
  tareas recurrentes y vencimientos, horas, honorarios, equipo, rentabilidad e indicadores.
- **Sus clientes, por acceso delegado:** contabilidad multiempresa, impuestos y declaraciones,
  comprobantes y e-CF, nómina, bancos, documentos, papeles de trabajo, revisión y portal del
  cliente.
- **La cartera multicliente:** el calendario fiscal consolidado y todo lo pendiente de todos los
  clientes, sin acceso automático a ninguno.

Criterios:
- el acceso delegado probado por HTTP como `virtex_app`:
  - sin asignación no se entra;
  - una concesión revocada deja de valer en la petición siguiente;
  - el alcance limita cada ruta;
  - cada acceso queda auditado en la empresa del cliente;
- preparar, revisar y aprobar los hacen siempre personas distintas;
- piloto con una firma en República Dominicana, con la evidencia de cada presentación;
- lo regulatorio **verificado con especialistas fiscales dominicanos**.

## Los demás verticales: placeholders

Trade, Factory, Build, Stay, Logistics, Auto, Health y Agro siguen en el catálogo como `planned`, con
su definición y sus requisitos en el código. No tienen trabajo ni fecha, y nunca se ofrecen. Una
capacidad que solo ellos piden espera. Pasan a una fase cuando el responsable del producto lo decida
([ADR-0027](adr/0027-prioridad-de-los-verticales.md)).

## Fase 8 — Escalamiento internacional y enterprise

Regiones adicionales, celdas y aislamiento dedicado (bridge y silo), certificaciones (SOC 2, ISO
27001/27017/27018), marketplace ampliado, analítica avanzada, operación global y extracción de
servicios cuando exista justificación medida.

## Trabajo en curso en paralelo

Desde el 2026-11-29 la prioridad es la de los productos verticales ([15 §8](15-productos-verticales.md)),
y desde el 2026-11-30 los cuatro de [ADR-0027](adr/0027-prioridad-de-los-verticales.md). V1 (el diseño
y los doce en el catálogo), V2 (la licencia por producto, 1.4b) y V3 (la puerta del servidor, 1.4c)
están hechos.

El orden de trabajo:
1. ✅ V3, la puerta del servidor (1.4c).
2. ✅ 1.4d, el cliente oculta lo no habilitado. Sigue 1.4e (M6), que cierra 1.4.
3. Idioma por país L1 y L2 (el mecanismo y es-DO, el mercado del piloto). L3 y L4 avanzan después en
   paralelo con los verticales.
4. V4 en adelante: las capacidades compartidas en el orden en que las piden Retail, Farmacia,
   Restaurantes y Real Estate, y después Accounting (V24 a V31).
5. En cola desde el 2026-12-27: VIRTEX API Platform ([ADR-0033](adr/0033-virtex-api-platform.md)) y VIRTEX
   Business Network ([ADR-0032](adr/0032-virtex-business-network.md)), juntas y en los pasos de su
   [plan de implantación](../plataforma/implantacion-conjunta-api-y-business-network.md): primero las bases
   comunes y el pedido de venta, después el núcleo de la API y la red, fase a fase. El padrón de contribuyentes
   ([ADR-0047](adr/0047-padron-de-contribuyentes-dgii.md)), del que depende la identidad de las empresas en
   la red, se trabaja aparte.
6. Plataforma documental completa ([ADR-0048](adr/0048-plataforma-documental.md), aceptada el 2026-12-28 por su
   [encargo](../plataforma/plataforma-documental/04-encargo-de-construccion.txt)), con los dos editores, la firma y la
   conservación. Sus [etapas 1 a 5](../plataforma/plataforma-documental/02-cambios-y-justificacion.md#cómo-quedan-las-etapas)
   son correcciones y van con las de las auditorías; las 6 a 10 siguen sin pausa. Todo va antes que los puntos
   anteriores. API Platform y Business Network usan sus etapas 2 y 4.

La fase 0 continúa detrás:
- la venta de activos fijos por factura (FINB-16, AF-5d-2);
- presupuestos (FINB-22..25);
- intercompañía (FINB-41..45, que se cruza con PLAT-02);
- el resto, por severidad.

La normalización del catálogo en portugués a pt-BR ([ADR-0024](adr/0024-portugues-de-brasil.md)) es la
entrega L4 del idioma por país ([ADR-0028](adr/0028-idioma-por-pais.md)).
