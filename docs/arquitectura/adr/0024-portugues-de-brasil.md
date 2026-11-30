# ADR-0024 · Portugués de Brasil (pt-BR) como estándar del catálogo en portugués

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0013](0013-localizacion.md), [ADR-0028](0028-idioma-por-pais.md), [07](../07-localizacion.md)

## Contexto

El catálogo de textos tiene tres idiomas base (`es`, `en`, `pt`). El portugués mezcla dos normas:
muchas cadenas usan formas de Portugal («ficheiro», «Introduza», «telemóvel», «Registe», «utilizador»,
«palavra-passe») donde un usuario brasileño espera «arquivo», «Digite», «celular», «Registre»,
«usuário», «senha». Brasil es el mercado lusófono de VIRTEX.

## Decisión

1. El idioma base `pt` del catálogo es **portugués de Brasil**. Todas sus cadenas siguen la norma
   brasileña: vocabulario, tratamiento («você») y ortografía del Acuerdo de 1990, tal como se aplica
   en Brasil.
2. Al formatear —fechas, números, monedas, `Intl`— se usa la etiqueta `pt-BR`. El código `pt` sigue
   siendo la clave del catálogo.
3. Si un día se vende en Portugal, su variante es un **parche regional** sobre `pt`, como los demás
   parches regionales del catálogo. Nunca un segundo catálogo base.
4. Una regla de `verify-catalogues.mjs` rechaza las formas propias de Portugal en `pt`, para que la
   normalización no retroceda.

## Consecuencias

La normalización de todo el catálogo es la entrega L4 del idioma por país
([ADR-0028](0028-idioma-por-pais.md), [12](../12-hoja-de-ruta.md)). Toda cadena nueva en portugués
se escribe ya en pt-BR.

## Estado en el código

Mezcla de normas en `libs/shared/locales/src/base/*.json` (por ejemplo `accounts_payable.json`,
`auth.json`, `common.json`). No hay regla que lo impida.

## Cómo se verifica

`verify-catalogues.mjs` con la regla de formas de Portugal, en CI. Revisión de muestra por un
hablante nativo de Brasil antes del lanzamiento en ese mercado.
