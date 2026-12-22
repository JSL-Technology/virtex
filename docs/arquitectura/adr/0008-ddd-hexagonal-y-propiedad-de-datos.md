# ADR-0008 · DDD + arquitectura hexagonal; cada dominio es dueño de sus datos

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [03](../03-dominios-y-contextos.md), [ADR-0003](0003-monolito-modular.md), [ADR-0009](0009-integracion-interna-y-outbox.md)

## Contexto

La auditoría (patrón SP-08) midió fronteras erosionadas: imports de internos ajenos, transacciones
que abarcan tablas de otro módulo, entidades registradas por quien no es su dueño y ciclos.

## Decisión

1. Organización por dominios y contextos acotados ([03 §1](../03-dominios-y-contextos.md)).
2. Arquitectura hexagonal en cada módulo: dominio en el centro, puertos hacia fuera, adaptadores para
   la infraestructura.
3. **Propiedad de datos**: Finance es dueño de los asientos, Inventory de las existencias y los
   movimientos, Sales de las operaciones comerciales, Procurement de las órdenes de compra, Retail de
   sus reglas comerciales. Nadie más escribe en esas tablas.
4. Prohibiciones: modificar tablas de otro módulo, dependencias circulares, importar lógica interna
   ajena, compartir una entidad como DTO universal, depender de implementaciones concretas de
   infraestructura.

## Consecuencias

Cada regla de negocio tiene un dueño y un lugar. La interacción entre dominios pasa por contratos y
eventos (ADR-0009).

## Estado en el código

`verify:boundaries` (la deuda heredada, bajo trinquete: [03 §5](../03-dominios-y-contextos.md)), contratos en `contracts/`. Desde el
2026-12-22, también el registro de propiedad de tablas (`verify:table-owners`) y la detección de consultas que
nombran la tabla de otra carpeta, para leerla o escribirla (`foreign-table-sql`,
[ADR-0045 §3](0045-ciclos-sql-ajeno-capas-y-tamano.md)).

## Cómo se verifica

`verify:boundaries` con las metas por fase de [03 §5](../03-dominios-y-contextos.md) y las reglas
nuevas de la fase 1.
