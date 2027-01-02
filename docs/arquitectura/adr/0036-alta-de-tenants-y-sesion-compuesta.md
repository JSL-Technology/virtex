# ADR-0036 · El alta de una empresa es del plano de control, y la sesión la componen sus dueños

**Estado:** Aceptada · 2026-12-09
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0009](0009-integracion-interna-y-outbox.md), [03](../03-dominios-y-contextos.md), hallazgo ARQ-07 de la auditoría arquitectónica de 2026-12-09

## Contexto

`auth` es el módulo con el perímetro de seguridad más crítico. Además de autenticar, hacía tres
trabajos que no son suyos.

| Responsabilidad ajena | Evidencia (antes del cambio) | Consecuencia |
|---|---|---|
| Alta comercial de la empresa | El servicio de registro de `auth` (`git show d3671b57^:apps/backend/api/src/app/auth/services/registration.service.ts`, 1.041 líneas) importaba `control-plane.service`, `subscriptions.service`, `localization.service`, `organizations.service`, `membership.service`, `tenant-roles.provisioning`, `saas/entities/plan.entity` y `saas/plan-change`. `AuthModule` importaba `ControlPlaneModule`, `LocalizationModule` y `forwardRef(() => PaymentModule)` | Un plan, un mercado o un paso de aprovisionamiento eran cambios en el módulo de autenticación, con su revisión de seguridad. Además, un ciclo Auth ↔ Payment |
| Funciones del plan, productos y disponibilidad en la sesión | El interceptor de funciones del plan de `auth` (`git show 94af1b5b^:apps/backend/api/src/app/auth/plan-features.interceptor.ts`) importaba `EntitlementsPort` (saas), `ProductEntitlementsReader` y `CompanyPlacementReader` (control-plane) y `product-definitions` | La identidad dependía del catálogo comercial |
| Enlaces de imágenes almacenadas | El interceptor de imágenes de `auth` (`git show 94af1b5b^:apps/backend/api/src/app/auth/stored-picture-links.interceptor.ts`) buscaba `UserResponseDto` en cada respuesta | Solo Identidad podía tener una imagen. El almacenamiento era trabajo de `auth` |

## Decisión

1. **El alta de una empresa es un proceso del plano de control: `control-plane/onboarding`
   (`OnboardingModule`).** Incluye:
   - `TenantOnboardingService`;
   - las reglas fiscales del país (`fiscal/`);
   - la inscripción pendiente y el consentimiento (`entities/`);
   - el controlador de alta (`SignupController`);
   - los oyentes del pago confirmado y del correo de bienvenida;
   - la limpieza de inscripciones vencidas;
   - el semillero de desarrollo (`DevTenantSeeder`);
   - el puerto de pago (`ports/registration-payment.port.ts`).

   Las rutas no cambian (`POST /auth/register-checkout`, `/auth/add-company-checkout`,
   `/auth/register-confirm`). Dependen de ellas el cliente, la URL de retorno del procesador de
   pago y `verify:auth-contract`.
2. **Identidad expone solo lo suyo, por una fachada estrecha: `SignupIdentityService`.**
   - `proveApplicant`: reCAPTCHA y códigos de correo y teléfono.
   - `credentialFor` y `trustedCredentialFor`: el hash de la contraseña.
   - `prepareFounder` y `FounderEnrolment.enrol`: persona nueva, o una persona que ya usa el
     producto y gana el rol de administrador de la empresa nueva y nada más.
   - `uniformDelay`.

   La dependencia va en un solo sentido: onboarding → auth. `AuthModule` ya no importa
   `ControlPlaneModule`, `LocalizationModule` ni `PaymentModule`.
