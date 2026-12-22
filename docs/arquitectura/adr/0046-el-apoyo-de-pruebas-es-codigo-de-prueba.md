# ADR-0046 · El apoyo de pruebas es código de prueba

**Estado:** Aceptada · 2026-12-22
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0039](0039-reglas-de-frontera-revisadas.md), [ADR-0044](0044-medicion-del-verificador-de-fronteras.md), [ADR-0045](0045-ciclos-sql-ajeno-capas-y-tamano.md); [guía 16 §4.15](../16-guia-de-modularizacion-y-buenas-practicas.md#415-reglas-de-frontera-revisadas)

Reemplaza en el ADR-0044 §1 para quién es la superficie de pruebas. Lo demás de ese ADR sigue igual.

## Contexto

El verificador de fronteras cuenta las pruebas aparte, porque no se despliegan: no cambian si un módulo se
puede extraer. Pero solo reconoce como prueba un `*.spec.ts`.

Hay ocho archivos más que solo existen para las pruebas: siete en carpetas `testing/` y uno que termina en
`.testing.ts`. Medido el 2026-12-22 sobre `ac95aaf1`:

- los 165 imports que reciben salen todos de un `*.spec.ts`;
- la compilación de producción ya excluye las carpetas `testing/`;
- los otros cuatro verificadores que distinguen las pruebas (`country-neutrality`, `env-schema`,
  `localized-errors` y `message-params`) los tratan como tales.

El de fronteras los cuenta como producción. Hoy son 4 violaciones que no lo son. `foreign-table-sql` (ADR-0045
§3) añadiría otras 10: las escrituras con las que `common/database/testing/` prepara sus escenarios. Nadie podría
llevarlas a cero corrigiendo el producto.

## Decisión

1. **Es código de prueba** un `*.spec.ts`, un `*.testing.ts` y todo lo que hay en una carpeta `testing/`, a
   cualquier profundidad. Lo declara `TEST_FILES`, junto a la superficie de pruebas, y forma parte del modelo.
2. **La superficie de pruebas es para todo el código de prueba,** no solo para los `*.spec.ts`: un doble puede
   apoyarse en el doble que publica otra carpeta.
3. **Producción no importa código de prueba.** Si lo hace, el verificador se niega a medir: contaría como
   prueba algo que se despliega, y bastaría mover un archivo a `testing/` para bajar la cuenta.
4. **La compilación de producción excluye también `*.testing.ts`,** como ya excluye `testing/`.

## Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Leer las exclusiones de `tsconfig.app.json` | Ese archivo cambia por motivos de compilación. La medida cambiaría con él sin que nadie lo decidiera. |
| Que cada apoyo termine en `.spec.ts` | Jest los ejecutaría como suites sin ninguna prueba. |
| Eximirlos solo en `foreign-table-sql` | El mismo archivo sería prueba para una regla y producción para las demás. |

## Consecuencias

- **La línea base no cambia de total.** Cuatro entradas pasan a su clave `:spec`, con su correspondencia
  (ADR-0044 §4).
- **La primera medición de `foreign-table-sql` será menor que la del ADR-0045,** que las contaba como producción.

## Estado en el código

- **Hecho el 2026-12-22:** `TEST_FILES` en `tools/verify/module-boundaries.config.mjs`, el rechazo de §3 y la
  exclusión de `*.testing.ts` en `apps/backend/api/tsconfig.app.json`. La línea base sigue en 1.983: solo cambian
  de clave las 4 entradas de `currencies/exchange-rate-resolver.testing.ts`.
- **El noveno.** `shared/tenancy/testing.ts` también existía solo para las pruebas: lo importaban siete y la
  evaluación de la IA. Su nombre no lo decía, así que se desplegaba. Ahora es
  `shared/tenancy/tenant-data-source.testing.ts`. No queda otro archivo de producción que solo importe el código de
  prueba.

## Cómo se verifica

- Las pruebas del verificador: cada forma de código de prueba, un doble que usa el de otra carpeta y un archivo
  de producción que importa uno.
- La correspondencia publicada en `tools/verify/module-boundaries.rekeys/`.
