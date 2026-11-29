# ADR-0007 · RBAC + ABAC + políticas contextuales

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [05 §2](../05-seguridad-y-cumplimiento.md), [02 §5-7](../02-tenencia-y-datos.md)

## Contexto

Los permisos se evalúan hoy por empresa, sucursal y recurso. Con productos, organizaciones y
grupos, la decisión necesita más contexto sin dispersarse por el código.

## Decisión

1. **RBAC** para lo que una persona puede hacer por su función; **ABAC** para las condiciones del
   recurso y del actor (sucursal, importe, estado, dueño); **políticas contextuales** para el riesgo
   (método de autenticación, antigüedad del step-up, dispositivo, red).
2. Dimensiones de la decisión: organización, empresa legal, sucursal, **producto** y recurso.
3. Mínimo privilegio y denegar por defecto. Separación de funciones con reglas de incompatibilidad
   evaluadas al asignar y al ejecutar.
4. Una sola función de decisión, en el servidor; el cliente solo oculta.
5. Nadie delega un permiso que no tiene.

## Consecuencias

Cada ruta declara su permiso y, si es sensible, su step-up; las políticas viven junto al dominio que
protegen. El producto se convierte en parte del permiso cuando existan varios productos.

## Estado en el código

Permisos con espacios de nombres y comodines (`libs/shared/util-auth`), políticas `IPolicy`, acceso
por sucursal, roles de plataforma, step-up por permiso, delegación verificada. Sin la dimensión
producto ni reglas de incompatibilidad declaradas.

## Cómo se verifica

`verify:step-up-coverage`, `verify:role-assignment`, pruebas de 403 en los verificadores vivos (por
ejemplo, el miembro sin permiso de baja en `verify:fixed-assets`) y, en la fase 1, pruebas de 403 por
producto.