3. **La sesión la componen sus dueños: `contracts/session` (`SessionContributor`,
   `SessionContributorRegistry`).** Es el mismo mecanismo de registro que `ClosingBlockerRegistry`.
   - `auth/SessionCompositionInterceptor` localiza las empresas de los usuarios serializados y
     llama al registro.
   - `saas/PlanFeaturesSessionContributor` aporta `features`.
   - `control-plane/CompanyAccessSessionContributor` aporta `products`, `modules` y
     `availability`.
   - Un contribuyente lee y devuelve hechos por empresa, de una lista cerrada (`SessionCompanyFacts`).
     El registro es quien los escribe.
   - Si un contribuyente falla, se registra en el log y sus campos quedan vacíos, sin inventar
     nada. La API decide cada petición de todos modos.
4. **Las imágenes son de `storage`: `storage/stored-pictures.ts` y `StoredPictureLinksInterceptor`
   en `StorageModule`.**
   - Cualquier DTO declara sus imágenes con el símbolo `STORED_PICTURES`: la clave, la imagen de
     respaldo y dónde va el enlace. Un símbolo no se serializa ni choca con un campo.
   - `storage` es plataforma y no conoce ningún dominio.
   - `UserResponseDto` y `OrganizationResponseDto` declaran su foto y su logo.

## Alternativas descartadas

- **Dejar los controladores de alta en `auth` y que deleguen en onboarding.** Pondría
  auth → onboarding y onboarding → auth: el mismo ciclo con otro nombre. El controlador va con el
  proceso que inicia; Identidad solo emite la sesión al final (`AuthFacade.generateTokens`).
- **El semillero de desarrollo en `database/seeds`, como sugería la auditoría.** `database` es
  plataforma y no puede depender de Identidad. El semillero reutiliza el alta real para que el
  tenant de desarrollo no se aparte del de un cliente, así que vive con el alta.
- **Que `storage` busque los DTO de Identidad.** Sería plataforma → identidad, lo que la puerta
  prohíbe. La declaración por símbolo invierte la dependencia.

## Consecuencias

- **Cambios comerciales.** Un cambio en planes, mercados o aprovisionamiento ya no toca `auth`.
  La revisión de seguridad de un cambio de `auth` vuelve a ser sobre autenticación.
- **Ciclos y fronteras.**
  - Desaparece el ciclo Auth ↔ Payment: `PaymentModule` importa `AuthModule` sin `forwardRef`.
  - La puerta de fronteras baja de 1145 a 1143.
- **La sesión y las imágenes.** Una función de plan, un producto nuevo o una imagen en otro módulo
  se añaden con un contribuyente o una declaración. No hace falta editar un interceptor de `auth`.
- **Ciclos pendientes.** Siguen en `auth` los `forwardRef` entre sus servicios y `UsersService`.
  Son el ciclo Auth ↔ Users y se tratan con el hallazgo de ciclos, no aquí.

## Cómo se verifica

| Comprobación | Qué cubre |
|---|---|
| `contracts/session/session-contributor.contract.spec.ts` | Una consulta por empresa, la respuesta en cada copia, un contribuyente caído no tumba la sesión, registro idempotente |
| `saas/plan-features.spec.ts` (bloque «the session») | La composición de la aplicación: funciones, productos, módulos, disponibilidad y fallos |
| `storage/stored-picture-links.interceptor.spec.ts` | Enlaza lo que se declara, en cualquier forma de respuesta, una vez por objeto, sin serializar la declaración |
| `auth/dto/user-response-pictures.spec.ts` | Foto y logos de Identidad, sin enviar nunca la clave |
| `auth/services/signup-identity.service.spec.ts` | Contra la base: persona nueva verificada, e identidad existente que solo gana el rol en la empresa nueva |
| `control-plane/onboarding/*.spec.ts` | El alta completa (83 pruebas), con la fachada real de Identidad |
| `verify:auth-contract` | El contrato HTTP de autenticación y alta (40 comprobaciones) |
| `verify:provisioning` | El alta pagada en cinco países, idempotente (76 comprobaciones) |
| `verify:boot` | El grafo de módulos resuelve sin `forwardRef` en Payment → Auth |
