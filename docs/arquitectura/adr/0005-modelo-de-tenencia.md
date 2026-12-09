# ADR-0005 · Organization → Tenant → Legal Entity → Branch sobre la RLS actual

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [02](../02-tenencia-y-datos.md), [ADR-0007](0007-autorizacion.md), [ADR-0011](0011-infraestructura-celdas.md), [glosario](../glosario.md)

## Contexto

Hoy cada empresa legal es a la vez el cliente que contrata, el límite de aislamiento y la entidad
que opera: la tabla `organizations` guarda la razón social y el perfil fiscal **y** la suscripción, y
su `id` es la clave de la RLS (`organization_id` contra `app.current_organization`). Un grupo con
varias empresas no tiene una cuenta por encima de ellas, ni puede tener infraestructura dedicada o
residencia distinta para una parte.

## Decisión

1. Cuatro conceptos distintos: **Organization** (quien contrata), **Tenant** (límite técnico de
   aislamiento: celda, región, nivel pool/bridge/silo, residencia), **Legal Entity** (quien opera ante
   la ley) y **Branch** (donde opera).
2. Una organización tiene normalmente un tenant y puede tener varios por aislamiento, residencia o
   infraestructura dedicada. Una empresa legal pertenece a un solo tenant y no es automáticamente un
   tenant.
3. **La RLS no cambia.** La clave de aislamiento por fila sigue siendo `organization_id` (la empresa
   legal), más fina que el tenant, de modo que dos tenants quedan aislados por construcción. No se
   reemplaza por el identificador de la nueva Organization.
4. Nombres físicos: Organization es `control_plane.subscriber_organizations`, Tenant es
   `control_plane.tenants`, Legal Entity sigue siendo `organizations` (nombre histórico) y Branch
   sigue siendo `branches`. No se renombra lo que lleva la política de aislamiento.
5. Membresía de la organización, acceso a la empresa y permisos operativos son tres niveles
   separados; ninguno se infiere de otro.
6. Las licencias pasan a la organización, que habilita productos por empresa; las capacidades llegan
   a las sucursales.
7. Las operaciones de grupo recorren las empresas miembro, cada una en su propio contexto RLS, con
   autorización por empresa y auditoría; nunca amplían una política.
8. La migración sigue los pasos M1 a M6 de [02 §8](../02-tenencia-y-datos.md) y no se aplica si la
   prueba de diferencia de permisos no da cero.

## Consecuencias

- Soporta desde una tienda con una empresa hasta un grupo multinacional con varias empresas,
  productos y tenants.
- Hay dos nombres para cosas parecidas (`organizations` es la empresa legal; Organization es el
  cliente). El glosario es normativo y el esquema `control_plane` evita la ambigüedad en el código.
- El plano de control pasa a ser la fuente de las licencias; la celda las guarda en caché para no
  depender de él en cada petición.

## Estado en el código

Existen `organizations`, `branches`, `user_organizations`, `user_branch_access`,
`organization_subsidiaries` y la RLS por empresa (190 tablas).

**M1 a M3 hechos** (`ControlPlaneTenancy1789900000000`, módulo `control-plane`):

- el esquema `control_plane` con `cells`, `subscriber_organizations` (Organization), `tenants`
  (Tenant) y `organization_members`;
- `organizations.tenant_id` obligatorio, que la base coloca, conserva fuera del procedimiento de
  mudanza y libera cuando un tenant queda vacío;
- `ControlPlaneService`: filiales en el tenant de su matriz, vínculo que muda al grupo con la
  autoridad del contrato que deja, y el fundador como propietario.

Las operaciones de grupo pasan por `GroupScope` (`shared/tenancy/group-scope.ts`). Limita cada una al
tenant de la empresa que la pide, autoriza cada empresa miembro y la lee en su propio contexto
(PLAT-02). Desde M4 la suscripción es de la organización: `control_plane.subscriptions`, con cada
empresa habilitada por producto en `product_enablements` y un solo escritor (`SubscriptionsService`).
Las columnas de suscripción de la empresa son derivadas hasta que M6 las retire.

## Cómo se verifica

`verify:tenancy-migration` en CI. Es la prueba de diferencia de permisos de cada migración de
tenencia, como `virtex_app`, antes, después, al revertir y al reaplicar. Compara el texto de toda
política, la RLS y los privilegios, y prueba T6: ser propietario de la organización no añade ningún
permiso en ninguna empresa. Además:

- `verify:rls` y el chequeo de arranque, con la clasificación extendida a todos los esquemas de la
  aplicación;
- `verify:rls-runtime`;
- `control-plane.spec.ts`: los disparadores y el servicio, como dueño y como `virtex_app`;
- `subsidiary-link.spec.ts`: mudanzas de grupo, venta de una ex filial y autoridad del contrato.
