# 02 · Tenencia y datos

Decisión: [ADR-0005](adr/0005-modelo-de-tenencia.md). Este capítulo es su diseño: el modelo, cómo se
monta sobre el esquema actual sin tocar la RLS, las invariantes que lo hacen seguro y la migración.

## 1. El modelo

```mermaid
erDiagram
  SUBSCRIBER_ORGANIZATION ||--|{ TENANT : "tiene (normalmente uno)"
  SUBSCRIBER_ORGANIZATION ||--o{ ORGANIZATION_MEMBER : "administra"
  SUBSCRIBER_ORGANIZATION ||--o{ SUBSCRIPTION : "contrata"
  TENANT ||--|{ LEGAL_ENTITY : "aloja"
  TENANT }o--|| CELL : "vive en"
  LEGAL_ENTITY ||--o{ BRANCH : "opera en"
  LEGAL_ENTITY ||--o{ PRODUCT_ENABLEMENT : "recibe"
  SUBSCRIPTION ||--o{ PRODUCT_ENABLEMENT : "se reparte en"
  PERSON ||--o{ ORGANIZATION_MEMBER : "es"
  PERSON ||--o{ LEGAL_ENTITY_ACCESS : "entra a"
  LEGAL_ENTITY_ACCESS }o--|| LEGAL_ENTITY : ""
  LEGAL_ENTITY_ACCESS ||--o{ ROLE_ASSIGNMENT : "con"
  PERSON ||--o{ BRANCH_ACCESS : "limitado a"
```

| Concepto | Qué es | Ejemplos |
|---|---|---|
| Organization | Quien contrata VIRTEX | «Grupo Ramos», o una sola tienda |
| Tenant | Dónde y con qué aislamiento viven sus datos | El tenant único del grupo en la celda pool de la región del Caribe; un segundo tenant silo para la empresa que exige infraestructura dedicada |
| Legal Entity | Quien opera ante la ley | «Supermercados Ramos, S. R. L.» (RNC propio, libros propios) |
| Branch | Donde opera | La tienda de la Churchill, el almacén central |

Una organización normalmente tiene **un** tenant. Tiene más cuando lo exigen el aislamiento, la
residencia de datos o una infraestructura dedicada. Una empresa legal **no** es automáticamente un
tenant: multiplicaría la administración y complicaría la consolidación sin añadir seguridad, porque
la RLS ya aísla a cada empresa (§3).

## 2. Correspondencia con el esquema actual

Lo que existe se conserva con su nombre; lo nuevo vive en el esquema `control_plane` de la misma
base mientras VIRTEX sea un solo despliegue, y se muda al plano de control global cuando haya celdas
(ADR-0011). Esa separación lógica desde el primer día es lo que hace barata la mudanza.

| Concepto | Hoy | Destino |
|---|---|---|
| Organization | No existe. La suscripción vive en la empresa (`organizations.plan_id`, `subscription_status`, `external_customer_id`…) | `control_plane.subscriber_organizations` con sus miembros y suscripciones |
| Tenant | Implícito: cada empresa es su propio tenant (el código la llama *tenant*: `tenant-context.ts`, `tenant_exchange_rates`) | `control_plane.tenants` (celda, región, nivel de aislamiento, residencia) y `organizations.tenant_id` |
| Legal Entity | `organizations` (razón social, RNC, país, perfil fiscal, idioma de los libros) | La misma tabla, con el mismo nombre |
| Grupo empresarial | `organization_subsidiaries` (matriz, filial, participación, fecha de control) | Se conserva para la consolidación (NIIF 10). Las empresas de un grupo comparten organización y tenant |
| Branch | `branches`, `user_branch_access`, `user_organizations.default_branch_id` | Igual |
| Membresía | `user_organizations` mezcla «pertenece» y «puede entrar» | Tres niveles separados (§5) |

