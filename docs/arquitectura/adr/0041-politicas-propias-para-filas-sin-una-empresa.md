# ADR-0041 · Las filas que no son de una sola empresa llevan políticas propias, y la conexión lleva a la persona

**Estado:** Aceptada · 2026-12-18
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** hallazgo AUDIT-008 de la auditoría de parches; [ADR-0039](0039-unidad-de-trabajo-explicita.md); migraciones `1790200000000-IntercompanyTransactionsRowSecurity` y `1790200100000-OrganizationSubsidiariesRowSecurity`

## Contexto

La política `tenant_isolation` dice «esta fila es de una empresa». Veinticinco tablas no encajan en
esa frase y estaban clasificadas como `CROSS_TENANT_TABLES`, sin ninguna política:

- **Filas de dos empresas:** una operación intercompañía tiene emisor y receptor. Un enlace de
  grupo tiene matriz y subsidiaria.
- **Filas de una persona:** una notificación, una suscripción push, una pertenencia o una passkey
  pertenecen a una persona, que puede trabajar en varias empresas.
- **Filas que se leen antes de que haya empresa:** credenciales, tokens y códigos de un solo uso.

La clasificación lo justificaba con frases como «toda consulta filtra por…». Era una promesa de
disciplina, no una garantía. Bastaba un `findOne({ id })` sin filtro para leer la financiación
intragrupo de otro cliente (IDOR).

El supuesto de fondo era falso: una fila de dos empresas o de una persona **sí admite** política.
Lo que faltaba era que la conexión llevara a la persona además de la empresa.

## Decisión

1. **La conexión lleva cuatro claims, siempre los cuatro.** Toda unidad de trabajo estampa estos
   ajustes de sesión:
   - `app.current_organization`: la empresa.
   - `app.current_user_id`: la persona.
   - `app.current_impersonator_id`: quien suplanta, si hay suplantación.
   - `app.current_origin`: el origen, por ejemplo `request POST /invoices/:id/issue` o `job`.

   Un claim ausente se estampa vacío, nunca se deja como estaba. Al devolver la conexión,
   `returnTenantConnection` los reinicia en una sola ida y vuelta y los relee. Si sobrevive
   alguno, la conexión se destruye. Un id de persona que no es un uuid no se estampa, porque una
   política que lo convirtiera fallaría en cada consulta.
2. **Una persona sin empresa tiene su propia unidad de trabajo.** `runAsPerson` y
   `TenantUnitOfWork.asPerson` llevan `app.current_user_id` y la empresa vacía. Sirven para lo que
   una persona lee de sí misma antes de tener una empresa en juego. El id debe venir de algo ya
   verificado, como la firma de un token o una credencial comprobada.
3. **Las tablas con filas de dos empresas o de una persona llevan políticas propias.** Se nombran
   en `SCOPED_TABLES`, cada una con:
   - sus políticas;
   - a quién deja ver cada fila;
   - la migración que las instala.

   `coverageGaps`, el arranque y `verify:rls` exigen RLS activado y forzado y todas las políticas
   declaradas. Una tabla declarada sin inquilino no puede llevar ninguna política. Una tabla con
   políticas propias no puede llevar además `tenant_isolation`: las políticas permisivas se
   combinan con OR, y abriría lo que las propias acotan.
4. **Una migración por tabla, con su verificación.** Cada migración:
   - deja la tabla en `SCOPED_TABLES` en el mismo commit;
   - lleva pruebas de sus políticas como `virtex_app` y, donde aporta, una comprobación en
     `verify:rls-runtime`;
   - tiene un `down` que restaura el estado anterior.
5. **El código que leía la estructura completa desde un solo contexto lee cada parte como su
   dueño.** Es la regla que `GroupScope` ya aplicaba a los libros de cada empresa del grupo. No se
   amplía ninguna política para que una lectura cómoda funcione.

## Políticas instaladas

| Tabla | Lectura | Escritura | Garantías añadidas |
|---|---|---|---|
| `intercompany_transactions` | Emisor o receptor | La registra solo el emisor; cualquiera de las dos partes la actualiza | Un trigger impide cambiar las partes; sin política de borrado |
| `organization_subsidiaries` | Las empresas del tenant de sus dos partes, es decir, el cliente del grupo | La crea y la edita solo la matriz, y dentro de su tenant | Índice único: una sola matriz activa por empresa; sin política de borrado |

