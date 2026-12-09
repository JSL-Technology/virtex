# ADR-0025 · Marco de producto vertical: definición como código, capacidades compartidas y disponibilidad con evidencia

**Estado:** Aceptada · 2026-11-30, sin modificaciones (propuesta el 2026-11-29). Es principio arquitectónico
oficial de VIRTEX.
**Decide:** responsable del producto
**Relacionados:** [15](../15-productos-verticales.md), [ADR-0014](0014-aplicaciones-por-vertical.md), [ADR-0019](0019-mercado-y-producto-iniciales.md), [ADR-0005](0005-modelo-de-tenencia.md), [02 §6](../02-tenencia-y-datos.md)

## Contexto

El responsable del producto encargó el 2026-11-29 continuar con los productos verticales. La
propuesta pide doce, y ninguno existe. Hay tres formas conocidas de fracasar con ellos:

- **El vertical de cartón.** Un menú filtrado y otro nombre en la cabecera. No resuelve la
  operación de la industria, y su cliente lo nota el primer día.
- **El vertical bifurcado.** Copia del inventario o de la caja dentro del vertical. Doce
  verticales dan doce inventarios divergentes; el lote que Pharma necesita y el que Food necesita
  terminan siendo dos modelos incompatibles, y un retiro de lote no encuentra a nadie.
- **El vertical anunciado antes de existir.** Es lo que hacía el lanzador que enlazaba seis
  productos inexistentes (PLAT-01).

**Por qué se acepta**, en palabras del responsable del producto: la prioridad no es lanzar
verticales rápido a costa de duplicar funcionalidades, sino una plataforma empresarial de primer
nivel, con capacidades compartidas sólidas y productos especializados completos.

## Decisión

1. **Un vertical es un producto del catálogo** con módulo de dominio propio, experiencia propia
   (ADR-0014), licencia por organización con habilitación por empresa (ADR-0005) y requisitos
   regulatorios por país en `markets/<cc>`. Sus operaciones contabilizan en el núcleo común.
2. **Definición como código.** `PRODUCT_DEFINITIONS` declara, por producto:
   - los módulos de plataforma sobre los que corre;
   - las **capacidades compartidas** sin las que no puede estar disponible.

   `SHARED_CAPABILITIES` declara cada capacidad con su módulo dueño, su estado (disponible,
   parcial o falta) y la evidencia de lo que existe.
3. **Una capacidad, un dueño.** Lo que necesita más de un vertical se construye una vez, en el
   módulo dueño, y los verticales lo consumen por contrato. Ningún vertical lo construye dentro de sí.
4. **Disponibilidad con evidencia.** Un vertical pasa a `ga` solo cuando todas sus capacidades
   requeridas están disponibles. El arranque lo comprueba en cada celda y se niega a servir en
   producción si no se cumple.
5. **El documento no se escribe a mano.** La matriz de capacidades de [15 §4](../15-productos-verticales.md)
   se genera desde ese código, y el CI comprueba que coinciden.
6. **Los doce en el catálogo desde ya** (`planned`, Retail en `preview`), para que planes, contratos
   y la hoja de ruta los nombren con su código.

## Consecuencias

- Antes de construir un vertical hay que construir lo que comparte. Retail espera, por ejemplo, a
  lotes, promociones, venta sin conexión y la sesión de caja completa. A cambio, Pharma, Food y Agro
  reciben esos lotes sin construir nada.
- Promover una capacidad a «disponible» es un cambio revisado en código. Quien lo hace afirma que
  funciona de punta a punta, con sus pruebas.
- Un vertical que necesita algo nuevo de la plataforma lo añade al registro. Así se ve qué otros
  verticales lo esperan.

## Estado en el código

- Los doce códigos, en `PRODUCT_CODES` y `VERTICAL_PRODUCT_CODES` (`@virtex/shared/types`).
- La migración `VerticalProductsCatalog1789915000000`, que registra los siete que faltaban.
- Las definiciones y requisitos, en `control-plane/catalog/product-definitions.ts`.
- Las 21 capacidades, en `control-plane/catalog/shared-capabilities.ts`.
- La puerta de `ga`, en `ProductCatalogService`.
- La matriz, generada por `tools/architecture/vertical-matrix.ts`.
- La licencia de cada producto, en el plano de control (`control_plane.subscriptions` y
  `product_enablements`, V2).
- La puerta del servidor (V3):
  - cada controlador declara su módulo (`@InModule`, exigido por `verify:product-scope`);
  - `ProductAccessGuard` deja pasar solo a la empresa con un producto en servicio que corre sobre
    ese módulo.

Ninguna aplicación vertical existe todavía.

## Cómo se verifica

- `product-catalog.spec.ts`:
  - las definiciones, los requisitos y los dueños de cada capacidad;
  - la evidencia de lo que existe;
  - contra PostgreSQL, que un vertical en `ga` con capacidades faltantes impide el arranque en
    producción.
- `verify:architecture-docs`: la matriz de [15](../15-productos-verticales.md) coincide con el
  código.