**Ninguna política RLS cambia.** Las 190 tablas protegidas siguen comparando `organization_id` con
`app.current_organization`; las 31 heredadas y las globales siguen clasificadas en
`shared/tenancy/tenant-table-classification.ts`, que ahora cubre todos los esquemas de la aplicación
(`APPLICATION_SCHEMAS`: `public` y `control_plane`). Una tabla en un esquema no declarado falla igual
que una sin clasificar, en el arranque y en `verify:rls`.

**Estado: M1–M3 hechos** (`ControlPlaneTenancy1789900000000`, módulo `control-plane`). Existen
`control_plane.cells` (hoy una celda pool, `primary`), `subscriber_organizations`, `tenants` y
`organization_members`, y toda empresa legal tiene su `tenant_id`. La suscripción sigue en la empresa
hasta M4.

## 3. Aislamiento: invariantes

| # | Invariante | Cómo se garantiza |
|---|---|---|
| T1 | Toda fila de negocio pertenece a una empresa legal, directamente (`organization_id`) o por su padre | Clasificación obligatoria de cada tabla; `verify:rls` falla la integración ante una tabla sin clasificar |
| T2 | La política filtra por empresa legal, que es más fina que el tenant: dos tenants quedan aislados por construcción | La política `tenant_isolation` no se modifica; prueba que compara el texto de todas las políticas antes y después de cada migración de tenencia |
| T3 | Cada empresa legal pertenece a exactamente un tenant, y no cambia de tenant por una edición | **Vigente.** `organizations.tenant_id NOT NULL` con clave foránea. Disparadores: uno coloca a la empresa creada sin tenant en uno propio, uno rechaza el cambio fuera del procedimiento de mudanza y fuera de su celda, y uno elimina el tenant y el cliente que una baja o una mudanza dejan vacíos (§8) |
| T4 | Cada petición opera en una sola empresa legal; su tenant es el de esa empresa | El guard de tenant activo resuelve la empresa (`active-tenant.guard.ts`) y, en el destino, comprueba que el tenant de la sesión coincide con el de la empresa |
| T5 | Una operación de grupo nunca amplía una política: recorre las empresas miembro una por una, cada una en su propio contexto RLS | **Vigente.** `GroupScope` (§4): `confine` limita toda operación de grupo al tenant de la empresa que la pide, con persona o sin ella; `authorize` exige además el permiso en cada miembro; `read` lee cada uno en su contexto |
| T6 | Pertenecer a una organización no da acceso a los datos de sus empresas | Tres niveles de membresía (§5); prueba de que un administrador de la organización sin acceso a una empresa lee cero filas de ella |
| T7 | El aislamiento se prueba como lo vive producción | Verificadores vivos y pruebas como `virtex_app`, que no tiene `BYPASSRLS`; nunca solo como dueño de la base |

## 4. Operaciones de grupo

Consolidar, eliminar operaciones intragrupo, comparar empresas o mover dinero entre ellas tocan
varias empresas legales. Son legítimas y deben ser explícitas:

1. **Alcance.** Solo empresas del mismo tenant y de la misma organización, y solo las que el usuario
   tiene derecho a ver con el permiso que la operación pide (por ejemplo `consolidation:run` en la
   matriz **y** lectura de estados financieros en cada filial). Un miembro de otro tenant se rechaza
   nombrándolo (`auth.group_member_other_tenant`), aunque la persona tenga todos los permisos allí.
2. **Ejecución.** Cada miembro se lee o escribe en su propio contexto (`runAsTenantJob(miembro)`),
   con la RLS intacta. El resultado se compone en memoria o en las tablas de la empresa que pidió la
   operación.
3. **Rastro.** La operación queda auditada con la lista de empresas alcanzadas.

**Hallazgo PLAT-02 (fase 0, resuelto).** La consolidación, el mapeo y los movimientos
intercompañía leían a las otras empresas desde el contexto de la que pedía la operación, y ninguna
política permite leer filas de otra empresa. Como dueño de la base todo funcionaba. Como
`virtex_app` la consolidación respondía «sin libro» y las eliminaciones no encontraban ninguna venta
intragrupo. Se reprodujo a través de la API.

