# ADR-0039 · El parche de tenancy se verifica a sí mismo y el código nuevo pide la conexión por nombre

**Estado:** Reemplazada por ADR-0041 · 2026-12-18 ([ADR-0041](0041-unidad-de-trabajo-explicita.md); aceptada el 2026-12-12)
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [03](../03-dominios-y-contextos.md), hallazgo ARQ-13 de la auditoría arquitectónica de 2026-12-09

## Contexto

El aislamiento por empresa depende del parche de tenancy (`git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.ts`; se retiró en la Fase 4, ADR-0041). Al arrancar, el
parche reescribe tres puntos de TypeORM:

- `Repository.prototype.manager`;
- `DataSource.transaction`;
- `DataSource.createQueryRunner`.

Así, cada consulta de la petición va por la conexión de su empresa. El fallo es seguro: sin
contexto, RLS devuelve cero filas, no filas ajenas.

El riesgo está en actualizar TypeORM (`^0.3.31`). Si una versión cambia cómo construye un
repositorio, el parche deja de aplicarse sin dar error, y el síntoma son pantallas vacías.
`verify:rls-runtime` lo prueba de punta a punta, pero necesita la base de datos y el rol
`virtex_app`. No hay nada en la suite rápida.

## Decisión

1. **El parche se verifica antes de tocar nada.** `patchabilityProblems()` comprueba:
   - que `Repository.prototype` no defina ya `manager`. Una compilación con semántica de campos de
     clase lo definiría sobre la instancia y taparía el accesor;
   - que `transaction` y `createQueryRunner` sean funciones.

   Si algo falla, `patchDataAccessForTenancy` lanza un error con la causa. El servicio no arranca,
   en vez de arrancar con todas las pantallas vacías.
2. **Hay una prueba de contrato en la suite rápida**, sin base de datos:
   `git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.contract.spec.ts`. Trabaja contra el TypeORM instalado y comprueba:
   - que la versión cae en `TYPEORM_VERIFIED_RANGE`;
   - que un `Repository` construido por TypeORM responde con el manager de la petición, y que sus
     propios métodos lo leen;
   - que `DataSource.transaction` abre la transacción en ese manager;
   - que un query runner abierto en contexto hace `set_config` una vez por conexión y `RESET` al
     liberarse;
   - que un runner abierto fuera de contexto queda intacto.
3. **TypeORM queda fijado a `~0.3.31`** (solo versiones de parche) en `package.json` y en el
   lockfile. Para ampliar el rango hay que pasar antes esa prueba y `verify:rls-runtime` contra la
   versión nueva. Así lo dice el comentario de `TYPEORM_VERIFIED_RANGE`.
4. **El código nuevo pide la conexión por nombre: `TenantUnitOfWork`.** Es global
   (`TenancyModule`) y ofrece `manager()`, `repository()`, `transaction()` y `organizationId()`.
   Falla cerrado: fuera de una petición o de un trabajo de tenant lanza un error, en lugar de
   caer a una conexión del pool.

   **Regla:** un servicio nuevo no añade `@InjectRepository` ni `DataSource.transaction`, porque
   así no suma dependencias del parche. Los 91 servicios existentes siguen con el parche, que es lo
   que los protege sin editarlos.

## Evidencia

| Comprobación | Resultado |
|---|---|
| Suite `shared/tenancy` | 83 pruebas en verde, incluidas las 7 nuevas del contrato y de la unidad de trabajo |
| `verify:boot` | pasa con el parche autoverificado |
| `verify:rls-runtime` | no se pudo correr en este entorno: exige conectarse como `virtex_app` |

## Consecuencias

- Subir TypeORM de minor deja de ser silencioso. Falla la suite rápida, y si se forzara, falla
  el arranque.
- El parche sigue siendo una medida de transición. Su alcance deja de crecer con el código nuevo.
