# Evaluación de la propuesta «VIRTEX Enterprise Business Platform» frente al código

Fecha: 2026-11-29 · Rama `ccr-f710ff5b-8ijix4` en `9e6c92b3` (PR #175).

> Las decisiones que tomaste sobre esta evaluación quedaron como línea base oficial en
> [`docs/arquitectura/`](../arquitectura/README.md) (Architecture Master Plan v1.0, 29-11-2026).
> Este documento se conserva como la evaluación de partida.

Compara las dos propuestas que compartiste —la plataforma modular multiindustria, multinacional y
multiempresa, y la identidad central con SSO y subdominios por producto— con lo que el código
tiene hoy, y deja el avance de la tarea en curso (el cierre de la auditoría 2026-11-07).

**Criterio.** Cada elemento que la propuesta enumera se marca **Existe** (funciona y tiene pruebas),
**Parcial** (hay una base y falta parte de lo que pide) o **No existe**. El porcentaje de cada capa es
(Existe + ½ · Parcial) / elementos. Mide cobertura, no calidad: lo que «existe» puede tener hallazgos
abiertos de la auditoría, que se indican.

---

## Parte A — Avance de la tarea en curso: cierre de la auditoría 2026-11-07

### A.1 Global

De 413 identificadores (`docs/auditorias/2026-11-07-…/10-verificacion-de-cierre.md`, regenerado en
`9e6c92b3`): 109 resueltos, 15 parciales, 263 pendientes, 10 informativos y 16 que no son hallazgo.
Sobre los **387 accionables**: **28,2 % resuelto**, 3,9 % parcial, 68,0 % pendiente; con los
parciales a la mitad, **30,1 %**.

| Severidad | Accionables | Resueltos | Parciales | Pendientes | % resuelto |
|---|---|---|---|---|---|
| Crítica | 13 | 13 | 0 | 0 | **100 %** |
| Alta | 116 | 48 | 11 | 57 | 41,4 % |
| Media | 172 | 38 | 3 | 131 | 22,1 % |
| Baja | 70 | 9 | 0 | 61 | 12,9 % |
| Sin severidad | 16 | 1 | 1 | 14 | 6,3 % |
| **Total** | **387** | **109** | **15** | **263** | **28,2 %** |

Volumen de la rama: 122 commits sobre `main`, 2.143 archivos (+125.263 / −27.261 líneas).

### A.2 Bloque en curso: activos fijos (FINB-11..17)

FINB-11, 12, 13, 14, 15 y 17 están resueltos; FINB-16 es parcial. El bloque va en 6 de 7 (85,7 %);
con FINB-16 a su avance real, **96,8 %**.

FINB-16 pide nueve capacidades; siete están hechas y verificadas en vivo:

| Capacidad | Estado | Commits |
|---|---|---|
| Categorías por empresa | ✅ | 216ca1a0, 9b6d3336 |
| Libro fiscal por activo e informe fiscal | ✅ | 9b6d3336 |
| Mejoras (NIC 16.13) | ✅ | cfd599c8, 1c34183d |
| Deterioro y su reversión (NIC 36) | ✅ | cfd599c8, 1c34183d |
| Revaluación (NIC 16.31-42) | ✅ | 146e6d3c, 23e7d270 |
| Baja parcial (NIC 16.67-72) | ✅ | 1ac98871 |
| Traslados entre sucursales y registro a una fecha | ✅ | 1ac98871 |
| Moneda del activo (NIC 21.23(b)) | ❌ AF-5d | — |
| Venta por factura con e-CF e ITBIS | ❌ AF-5d | — |

FINB-16 va en **78 %** (7 de 9). Último estado verificado (AF-5c, `1ac98871`): API 368 suites /
4.682 pruebas; cliente 255 / 1.427; `verify:fixed-assets` 92/92 como dueño y como `virtex_app`;
puertas en verde, compilación AOT, sin deriva de esquema, migración revertida y reaplicada.

### A.3 La última tarea (AF-5d): análisis hecho, implementación al 0 %

Lo que encontré al estudiarla:

- La factura de venta contabiliza los ingresos en bloque —«Ingresos por ventas» y «por servicios»
  (`invoices/services/invoice-posting.service.ts`)— y sus líneas no llevan cuenta. Vender un activo
  con una factura llevaría su precio a ingresos ordinarios, que la NIC 16.68 prohíbe.
- **Venta por factura.** La línea de la factura dice qué activo vende; al emitirse, su base neta va a
  una cuenta puente por rol («Venta de activos fijos por liquidar») en lugar de a ingresos, y el
  impuesto y el e-CF siguen el camino de cualquier venta de bienes (el tipo de e-CF y el ITBIS de la
  venta de un activo: verificar con contador local). La baja —total o parcial— consume esa línea:
  su producto es la base neta en moneda funcional y su asiento debita la cuenta puente, que queda en
  cero; su saldo es el control de lo facturado sin dar de baja. La factura no se anula ni se acredita
  mientras la baja exista.
- **Moneda del activo.** Moneda, importe y tasa de la transacción guardados con el activo y con cada
  mejora; el costo en moneda funcional a la tasa histórica, que no se reexpresa (NIC 21.23(b));
  tomados de la factura del proveedor cuando se capitaliza desde una en divisa.

### A.4 Lo que queda de la auditoría

Pendientes por familia (263): nómina NOM 28 · inventario INV 23 + INVT 5 · plataforma PLT-* 38 y
PLTB 10 · frontend FE-* 32 · compras CMP 16 · tesorería TES 16 · BI e IA 16 · identidad y acceso IAM 14 ·
ventas FAC-* 15 · finanzas FINB 9 y FIN-* 7 · flujos cruzados XF 9 · patrones SP 9 · localización
LOC 6, I18N 3, GEO 2, MP 2 · otros 4. Y 15 parciales.

Orden de trabajo: AF-5d → presupuestos (FINB-22..25) → intercompañía (FINB-41..45) → resto de FINB →
altas pendientes (57) y parciales (11) → medias (131) → bajas (61).

Una parte de lo pendiente es ya trabajo de la propuesta: IAM (14) es la identidad, PLT-OBS y OBS la
observabilidad, PLT-AUD la auditoría, PLT-STO el almacenamiento, PLT-SRCH la búsqueda.

---

## Parte B — La propuesta frente al código

### B.1 Resumen

| Capa o tema de la propuesta | Cobertura | Lo esencial |
|---|---|---|
| 1. Plataforma (organizaciones, servicios, operación) | **70 %** | Fuerte en inquilinos, permisos, suscripción y auditoría; faltan webhooks, claves de API, copias de seguridad y operación |
| 2. Capacidades empresariales compartidas | **90 %** (con 137 hallazgos abiertos en ellas) | Faltan lotes, series y caducidad en inventario |
| 3. Productos verticales | **0 %** como productos; bloques base para 4 | No hay producto, navegación ni terminología por industria |
| 4. Localizaciones | **56 %** (de los 8 países que la propuesta nombra) | 19 paquetes `markets/<cc>` con una estructura; profundidad desigual; ninguno certificado ante su autoridad |
| 5. Infraestructura global | **21 %** | Solo CI; sin IaC, regiones, celdas ni recuperación probada |
| 6. Sistema de módulos y marketplace | **50 %** | Marketplace de extensiones real; falta el catálogo de módulos con licencias |
| 7. Núcleo financiero | **≈ 100 %** existe | Hallazgos FINB/FIN pendientes |
| 8. Stack | Distinto por decisión | NestJS + Angular en lugar de las opciones «a evaluar» |
| 9. Seguridad y cumplimiento | **57 %** | Aislamiento verificado; faltan llaves por inquilino, DR, SLO y programas (SOC 2) |
| Identidad central, SSO y subdominios | **53 %** | Una cuenta por persona, MFA y multiempresa sí; IdP propio, SSO entre productos y portal no |
| **Propuesta completa** | **≈ 55 %** | Media simple de las nueve filas medibles. Por esfuerzo, lo que falta pesa mucho más: los doce verticales están en 0 % y la infraestructura global en 21 % |

### B.2 Las cuatro dimensiones

| Dimensión | Estado | Evidencia |
|---|---|---|
| Plataforma | Existe en buena parte | `organizations`, `shared/tenancy` (FORCE RLS y rol `virtex_app`), `auth`, `saas`, `audit` |
| Producto vertical | **No existe** | `organizations.industry` se guarda y solo lo lee el SII de Chile (`GiroEmis`). El lanzador de aplicaciones enlaza seis subdominios que no existen (`app-launcher.component.ts`: shopfloor, store, wms, lunch, hr, crm — **hallazgo nuevo PLAT-01: fachada**) |
| Módulos | Parcial | ~60 contextos en `apps/backend/api/src/app`, contratos en `contracts/`, puerta `verify:boundaries`; la suscripción vende 11 funciones (`SAAS_FEATURE_KEYS`), no módulos |
| Localización | Existe (estructura) | `markets/<cc>` para 19 países y la puerta `verify:country-neutrality` (sin `if country == 'DO'` en código genérico) |

### B.3 Capa 1 — Plataforma

| Elemento | Estado | Evidencia / lo que falta |
|---|---|---|
| Organizaciones | Existe | `organizations` |
| Empresas legales | Parcial | Hoy cada empresa legal **es** un inquilino; no hay entidades legales dentro de una organización |
| Grupos empresariales | Parcial | `organization_subsidiaries` (matriz y filiales facturadas por la matriz) y consolidación; no hay una «cuenta de grupo» por encima |
| Multiempresa | Existe | `user_organizations` y cambio de empresa con `x-virtex-organization` (`active-tenant.guard.ts`) |
| Multisucursal | Existe | `branches` y acceso por sucursal |
| Usuarios | Existe | `users`, `user_security` |
| Equipos | **No existe** | — |
| Roles y permisos | Existe | RBAC con comodines (`util-auth`) y políticas ABAC (`IPolicy`); denegar por defecto |
| Jerarquías corporativas | Parcial | Matriz-filial; sin árbol de unidades |
| Invitaciones y acceso | Existe | `users/invite` con verificación reforzada (step-up) |
| Autenticación y autorización | Existe | Cookies HttpOnly, CSRF `__Host-`, MFA TOTP/SMS, bloqueo, revocación por versión de token |
| Suscripciones y facturación SaaS | Existe | `saas` (planes, cuotas, proveedor de pago simulado fuera de producción) |
| Planes y límites de uso | Existe | `plan-limit`, `usage-metric.repository.ts` |
| Configuración por organización | Existe | `organization_settings` |
| Notificaciones | Existe | `notifications`, `push-notifications`, `websockets`, `mail` |
| Auditoría | Existe | `audit_logs` (hallazgos PLT-AUD abiertos) |
| Gestión documental | Existe | `documents` |
| API pública | Parcial | REST con OpenAPI (`main.ts`); sin claves ni clientes OAuth para integradores, sin portal |
| Webhooks | **No existe** | La tabla `webhook_subscriptions` está en el esquema base y ningún servicio la usa |
| Integraciones | Parcial | Pagos, correo entrante, servidor MCP con OAuth y PKCE (`ai/mcp`) |
| Feature flags | Parcial | Por plan (`feature-flag.guard.ts`); sin banderas de despliegue gradual |
| Administración de inquilinos | Parcial | Permisos y roles de plataforma (`platform:`); sin consola de operación |
| Aprovisionamiento | Existe | Alta por mercado (`registration.service.ts`) |
| Copias de seguridad | **No existe** | Ni tareas ni restauración probada en el repositorio |
| Monitoreo | Parcial | `metrics` (prom-client); sin trazas OpenTelemetry ni alertas |
| Registro de actividad | Existe | Auditoría y la actividad de `overview` |
| Administración de infraestructura | **No existe** | — |
| Versiones y despliegues | Parcial | CI (`ci.yml`, `codeql.yml`, `desktop-release.yml`); sin CD ni IaC |

28 elementos: 15 existen, 9 parciales, 4 no existen → **70 %**.

### B.4 Capa 2 — Capacidades empresariales compartidas

| Capacidad | Estado | Pendiente de la auditoría |
|---|---|---|
| Finanzas y contabilidad | Existe | FINB 9, FIN-* 7 |
| Inventario y almacenes | Parcial | **Sin lotes, series ni caducidad** (ninguna tabla); sin reservas. INV 23, INVT 5 |
| Compras y proveedores | Existe | CMP 16 |
| Ventas | Existe | FAC-* 15 |
| CRM | Existe | `leads`, `opportunities`, clientes, cobros, casos |
| Recursos humanos y nómina | Existe | Motores de nómina por mercado. NOM 28 |
| Documentos y contratos | Existe | `documents`, `legal` |
| Pagos y tesorería | Existe | TES 16 |
| Analítica y reportes | Existe | `analytical-reporting`, `bi`, `dashboard`. IA 16 |
| Manufactura y proyectos (comunes a varios verticales) | Parcial | `manufacturing` (listas de materiales, órdenes, centros de trabajo), `projects`. MFG 1, PRJ 1 |

10 capacidades: 8 existen y 2 son parciales → **90 %**.

### B.5 Capa 3 — Productos verticales

Ninguno de los doce existe como producto (dashboard, navegación, terminología, flujos y reportes
propios). Hay bloques sobre los que construir cuatro:

| Producto | Base existente | Lo que falta, como mínimo |
|---|---|---|
| Retail | POS (`apps/pos`), inventario, listas de precios | Experiencia de tienda, códigos de barras y balanzas, mermas, promociones |
| Trade | Inventario, compras, ventas, listas de precios, WMS | Experiencia de distribuidor, rutas de venta, consignación |
| Factory | Listas de materiales, órdenes de producción, centros de trabajo | Planificación (MRP), control de calidad, costeo de producción en proceso |
| Build | Proyectos | Presupuesto por partidas, certificaciones de avance, subcontratos |
| Food, Stay, Estate, Logistics, Auto, Health, Agro, Pharma | — | Todo el dominio (mesas y cocina; habitaciones y reservas; inmuebles y contratos; envíos y flota; órdenes de taller; pacientes y citas; fincas y cosechas; lotes, caducidad y controlados) |

Lotes, series y caducidad son condición previa de Pharma, Food y parte de Retail, y conviene que
vivan en el inventario compartido (capa 2), como la propuesta pide.

### B.6 Capa 4 — Localizaciones

Diecinueve paquetes con la misma estructura (`markets/<cc>`: impuestos, documentos, e-factura,
identidad, pagos, nómina, compras, declaraciones, perfil y plan de cuentas): AR, BO, BR, CL, CO, CR,
DO, EC, GT, HN, MX, NI, PA, PE, PY, SV, US, UY, VE.

| País | Estado |
|---|---|
| República Dominicana | El más profundo: e-CF por el outbox, 606/607/608, ITBIS, retenciones, nómina, categorías DGII |
| México, Colombia, Perú, Chile, Argentina, Brasil, Ecuador | Constructores de CFDI, DIAN, SUNAT, SII, AFIP, NF-e y SRI, con notas de débito; declaraciones de MX; ajuste por inflación en AR y VE |
| Estados Unidos | Impuesto sobre ventas por nexo (sin registro, sin impuesto) |
| UY, PY, BO, VE, PA, CR, GT, SV, HN, NI | Estructura y vocabulario; faltan determinación de impuestos, e-factura, retenciones y nómina (MP-01) |

De los ocho países que la propuesta nombra (DO, MX, CO, BR, CL, AR, US, PE), uno está completo en
lo implementable aquí y siete son parciales → **56 %**. **Ninguno está certificado ante su autoridad**: la transmisión está apagada (`EXTERNAL_EFFECTS=none`)
y la homologación exige credenciales, certificados y pruebas con cada autoridad, que este entorno
no tiene. Todo lo regulatorio: verificar con contador o abogado local.

### B.7 Capa 5 — Infraestructura global

| Elemento | Estado |
|---|---|
| Regiones cloud y residencia de datos | No existe |
| Celdas de despliegue (stamps) y plano de control | No existe |
| Infraestructura como código (Terraform) | No existe |
| Contenedores | Parcial (`docker-compose.test.yml`, `apps/ai-engine/Dockerfile`) |
| CI | Existe (GitHub Actions) |
| Observabilidad (OpenTelemetry) | No existe |
| Copias y recuperación ante desastres | No existe |

7 elementos: 1 existe, 1 parcial y 5 no existen → **21 %**.

Hoy el producto se despliega en **un origen**: la API y el cliente bajo el mismo host y el POS en
`/pos/` (`docs/DEPLOYMENT.md` §4). Es la base correcta para la sesión actual y obliga a diseñar la
identidad central antes de separar productos por subdominio.

### B.8 Sistema de módulos y marketplace (sección 6)

| Elemento | Estado | Evidencia |
|---|---|---|
| Catálogo de módulos con dependencias | No existe | `module-graph.spec.ts` vigila dependencias del backend, no un catálogo de producto |
| Licencias por módulo | No existe | Se licencian 11 funciones (`plan-features.contract.ts`) |
| Permisos por módulo | Existe | Espacios de nombres (`fixed_assets:*`) |
| Eventos publicados y consumidos | Parcial | `contracts/business-events`, outbox |
| Entidades propias por módulo | Existe | Contextos acotados |
| APIs por módulo | Existe | Controladores por contexto |
| Planes compatibles | Parcial | Funciones por plan |
| Localizaciones requeridas | Parcial | Capacidades por mercado (`market-capabilities.spec.ts`) |
| Versión y compatibilidad | No existe | — |
| Marketplace de terceros | Parcial | `extensions`: admisión (SBOM, OPA, SAST, SCA), firma, sandbox `isolated-vm`, consentimiento por inquilino y medición (`docs/extensions.md`); sin portal ni SDK públicos |

10 elementos → **50 %**.

### B.9 Núcleo financiero (sección 7)

Existe todo lo que la sección enumera: mayor de doble partida, plan por jurisdicción, CxC, CxP,
bancos y conciliación, tesorería, impuestos, períodos, asientos y diarios, multimoneda, diferencias
cambiarias, consolidación, cierres y auditoría; asientos bloqueados tras contabilizar con reversión
formal, idempotencia por clave y bloqueos de concurrencia. Lo que queda es calidad: los hallazgos
FINB y FIN-* pendientes.

### B.10 Stack (sección 8)

| Área | Hoy | Propuesta («a evaluar») | Recomendación |
|---|---|---|---|
| Frontend | Angular (standalone, signals) | React + Next.js | **Mantener** |
| Backend | NestJS (TypeScript) | Java/Kotlin + Spring o .NET | **Mantener** |
| Base transaccional | PostgreSQL con FORCE RLS | PostgreSQL | Igual |
| Caché | Redis | Redis | Igual |
| Mensajería | Colas BullMQ sobre Redis y outbox | Kafka o equivalente | Suficiente hasta que la escala pida otra cosa |
| Búsqueda | PostgreSQL | OpenSearch | Evaluar con datos de carga |
| Analítica | Vistas materializadas | Lakehouse/warehouse | Fase posterior |
| Archivos | Estrategia S3 (`storage`) | Object storage | Igual |
| Infraestructura, contenedores, IaC | — | Cloud, Kubernetes, Terraform | Por hacer |
| Observabilidad | prom-client | OpenTelemetry | Por hacer |

La propuesta misma dice que ninguna combinación de tecnologías garantiza la calidad y que hay que
evitar la proliferación. Cambiar de lenguaje o de framework sería reescribir lo verificado (4.682
pruebas de API, 1.427 de cliente, verificadores en vivo) sin ganar una capacidad. **Es una decisión
tuya; la recomendación es mantener el stack.**

### B.11 Seguridad y cumplimiento (sección 9)

| Elemento | Estado |
|---|---|
| Aislamiento por inquilino en varias capas | Existe: FORCE RLS, rol de aplicación sin privilegios, `verify:rls` y `verify:rls-runtime` |
| Mínimo privilegio | Parcial: denegar por defecto en el guard; sin modelo Zero Trust completo |
| Cifrado en reposo | Parcial: campos sensibles cifrados (cuentas bancarias); sin llaves por inquilino ni KMS |
| Auditoría de operaciones sensibles | Existe (con hallazgos PLT-AUD) |
| Acceso de soporte controlado y auditado | Existe: suplantación con autor original registrado |
| Copias, restauración probada, SLO/SLA, respuesta a incidentes | No existe |
| Programas de cumplimiento (SOC 2, HIPAA para Health, GDPR) | No existe: son procesos de la organización que el código apoya con controles, no los sustituye |

7 elementos: 3 existen, 2 parciales y 2 no existen → **57 %**.

### B.12 Identidad central, SSO y subdominios

| Elemento | Estado | Evidencia / lo que falta |
|---|---|---|
| Una cuenta por persona | Existe | `users` y membresías por empresa |
| Login centralizado (`auth.`) | No existe | El login vive en el mismo origen que cada aplicación |
| Proveedor de identidad propio con OIDC | No existe | Virtex es **cliente** OIDC (Google, Microsoft y el IdP de cada empresa, con PKCE y `state`); el único servidor OAuth es el de MCP |
| SSO entre productos | No existe | Solo el POS comparte la sesión, porque vive en `/pos/` del mismo origen |
| MFA centralizado | Existe | TOTP, SMS, códigos de respaldo, step-up |
| Revocación centralizada de sesiones | Existe | Versión de token, cierre forzado |
| Portal (`app.`): organizaciones, aplicaciones, administración | Parcial | Usuarios, roles, sucursales, suscripción y seguridad están dentro del ERP; el lanzador tiene enlaces muertos (PLAT-01) |
| Subdominios por producto | No existe | — |
| `api.`, `developers.`, `docs.`, `status.` | No existe | La API va bajo `/api/v1` del mismo origen |
| Cambiar de organización sin cerrar sesión | Existe | `x-virtex-organization` |
| Autorización por organización, sucursal, producto y recurso | Parcial | Organización, sucursal y políticas por recurso sí; producto no |
| Autenticación, autorización y suscripción separadas | Existe | Sesión, permisos y funciones del plan son piezas distintas |
| Cookies sin compartir entre subdominios | Existe | Cookies de host y CSRF `__Host-`, como pide la propuesta |
| OIDC con `state`, `nonce` y PKCE | Existe (como cliente) | `oidc-provider.service.ts`, `oauth-state.service.ts` |
| SSO empresarial por inquilino | Parcial | OIDC sí; SAML reservado (`identity-provider.entity.ts`) |
| Aplicaciones móviles con flujos nativos | No existe | POS web y escritorio Electron |

16 elementos → **53 %**.

---

## Parte C — Cómo se ejecutaría la propuesta

Las restricciones vigentes condicionan el orden: solo desarrollo, datos `QA-`, sin efectos
externos, sin secretos y **sin microservicios**. La propuesta es compatible con ellas en su primera
etapa: pide un monolito modular que pueda distribuirse después, no microservicios desde el primer
día. Varios subdominios pueden servirse desde un solo despliegue.

| Fase | Contenido | Depende de |
|---|---|---|
| P0 | Terminar la auditoría al 100 % (incluye IAM, PLT-OBS, PLT-AUD) | — |
| P1a | Modelo de cuenta/organización por encima de la empresa: empresas legales y equipos; la RLS sigue por empresa | P0 |
| P1b | Proveedor de identidad OIDC propio en `auth.` (código + PKCE, discovery, JWKS, rotación de refresh, logout global); cada producto como cliente con su sesión de host; SSO entre productos | P1a |
| P1c | Portal `app.`: organizaciones, productos contratados, usuarios, roles, suscripción, seguridad; lanzador real (cierra PLAT-01) | P1b |
| P1d | Catálogo declarativo de productos y módulos (dependencias, permisos, eventos, entidades, APIs, planes, localizaciones, versión) y licencias por módulo, exigidas en servidor y cliente | P1a |
| P1e | API pública: clientes OAuth y claves por organización con alcances, webhooks salientes (outbox, firma HMAC, reintentos), portal de desarrolladores | P1b |
| P1f | Banderas de despliegue, OpenTelemetry, copias y restauración verificadas, runbooks | — |
| P2 | Inventario con lotes, series, caducidad y reservas; productos Retail, Trade y Food | P1d |
| P3 | Factory, Build, Estate, Logistics, Auto, Stay, Pharma, Agro, Health | P2 |
| P4 | Profundidad y certificación de localizaciones | Credenciales y homologación con cada autoridad |
| P5 | Infraestructura como código, regiones, celdas y plano de control | Cuentas cloud |
| P6 | Marketplace público, SDK y socios | P1e |

**Decisiones que te tocan:**

1. **Stack.** Mantener NestJS + Angular (recomendado) o migrar a las opciones «a evaluar».
2. **Modelo de inquilino.** Añadir la organización por encima de las empresas (recomendado, sin
   reescribir la RLS) o convertir la organización en el inquilino.
3. **Microservicios.** Extraer más adelante Identity, Billing o Notifications exige levantar la
   restricción vigente.
4. **Efectos externos.** Regiones, celdas, Terraform aplicado, certificaciones fiscales y
   programas como SOC 2 se pueden escribir y preparar aquí, pero aplicarlos requiere cuentas,
   credenciales y procesos fuera de este entorno.
5. **Orden de verticales y países.** La propuesta sugiere Retail, Trade y Food primero; conviene
   validarlo comercialmente.