La regla de esta sección está implementada en `shared/tenancy/group-scope.ts` (`GroupScope`):
- `authorize` resuelve a la persona en cada miembro como lo haría el cambio de empresa y exige allí
  el permiso de la operación;
- `read` lee cada miembro en su propio contexto;
- dentro de la transacción de quien llama se usa `actAsTenantWithin`.

La usan la consolidación (`reports:view_financial` en cada filial), el mapeo y la creación de
movimientos intercompañía (`intercompany:transact` en la empresa que los recibe).
`verify:group-operations` lo prueba como dueño y como `virtex_app`.

**Hallazgo PLAT-03 (resuelto).** Una pertenencia recién concedida no regía hasta que caducaba la
caché de identidad, 15 minutos: quien creaba una filial no podía entrar en ella. `MembershipService.grant`
limpia esa caché al confirmarse la transacción que la concede.

**Un grupo vive en un solo tenant** (`ControlPlaneService`):

- una filial se crea en el tenant de su matriz, si ese tenant admite empresas;
- vincular una empresa existente (`linkSubsidiary`) la muda al tenant del grupo junto con las que ella
  controla. Si venía de otro cliente, eso cambia el contrato por el que se le factura, así que hace
  falta administrar el contrato que deja (propietario o administrador de su organización), no solo la
  empresa (`organizations.subsidiary_contract_not_administered`);
- una empresa de otra celda no se muda con un `UPDATE`: se refiere a soporte para copiar sus datos
  (`organizations.subsidiary_in_another_cell`).

## 5. Membresía, acceso y permisos: tres cosas distintas

| Nivel | Pregunta que responde | Tabla |
|---|---|---|
| Miembro de la organización | ¿Quién administra el contrato, la facturación, los productos y los miembros? | `control_plane.organization_members` (papel: propietario, administrador, facturación, miembro) |
| Acceso a la empresa legal | ¿En qué empresas puede entrar esta persona? | `user_organizations` (con suspensión) |
| Permisos operativos | ¿Qué puede hacer dentro de esa empresa, en qué sucursales y en qué producto? | `user_roles` por empresa, `user_branch_access`, políticas ABAC; producto en el destino (ADR-0007) |

Nada de un nivel se infiere de otro. El propietario de la organización administra el contrato; si
además debe ver la contabilidad de una filial, se le da acceso a esa filial con un rol.

Hoy el primer nivel tiene dos fuentes:

- el alta registra como propietario (`OWNER`) a quien contrata la empresa, que crea su propia
  organización (`ControlPlaneService.recordFounder`);
- el relleno de M2 hizo propietarios a quienes administraban **todas** las empresas de cada grupo,
  con la pertenencia vigente.

`verify:tenancy-migration` prueba T6: hacer propietaria del grupo a una contadora de la matriz no
le añade un solo permiso en ninguna empresa.

## 6. Licencias

| Hoy | Destino |
|---|---|
| Plan por empresa (`organizations.plan_id`), 11 funciones vendibles (`SAAS_FEATURE_KEYS`), límites (`saas_plan_limits`), historial (`organization_subscription_history`) | La **organización** contrata productos (Retail, Trade, Food…) con un plan y límites; **habilita** cada producto para las empresas que quiera; cada **sucursal** recibe las capacidades que le corresponden (una caja de Retail, un almacén de Trade) |

Tablas de destino en `control_plane`: `products` (catálogo con estado de despliegue y
disponibilidad; ADR-0014), `subscriptions` (organización × producto × plan × vigencia × estado),
`product_enablements` (suscripción × empresa legal) y, para lo que se limita por sucursal,
`branch_capabilities`. La celda recibe una vista de solo lectura de los derechos vigentes de cada
empresa y la consulta el guard de licencias en cada petición; el cliente oculta lo que no está
habilitado, pero **el servidor es quien niega**.

**Estado (entrega 1.4).**

