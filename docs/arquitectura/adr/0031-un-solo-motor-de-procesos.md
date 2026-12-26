# ADR-0031 · Un solo motor de procesos: las aprobaciones corren sobre `workflow-engine`

**Estado:** Aceptada · 2026-12-22
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** `ApprovalsRunOnTheWorkflowEngine1790133900000`, auditoría [2026-12-18](../../auditorias/2026-12-18-auditoria-integral-fe-RD-c99e9b32/INFORME.md) (R-24)

## Contexto

Había dos motores que hacían avanzar pasos con responsables:
- `workflow-engine`, el del diseñador de procesos: grafos con versiones, ejecuciones, tareas, plazos y rastro;
- `workflows`, el de las políticas de aprobación de facturas de proveedor, asientos y ajustes, con su propio cursor de paso (`approval_requests."currentStep"`) y su propio rastro (`approval_step_actions`).

El segundo repetía al primero y le faltaba lo que el primero ya resolvía. Al escribir las pruebas aparecieron dos defectos:
1. **Editar una política dejaba solicitudes sin salida.** La solicitud guardaba el número de paso y lo buscaba en la política del momento. Si el paso ya no existía, aprobar o rechazar terminaba en un error interno.
2. **Dos decisiones simultáneas valían las dos.** La solicitud se leía sin bloquearla: dos personas con el mismo rol podían decidir el mismo paso a la vez.

## Decisión

`workflow-engine` es el único motor. `workflows` conserva lo que es suyo: la política como la ve la empresa, qué documento espera y qué pasa con él al decidirse.

1. **La política se compila a un grafo** (`workflows/approval-policy-graph.ts`): un paso de aprobación por escalón, con una condición delante cuando tiene monto mínimo. Cada cambio publica una versión, y una solicitud termina en la versión con la que empezó.
2. **La solicitud es una ejecución** (`approval_requests.instance_id`). Arranca y avanza dentro de la transacción del documento: si el documento se revierte, no queda ejecución.
3. **Los procesos con dueño no se tocan desde fuera** (`workflow_definitions.managed_by`). El diseñador, la bandeja y la lista de ejecuciones no los muestran, y sus operaciones los responden como inexistentes. Decidir una aprobación sigue pidiendo el permiso de aprobaciones y sigue contabilizando el documento.
4. **La segregación de funciones es del motor** (`excludeStarter`): quien inicia no decide. El diseñador lo ofrece en los pasos asignados a un rol.

La superficie pública para otro módulo que necesite lo mismo es `workflow-engine/contracts/managed-process.ts`.

## Consecuencias

- Un proceso nuevo con responsables no escribe su propio cursor de pasos: compila un grafo y usa `startWithin` y `completeTaskWithin`.
- La migración convierte cada solicitud existente en una ejecución con sus decisiones. Una solicitud pendiente cuyo paso ya no existía pasa al siguiente paso que su monto alcanza. Si la política no tiene ningún paso, nadie podía decidirla antes ni puede ahora: queda sin ejecución, y la migración la nombra.
- El cursor y el rastro anteriores convivieron con la ejecución mientras existió una versión anterior que decidía con ellos. Esa versión (`de0f62de`) nunca se publicó, y `ApprovalsOnlyOnTheEngine1790202400000` los retira, junto con `WorkflowsService.adopt`. Antes da su ejecución a toda solicitud que aún no la tenga, y se detiene si alguna no puede decidirse. Desde entonces la ejecución es el único registro: el paso que devuelven `pendingFor`, `approve` y `reject` sale de ella (`ApprovalRequestState`).
- Las definiciones que la migración crea quedan archivadas: son una reconstrucción del pasado, y nada nuevo parte de ellas.

## Estado en el código

En vigor desde `ApprovalsRunOnTheWorkflowEngine1790133900000`. Único registro desde `ApprovalsOnlyOnTheEngine1790202400000`.

## Cómo se verifica

- `workflows/approval-flow.spec.ts`: contra PostgreSQL, una política que cambia a mitad del proceso, dos decisiones simultáneas, la reversión con el documento, el aislamiento de las pantallas genéricas y la convivencia con la versión anterior en los dos sentidos.
- `workflows/approval-policy-graph.spec.ts`: el grafo compilado pasa el validador del diseñador y coincide con el de la migración.
- `migrations/support/approval-runs-1790133900000.spec.ts`: la conversión de lo existente.
