# ADR-0026 · Delegación de las decisiones técnicas en la dirección técnica

**Estado:** Aceptada · 2026-11-30
**Decide:** responsable del producto
**Relacionados:** [ADR-0001](0001-registro-de-decisiones.md), [ADR-0025](0025-marco-de-producto-vertical.md), [ADR-0027](0027-prioridad-de-los-verticales.md)

## Contexto

Hasta ahora, varias decisiones técnicas esperaban la confirmación del responsable del producto. Por
ejemplo:

- la regla de la empresa que cambia de organización;
- lo que hace la reversión de la migración M4;
- el orden de las fases de los verticales.

El trabajo seguía, pero el plan quedaba con preguntas abiertas.

El 2026-11-30 el responsable del producto aceptó [ADR-0025](0025-marco-de-producto-vertical.md).
Al hacerlo fijó el criterio de todas las decisiones y delegó las demás: el producto debe ser robusto,
escalable y seguro, seguir las mejores prácticas y superar con creces a los líderes de la industria;
el tiempo y el costo no son un problema.

## Decisión

1. **Lo que se reserva el responsable del producto:**
   - qué productos se construyen y en qué orden;
   - qué mercados se abren;
   - lo que tiene efectos comerciales, contractuales o legales frente a los clientes: precios,
     planes, condiciones, lo que se anuncia.
2. **Lo demás lo decide la dirección técnica.** Abarca las decisiones de arquitectura, de
   ingeniería, de seguridad y de operación. Se registran con un ADR como siempre, con
   «**Decide:** dirección técnica (ADR-0026)».
3. **El criterio es obligatorio**, en este orden cuando dos partes chocan:
   1. seguridad y corrección;
   2. robustez y escalabilidad;
   3. estándares y buenas prácticas reconocidos;
   4. superar a los líderes de la industria.

   El tiempo o el costo de implementación nunca justifican elegir una solución inferior, ni un
   parche temporal en lugar de la corrección de la causa.
4. **Lo regulatorio sigue verificándose con contador o abogado local.** La delegación no reemplaza
   esa validación ([00 §2](../00-linea-base.md), innegociables).
5. **Una decisión delegada se puede revisar.** El responsable del producto puede pedir que se
   reemplace con un ADR nuevo, como cualquier otra.

## Consecuencias

Quedan decididas, con este criterio, las dos preguntas que el plan dejaba abiertas:

- **La empresa que cambia de organización** sigue la regla de [02 §6](../02-tenencia-y-datos.md):
  - se lleva su propio contrato;
  - si ese contrato también paga empresas que se quedan, pasa a trabajar bajo el de su nueva matriz,
    con su historial;
  - se rechaza si la nueva matriz no tiene el producto, o si la cuenta del proveedor se comparte con
    un contrato que se queda.

  Es la única regla que no da a nadie derechos que no pagó ni le quita a nadie los que pagó.
- **Revertir M4 no restaura las referencias del proveedor que compartían clientes distintos.**
  Restaurarlas reintroduciría PLAT-04: un webhook actualizando a varios clientes y un portal
  mostrando las facturas de uno a los otros. Los derechos de cada empresa son idénticos antes y
  después de la reversión (`verify:tenancy-migration`).

El orden de los verticales es una decisión reservada. La tomó el responsable del producto
([ADR-0027](0027-prioridad-de-los-verticales.md)).

## Estado en el código

Las dos reglas están implementadas y probadas:

- `SubscriptionsService.carryAcross` y `subscriptions.spec.ts`;
- el `down` de `SubscriptionsInControlPlane1789920000000` y `verify:tenancy-migration`.

## Cómo se verifica

`verify:architecture-docs` (`docs-integrity`) exige a cada ADR la línea «**Decide:**» y que el
índice diga el mismo estado que el ADR.