| Paso | Estado |
|---|---|
| 1.4a · El catálogo | **Hecho** ([08 §3](08-aplicaciones-y-experiencia.md)) |
| 1.4b · M4: suscripciones y habilitaciones | Pendiente |
| 1.4c · M5: lectores y guard de producto | Pendiente |
| 1.4d · El cliente oculta lo no habilitado | Pendiente |
| 1.4e · M6: retirar las columnas de suscripción | Pendiente |

Lo hecho en el paso 1.4a:

- **Los productos**, en `@virtex/shared/types` (`PRODUCT_CODES`, compartidos por el cliente y el
  servidor): `erp`, la suite de hoy, y los doce verticales ([15](15-productos-verticales.md)):
  `retail` en preview y los otros once planificados.
- **Su ciclo de vida**, en `control_plane.products`.
- **Sus módulos y las capacidades compartidas que requieren**, en `PRODUCT_DEFINITIONS`, comprobados
  contra los de `verify:boundaries` y contra `SHARED_CAPABILITIES`.
- **Lo que cada celda despliega**, en su configuración: `CELL_CODE`, el ERP en `FRONTEND_URL` y los
  demás productos en `PRODUCT_URLS`.
- **El arranque** se niega a servir si el código, la configuración y el plano de control no
  coinciden.

## 7. Contexto de una petición

Toda decisión de autorización recibe el mismo contexto (ADR-0007):

| Campo | Fuente |
|---|---|
| Actor | Persona o identidad de servicio, del token OIDC validado |
| Organization y Tenant | Del plano de control, por la empresa legal |
| Empresa legal | `x-virtex-organization`, validada contra el acceso del actor |
| Sucursal | La activa del actor, validada contra `user_branch_access` |
| Producto | La aplicación cliente (audiencia del token) |
| Recurso y acción | La ruta y el permiso que declara |
| Señales de riesgo | Método de autenticación, antigüedad del step-up, dispositivo, red |

## 8. Migración, paso a paso

Cada paso es una migración versionada, reversible y probada, siguiendo el patrón expandir y contraer:
nada se borra hasta que ningún código lo lee.

| Paso | Cambio | Prueba de salida |
|---|---|---|
| M1 ✅ | Esquema `control_plane` con `subscriber_organizations`, `tenants` y `organization_members`; `organizations.tenant_id` nulable | Migración aplicada y revertida; `check:schema-drift` sin deriva |
| M2 ✅ | Relleno: una organización y un tenant (pool) por cada grupo de `organization_subsidiaries` (componente conexo) y por cada empresa suelta; nombre del grupo, el de la matriz. Propietario de la organización: solo quien es propietario de **todas** sus empresas | Prueba de diferencia de permisos (abajo) en cero |
| M3 ✅ | `tenant_id NOT NULL`, clave foránea y disparador que impide cambiarlo fuera del procedimiento de mudanza | Intento de cambio rechazado; `verify:rls` y `verify:rls-runtime` en verde |
| M4 | Suscripciones y licencias al plano de control; las columnas de suscripción de `organizations` pasan a ser una vista derivada mientras algún código las lea | Mismos derechos efectivos por empresa antes y después |
| M5 | El guard de licencias y el de tenant leen del plano de control; el registro de una empresa nueva crea organización, tenant y empresa en una transacción | Alta de una empresa en los 19 mercados (`verify:markets`, `verify:provisioning`) |
| M6 | Se eliminan las columnas de suscripción de `organizations` | Ningún código las referencia; reversión probada |

M1 a M3 van en una sola migración porque se despliegan juntos. Separados habría un momento
confirmado con empresas sin tenant, y no se gana nada: no quita nada, así que no hay contracción
pendiente. Sobre la base de desarrollo, 16.700 empresas quedaron en 16.691 clientes (9 grupos).

**Prueba de diferencia de permisos** (`verify:tenancy-migration`, en CI). Sobre una base propia con
un escenario que ejercita cada regla:

- un grupo de cuatro empresas (una con control que termina en el futuro), una ex filial y dos
  empresas sueltas;
- pertenencias suspendidas, un rol de plataforma, sucursales y planes.

