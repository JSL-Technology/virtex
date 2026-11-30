# ADR-0019 · República Dominicana y VIRTEX Retail primero

**Estado:** Aceptada · 2026-11-29. El punto 4 lo reemplaza [ADR-0027](0027-prioridad-de-los-verticales.md) (2026-11-30).
**Decide:** responsable del producto
**Relacionados:** [07 §6](../07-localizacion.md), [12](../12-hoja-de-ruta.md)

## Contexto

Construir para todos los mercados y todas las industrias a la vez dispersa el esfuerzo. La
localización dominicana es la más profunda del producto y Retail aprovecha lo que ya existe (POS,
inventario, ventas, listas de precios, e-CF).

## Decisión

1. **Mercado inicial**: República Dominicana.
2. **Primer producto**: VIRTEX Retail.
3. **Cobertura internacional**: la localización de todos los países objetivo se diseña e implementa
   desde el principio; su comercialización espera a su validación.
4. ~~Orden de los siguientes productos: Trade, Food y luego el resto de los verticales.~~
   Reemplazado por [ADR-0027](0027-prioridad-de-los-verticales.md): Retail, Farmacia, Restaurantes y
   Real Estate; los demás verticales son placeholders.

## Consecuencias

Las capacidades que Retail necesita y hoy faltan (lotes, series, caducidad, promociones, operación
sin conexión, certificación del e-CF) son la ruta crítica de la fase 3. Las que comparte con otros
verticales se construyen en su módulo dueño, y su estado decide cuándo Retail puede estar
disponible ([15](../15-productos-verticales.md), [ADR-0025](0025-marco-de-producto-vertical.md)).

## Estado en el código

POS, inventario, compras, ventas, listas de precios y e-CF existen; faltan lotes, series, caducidad,
reservas, promociones y operación sin conexión.

## Cómo se verifica

Los criterios de aceptación de la fase 3 de [12](../12-hoja-de-ruta.md).