La pertenencia al tenant la resuelve `organization_in_current_tenant(id)`.
- Es `SECURITY DEFINER`, con un `search_path` fijo, y solo se concede ejecutarla a `virtex_app`.
- Responde únicamente si una empresa está en el tenant de la empresa actual.
- Sin empresa en la conexión, responde que no.

Así la política no depende de cómo se proteja `organizations`.

## Alternativas descartadas

- **Dejar las tablas sin política y reforzar la revisión estática.** Las 56 anotaciones
  `tenant-scope-guard-allow` muestran a dónde lleva eso: el aislamiento depende de quien revisa.
- **Para las subsidiarias, solo «matriz o subsidiaria es la empresa actual».** Es más estrecha,
  pero rompe dos preguntas que necesitan la estructura completa del cliente:
  - si dos hermanas pueden operar entre sí;
  - si un enlace nuevo cerraría un ciclo.

  Habría que responderlas con funciones `SECURITY DEFINER` específicas, o cambiando de contexto en
  cada nivel del árbol. El límite real del grupo es el cliente, y `GroupScope.confine` ya lo
  exigía.
- **`RESET ALL` al devolver la conexión.** Reiniciaría también cualquier ajuste de sesión que no es
  de la unidad de trabajo, como uno que el pool ponga al conectar. Y no ahorra la relectura: lo que
  hay que comprobar son los claims. Se reinician solo los cuatro, y se releen.

## Consecuencias

- La consolidación lee cada operación intercompañía como su emisor. Una consolidación de N
  empresas abre hasta N conexiones breves más. Es un informe pesado y el coste es aceptable.
- Tres caminos leían la estructura sin la empresa adecuada y se corrigieron:
  - `ControlPlaneService.joinGroup` lee las empresas que controla la adquirida como la
    adquirida. Antes, su filial se habría quedado en el tenant antiguo.
  - `BillingStateService.billingParentOf`, llamado desde el webhook de pago, lee como cada
    pagadora. Antes, el aviso de cobro fallido habría llegado a las subsidiarias.
  - `linkSubsidiary` comprueba la matriz actual de la empresa como esa empresa.
- Un enlace plantado a una empresa de otro cliente ya no hace fallar la consolidación con un
  error: la matriz no lo ve y la empresa ajena nunca se lee. `GroupScope.confine` sigue
  rechazando una lista de miembros que la nombre.

## Estado en el código

- Claims y unidad de trabajo de persona: `shared/tenancy/tenant-connection.ts`,
  `shared/tenancy/tenant-job.ts` (`runAsPerson`, `withPerson`) y
  `shared/tenancy/tenant-unit-of-work.ts` (`asPerson`, `withinPerson`, `personId`).
- Clasificación: `SCOPED_TABLES` en `shared/tenancy/tenant-table-classification.ts`.
- Las tablas que siguen en `CROSS_TENANT_TABLES` y el plan para cada una:
  [fase 5 de la remediación](../remediacion/05-fase-5-tablas-cruzadas-y-auditoria.md).

## Cómo se verifica

Todas las pruebas corren en PostgreSQL 16 como `virtex_app`.

- `tenant-connection.spec.ts`: el texto de los claims, su reinicio y la destrucción de la conexión
  si sobrevive alguno.
- `tenant-unit-of-work.integration.spec.ts`:
  - una petición estampa los cuatro claims y ninguno sobrevive a la devolución;
  - la unidad de trabajo de una persona no ve ninguna empresa.
- `intercompany-row-security.integration.spec.ts`: visibilidad por parte, registro por el emisor,
  partes inmutables y ausencia de borrado.
- `corporate-group.contract.spec.ts`:
  - otro cliente no ve la estructura;
  - un enlace entre clientes no forma grupo;
  - solo la matriz enlaza;
  - una sola matriz activa.
- `verify:rls`: las tablas con políticas propias las tienen instaladas y con FORCE.
- `verify:rls-runtime`: la receptora ve la operación del emisor y no puede registrar una en su
  nombre.