Se toma una foto de la autorización tal como la ve la aplicación, conectada como `virtex_app` y
empresa por empresa bajo la RLS:

- pertenencias, roles y asignaciones;
- el conjunto efectivo (persona, empresa, permiso), con la regla de
  `UserIdentityService.permissionsFor`;
- los accesos a sucursal, el plan y sus funciones;
- qué filas de cliente ve cada empresa;
- además, como dueño: el texto de toda política, la RLS de cada tabla y los privilegios de
  `virtex_app`.

La foto debe ser idéntica después de cada migración de tenencia, al revertirlas y al reaplicarlas.
Comprueba también el relleno (grupos, nombres y propietarios) y T6. Una migración que amplíe un solo
permiso no se aplica: inyectar `reports:export` en un rol hace fallar la prueba, nombrando a las tres
personas que lo ganarían. Las migraciones de M4 a M6 se añaden a su lista y quedan probadas igual.

**Mudanza de tenant.**

- **Dentro de una celda**, las filas no se mueven: es un cambio de directorio, y solo lo hace el
  procedimiento del plano de control. Este declara en su transacción que es él
  (`app.tenant_move`), y un disparador rechaza cualquier otro `UPDATE` de `tenant_id`.
- **A otra celda** —una celda silo, otra región— es un procedimiento de copia: congela la empresa,
  copia sus filas, verifica conteos y sumas de control por tabla, cambia la ubicación y descongela.
  Nunca es un `UPDATE` de `tenant_id`, y el disparador lo impide.
- El tenant y el cliente que una mudanza o una baja dejan vacíos se eliminan. Borrar una empresa
  es como se atiende una solicitud de supresión, y el nombre del cliente, copiado de ella, no debe
  sobrevivirla.
- Las funciones que escriben el directorio corren como su dueño (`SECURITY DEFINER`, con
  `search_path` fijo). `virtex_app` lee clientes y tenants pero no puede crearlos, cambiarlos ni
  borrarlos por su cuenta.

## 9. Propiedad y separación lógica de los datos

- Cada tabla tiene **un** contexto dueño, derivado de su entidad y de `MODULE_OF_FOLDER`. Fase 1:
  un registro de propiedad generado (como la clasificación de tenencia) y una regla de
  `verify:boundaries` que rechace `INSERT`, `UPDATE` o `DELETE` por SQL crudo sobre tablas de otro
  dominio.
- Los demás dominios leen por el contrato del dueño o por un modelo de lectura que el dueño publica.
- Esquemas de PostgreSQL por dominio (`finance`, `inventory`…) cuando se prepare la primera
  extracción: es un `ALTER TABLE … SET SCHEMA` mecánico una vez que nadie escribe en tablas ajenas.

## 10. Particionamiento

Se particiona cuando la carga medida lo pide (más de cien millones de filas en una tabla, o un p95
de sus consultas fuera del SLO), no antes. Candidatas, todas con `organization_id` y fecha:
`journal_entry_lines`, `journal_entry_line_valuations`, `audit_logs`, los movimientos de inventario,
las ventas del POS y `fiscal_submissions`. Método: particiones declarativas por rango mensual de la
fecha contable, índices encabezados por `organization_id`, políticas RLS instaladas también en cada
partición (PostgreSQL no las hereda al consultar una partición directamente) y una prueba de
`verify:rls` que lo compruebe.

## 11. Retención y eliminación

| Clase de dato | Regla |
|---|---|
| Registros contables y fiscales | Se conservan el plazo legal de cada país (en República Dominicana, el que fija el Código Tributario; **verificar con contador local**) y no se eliminan por solicitud |
| Datos personales | Minimización; eliminación o seudonimización a solicitud, salvo lo que la ley fiscal obliga a conservar; en República Dominicana, Ley 172-13 (**verificar con abogado local**) |
| Auditoría | Solo inserción; plazo de retención definido por el programa de cumplimiento |
| Copias de seguridad | Inmutables durante su retención; la eliminación de un tenant se completa cuando expiran (y se documenta así al cliente) |
