# ADR-0014 · Aplicaciones por vertical, subdominios y catálogo de productos

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [08](../08-aplicaciones-y-experiencia.md), [ADR-0006](0006-identidad-central-oidc.md)

## Contexto

Una interfaz genérica que oculta menús según la licencia no da a cada industria la experiencia que
necesita: Retail pide velocidad de caja, Factory planificación, Health privacidad y flujos clínicos.

## Decisión

1. Una familia de aplicaciones Angular: `app.` (Workspace), `auth.` (autenticación), `retail.`,
   `trade.`, `food.` y un subdominio por producto.
2. Biblioteca de diseño y componentes compartida; navegación, flujos y densidad propios de cada
   producto.
3. Cada aplicación evoluciona y se despliega por separado, sobre la misma identidad y el mismo
   backend.
4. Un **catálogo de productos** con estado de despliegue y disponibilidad es la única fuente de lo que
   se anuncia; ninguna URL de producto se escribe en el código del cliente.

## Consecuencias

Más proyectos de cliente que mantener; a cambio, cada producto compite con el líder de su industria
en su propio terreno.

## Estado en el código

`client-web` (ERP completo), `pos` y `desktop`. El lanzador que anunciaba seis productos
inexistentes se eliminó (PLAT-01).

El catálogo existe desde la entrega 1.4a:

- los códigos de producto, compartidos (`PRODUCT_CODES`): la suite y los doce verticales;
- el ciclo de vida, en `control_plane.products`;
- los módulos de cada producto y las capacidades compartidas sin las que no puede estar disponible
  (`PRODUCT_DEFINITIONS`, [ADR-0025](0025-marco-de-producto-vertical.md));
- lo que despliega cada celda, en su configuración (`CELL_CODE`, `FRONTEND_URL`, `PRODUCT_URLS`),
  comprobado al arrancar.

Desde la entrega 1.4c, la API lo ofrece a la empresa: `GET /api/v1/catalog/products` trae solo lo
desplegado, habilitado y en un ciclo de vida que se puede mostrar, con su dirección y si está en
servicio ([08 §3](../08-aplicaciones-y-experiencia.md)). Falta el lanzador del Workspace (1.3).

## Cómo se verifica

`verify:advertised-products` rechaza URLs de producto codificadas en las aplicaciones. En la fase 1,
una prueba de que el lanzador del Workspace solo muestra productos desplegados y habilitados.
