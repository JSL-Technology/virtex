# Remediación — Fase 5: tablas que cruzan empresas (AUDIT-008) y auditoría en la base (AUDIT-010)

Fecha: 18-12-2026 · Rama `ccr-a3e4154a-chxead` · Commits desde `bee8795f`.

Estados:

- **I**: implementado.
- **P**: probado (unitario).
- **PG**: verificado en PostgreSQL real como `virtex_app`.
- **CI**: verificado en CI.
- **Inf**: pendiente de infraestructura.
- **Dep**: pendiente de despliegue.

Ningún commit de esta fase está verificado todavía en CI.

Decisión: [ADR-0041](../adr/0041-politicas-propias-para-filas-sin-una-empresa.md).

## 5a · La conexión lleva a la persona

| Cambio | Estado | Evidencia |
|---|---|---|
| Cuatro claims por unidad de trabajo: `app.current_organization`, `app.current_user_id`, `app.current_impersonator_id` y `app.current_origin`. Un claim ausente se estampa vacío. | I · P · PG | `tenant-connection.spec.ts`; «a request stamps the company, the person, the impersonator and the origin, and none survives the return» |
| `returnTenantConnection` reinicia los cuatro en una ida y vuelta y los relee. Si sobrevive uno, o la relectura no devuelve fila, la conexión se destruye. | I · P | `tenant-connection.spec.ts`: un caso por claim |
| Un id de persona que no es uuid no se estampa. | I · P | «does not stamp a person id that is not a uuid» |
| El interceptor estampa la persona, quien suplanta y el patrón de la ruta. Nunca la URL. | I | `requestOrigin` en `tenant-connection.interceptor.ts` |
| Unidad de trabajo de una persona sin empresa: `runAsPerson`, `withPerson`, `TenantUnitOfWork.asPerson` y `withinPerson`. `organizationId()` y `tenantManager()` se niegan dentro de ella. | I · PG | «a person's unit of work acts for the person and for no company»; «withinPerson reuses…» |
| `SCOPED_TABLES` en la clasificación. `coverageGaps`, el arranque y `verify:rls` exigen RLS activado y forzado y cada política declarada. Una tabla declarada sin inquilino no puede llevar ninguna política. | I · P · PG | `tenant-table-classification.spec.ts`; `verify:rls` |

## 5b · Intercompañía y estructura de grupo

| Cambio | Estado | Evidencia |
|---|---|---|
| `intercompany_transactions`: la ven emisor o receptor; la registra solo el emisor; la actualiza cualquiera de las partes. Un trigger impide cambiar las partes. Sin política de borrado. | I · PG | `intercompany-row-security.integration.spec.ts`; dos comprobaciones nuevas en `verify:rls-runtime` (20 de 20) |
| `organization_subsidiaries`: visible dentro del tenant de sus dos partes; la crea y la edita solo la matriz. Índice único: una sola matriz activa por empresa. | I · PG | `corporate-group.contract.spec.ts`: cuatro pruebas nuevas |
| La consolidación lee cada operación intercompañía como su emisor. Ya no ve solo las de la matriz. | I · PG | `consolidation.spec.ts` 28 de 28 |
| Recuperación: `down` de las dos migraciones probado. Deja RLS desactivado, sin políticas y sin funciones, y `up` se vuelve a aplicar limpio. | PG | `migration:revert` ×2 y `migration:run` |

### Defectos encontrados al poner las políticas

| Defecto | Impacto | Corrección |
|---|---|---|
| `ControlPlaneService.joinGroup` buscaba, desde el contexto de la matriz, las empresas que controla la adquirida. | Con la política, los enlaces del otro cliente no se ven: la filial de la adquirida se habría quedado en el tenant antiguo y el grupo, partido. Lo destapó «brings the company, with the companies it controls…». | Se lee como la empresa adquirida, que la persona administra. |
| `BillingStateService.billingParentOf` se llama desde el webhook de pago, que no tiene empresa. | No habría encontrado la matriz y habría avisado del cobro fallido a cada subsidiaria. | Dentro de la transacción del webhook, se lee como cada pagadora. |
| `linkSubsidiary` comprobaba la matriz actual de la empresa enlazada desde el contexto de la matriz. | Un enlace del otro cliente no se ve: se habría permitido que una empresa tuviera dos matrices. | La comprobación se hace como la empresa enlazada, y el índice único sostiene la regla. |

### Pruebas que se corrigieron, y por qué no se debilitan

- `subsidiary-update.spec.ts` y `corporate-group.contract.spec.ts` creaban la subsidiaria en un
  tenant propio. El producto nunca crea ese estado: `createSubsidiary` y `linkSubsidiary` la ponen
  en el tenant de la matriz. Ahora el fixture la crea donde la pondría el producto.
- `consolidation.spec.ts` esperaba que un enlace plantado a una empresa de otro cliente se
  rechazara después de leerlo. Ahora comprueba la garantía más fuerte:
  - la matriz no ve el enlace;
  - la empresa ajena no aparece entre las entidades consolidadas, con persona y sin ella.

  `GroupScope.confine` sigue rechazando una lista de miembros que la nombre.

### Despliegue

Las dos migraciones no cambian datos. Deben desplegarse con la versión de la aplicación que trae
las lecturas corregidas, o después de ella.

Si una versión anterior corre contra el esquema migrado, falla en dos cosas:
- su consolidación no ve operaciones entre dos subsidiarias;
- su `joinGroup` deja atrás las filiales de una empresa adquirida a otro cliente.

La migración de subsidiarias se detiene si alguna empresa tiene dos matrices activas, y las nombra.
Decidir qué control terminó corresponde a una persona.

## Tablas que siguen sin política propia

Las 23 que quedan en `CROSS_TENANT_TABLES`, por tanda. Esta sección se actualiza a medida que
avanza la fase.

| Tanda | Tablas | Plan |
|---|---|---|
| C | `audit_logs` | Por empresa y solo anexar. Las escrituras sin empresa, mediante una función `SECURITY DEFINER`. Junto con la auditoría por triggers (AUDIT-010). |
| D | `notification`, `push_subscription`, `user_organizations`, `organization_invitations`, `legal_acceptances`, `roles`, `user_roles` | Persona (`app.current_user_id`) o empresa (`app.current_organization`), según de quién sea la fila. |
| E | `users`, `user_security`, `refresh_tokens`, `passkeys`, `verification_codes`, `mcp_oauth_codes`, `mcp_oauth_tokens`, `pending_registrations`, `market_waitlist` | Se leen antes de la autenticación. Funciones de acceso acotadas y, después, la unidad de trabajo de la persona. |
| F | `organizations` y las cinco del plano de control | Directorio y plano de control: lectura para la aplicación y escritura solo mediante sus funciones. |
