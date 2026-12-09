# ADR-0015 · Pruebas obligatorias, controles de arquitectura y criterios de salida

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [09](../09-calidad-y-confiabilidad.md)

## Contexto

Que las pantallas funcionen o que pasen las pruebas unitarias no significa que una capacidad esté
lista para clientes que confían en ella su dinero y su cumplimiento fiscal.

## Decisión

1. Pruebas obligatorias: unitarias, integración, contratos, E2E, seguridad, rendimiento, carga,
   estrés, resiliencia, recuperación y arquitectura ([09 §1](../09-calidad-y-confiabilidad.md)).
2. Criterios de salida de toda capacidad: funcional, integridad, seguridad, recuperación,
   observabilidad, localización, documentación y puertas ([09 §2](../09-calidad-y-confiabilidad.md)).
3. Ninguna prueba se desactiva para pasar la integración.
4. El aislamiento se prueba como lo vive producción, con el rol `virtex_app`.

## Consecuencias

Publicar cuesta más; lo publicado no se rompe en producción por lo que una prueba habría detectado.

## Estado en el código

369 suites de API contra PostgreSQL, 255 de cliente, verificadores vivos como dueño y como
`virtex_app`, unas 50 puertas en `ci.yml`. Faltan carga, estrés, resiliencia, recuperación y E2E de
navegador.

## Cómo se verifica

Las puertas en CI y la lista de criterios en la revisión de cada capacidad.
