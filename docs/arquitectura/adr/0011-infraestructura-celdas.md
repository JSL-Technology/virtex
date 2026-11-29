# ADR-0011 · Cloud agnóstica, IaC, plano de control y celdas

**Estado:** Aceptada · 2026-11-29 · su punto 5 lo sustituye [ADR-0020](0020-aws-proveedor-cloud.md): AWS como proveedor principal
**Decide:** responsable del producto
**Relacionados:** [06](../06-infraestructura-y-operacion.md), [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0016](0016-confiabilidad-y-observabilidad.md)

## Contexto

VIRTEX se despliega hoy en un solo origen, sin infraestructura como código, regiones ni recuperación
probada. Debe crecer a varias regiones y ofrecer aislamiento dedicado sin construir otra plataforma.

## Decisión

1. Infraestructura declarativa con **Terraform**, contenedores Docker, CI/CD con controles de calidad
   y seguridad, gestión central de secretos, KMS, copias inmutables con recuperación puntual,
   restauraciones probadas, despliegues progresivos con reversión y observabilidad centralizada.
2. **Plano de control global** (organizaciones, suscripciones, aprovisionamiento, catálogo de
   regiones, ubicación de tenants) y **celdas** regionales con capacidad y límites definidos.
3. Tres niveles de aislamiento con el mismo producto: **pool**, **bridge** y **silo**.
4. Kubernetes cuando la arquitectura y la operación lo justifiquen, con un ADR.
5. Ningún proveedor fijado hasta la evaluación formal; la IaC común no depende de ninguno.

## Consecuencias

Una incidencia en una celda no alcanza a las demás; un cliente enterprise recibe infraestructura
dedicada sin un producto distinto. La región inicial sirve a República Dominicana.

## Estado en el código

CI en GitHub Actions; `docker-compose.test.yml` y la imagen del motor de IA. Sin IaC, CD, regiones ni
celdas.

## Cómo se verifica

`terraform validate` y análisis de políticas en CI cuando exista la IaC; ejercicios de restauración
medidos ([06 §8](../06-infraestructura-y-operacion.md)).
