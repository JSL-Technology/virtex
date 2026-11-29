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
| 1.4 | Catálogo de productos y módulos; licencias por organización, habilitación por empresa y capacidades por sucursal. **1.4a ✅** catálogo; **1.4b ✅** M4: la suscripción de la organización y la habilitación por empresa; siguen 1.4c (M5: el servidor niega), 1.4d y 1.4e | 1.1 | El servidor niega lo no licenciado (prueba de 403 por producto); el cliente lo oculta |
| 1.5 | API pública, clientes OAuth, claves con scopes, webhooks firmados, portal de desarrolladores básico | 1.2, 1.6 | Un integrador de prueba se autentica, lee con su scope y recibe un webhook firmado y verificable; ninguna llamada puede más que su scope |
| 1.6 | Arquitectura modular formalizada: metas por fase en `verify:boundaries`, reglas nuevas, outbox e inbox genéricos, puerto `MessageBus` | — | Metas de fin de fase 1 de [03 §5](03-dominios-y-contextos.md); eventos de negocio entregados al menos una vez, sin duplicar efectos |
| 1.7 | Observabilidad con OpenTelemetry | — | Una venta trazada desde el navegador hasta el asiento, el e-CF y el webhook con un mismo identificador |
| 1.8 | Copias, restauración y recuperación: IaC de una celda, procedimientos y ejercicio | Decisión del proveedor cloud para aplicarlo | `terraform validate` y políticas en CI; ejercicio de restauración medido en un entorno de pruebas |
| 1.9 | Programa de seguridad: ASVS nivel 2 mapeado, SAST, SCA, análisis de imágenes, SBOM | — | Las cuatro herramientas bloquean en CI con umbral; mapeo ASVS con evidencia por requisito |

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

## Fases 3 a 6 — Los productos verticales

El marco común, las capacidades compartidas que cada vertical requiere, su dominio y el orden en que
se construyen están en [15](15-productos-verticales.md) ([ADR-0025](adr/0025-marco-de-producto-vertical.md)).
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

## Fase 4 — VIRTEX Trade

Distribución, mayoristas, listas de precios, descuentos por volumen, crédito comercial, almacenes,
rutas de distribución y gestión de vendedores.

## Fase 5 — VIRTEX Food

Recetas, ingredientes, costos, comandas, cocina, mesas, delivery, integración con el POS y control
de desperdicios.

## Fase 6 — Los demás productos verticales

Factory, Build, Estate, Stay, Logistics, Auto, Health (con HIPAA si corresponde), Agro y Pharma, cada
uno con su dominio especializado sobre las capacidades compartidas. [15 §8](15-productos-verticales.md)
propone el orden por reutilización de capacidades (Pharma, Factory, Auto, Health, Stay, Estate, Build,
Logistics, Agro); lo fija el responsable del producto.

## Fase 7 — Escalamiento internacional y enterprise

Regiones adicionales, celdas y aislamiento dedicado (bridge y silo), certificaciones (SOC 2, ISO
27001/27017/27018), marketplace ampliado, analítica avanzada, operación global y extracción de
servicios cuando exista justificación medida.

## Trabajo en curso en paralelo

Desde el 2026-11-29 la prioridad es la de los productos verticales ([15 §8](15-productos-verticales.md)):
V1 (el diseño y los doce en el catálogo) y V2 (la licencia por producto, 1.4b) están hechos, y sigue V3,
la puerta del servidor (1.4c). La fase 0 continúa detrás: la venta de activos fijos por factura
(FINB-16, AF-5d-2), presupuestos (FINB-22..25), intercompañía (FINB-41..45, que se cruza con PLAT-02) y
el resto por severidad.

En cola: la normalización del catálogo en portugués a pt-BR ([ADR-0024](adr/0024-portugues-de-brasil.md)),
con la regla de `verify-catalogues` que impida el regreso de las formas de Portugal.
