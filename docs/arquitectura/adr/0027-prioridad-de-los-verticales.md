# ADR-0027 · Prioridad de los verticales: Retail, Farmacia, Restaurantes y Real Estate

**Estado:** Aceptada · 2026-11-30
**Decide:** responsable del producto
**Relacionados:** [ADR-0019](0019-mercado-y-producto-iniciales.md) (reemplaza su punto 4), [ADR-0025](0025-marco-de-producto-vertical.md), [15 §8](../15-productos-verticales.md), [12](../12-hoja-de-ruta.md)

## Contexto

[ADR-0019](0019-mercado-y-producto-iniciales.md) puso a Retail primero y luego a Trade, Food y el
resto. Para la fase 6, [15 §8](../15-productos-verticales.md) solo proponía un orden por
reutilización de capacidades. El 2026-11-30 el responsable del producto fijó qué verticales se
construyen ahora y cuáles esperan.

## Decisión

1. **Cuatro verticales, en este orden:**

   | Fase | Producto | Para quién |
   |---|---|---|
   | 3 | **Retail** (`retail`) | Tiendas, supermercados y cadenas |
   | 4 | **Pharma** (`pharma`) | Farmacias, cadenas y distribuidoras |
   | 5 | **Food** (`food`) | Restaurantes, cafeterías y cocinas |
   | 6 | **Estate** (`estate`) | Administradoras de inmuebles, propietarios y condominios |

2. **Los otros ocho son placeholders:** Trade, Factory, Build, Stay, Logistics, Auto, Health y Agro.
   - Quedan en el catálogo como `planned`, con su definición y sus requisitos en el código.
   - No tienen trabajo ni fecha, y nunca se ofrecen ([ADR-0025](0025-marco-de-producto-vertical.md),
     innegociable 8).
   - Pasan a una fase cuando el responsable del producto lo decida.
3. **Las capacidades compartidas se construyen en el orden en que las piden los cuatro**
   ([15 §8](../15-productos-verticales.md)). Una capacidad que solo pide un placeholder espera.
   Cuando lo pide uno de los cuatro, se construye completa, para todos los que la requieren, y en su
   módulo dueño. Nunca a la medida del primero que la usa.

## Consecuencias

- **Trade deja de ser la fase 4.** Las capacidades que pedía y que también piden los cuatro
  (promociones y lotes, por Retail) se construyen igual. Su movilidad en campo espera.
- **Pharma adelanta dos capacidades:**
  - la protección de datos sensibles, porque la receta es un dato de salud ([15 §6](../15-productos-verticales.md));
  - el control de calidad, para la cuarentena y la liberación de lotes.

  Health, cuando salga de placeholder, recibirá la primera ya hecha.
- **Food adelanta** la lista de materiales completa (la receta consume existencias por lote y
  contabiliza su costo) y la agenda y reservas, para las mesas.
- **Estate adelanta** los terceros con rol (inquilino, propietario, fiador), la facturación
  recurrente y las órdenes de trabajo. La agenda le llega hecha desde Food.
- En el catálogo no cambia nada: Retail ya estaba en `preview` y los otros once en `planned`.

## Estado en el código

`control_plane.products`: `retail` en `preview`; `pharma`, `food`, `estate` y los ocho placeholders
en `planned`. Las definiciones y los requisitos de los doce siguen en
`control-plane/catalog/product-definitions.ts`.

## Cómo se verifica

- [15 §8](../15-productos-verticales.md) y [12](../12-hoja-de-ruta.md) reflejan este orden.
- Ningún placeholder sale de `planned` sin un ADR que lo priorice: cambiar su ciclo de vida exige
  una migración revisada.
