# ADR-0013 · Paquetes de país versionados, vigencia temporal y estados de madurez

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [07](../07-localizacion.md), `docs/ARQUITECTURA_MERCADOS.md`

## Contexto

VIRTEX diseña e implementa desde el principio la localización de todos los países objetivo, aunque
los comercialice después. Ni un bloque de código por país ni reglas improvisadas sin validación.

## Decisión

1. Un **motor de localización** y un **paquete por país** con el mismo contrato (`MarketDefinition`):
   impuestos, facturación electrónica, documentos, nómina, seguridad social, retenciones, contabilidad
   local, monedas y formatos, declaraciones, integraciones gubernamentales, validaciones, calendarios
   fiscales y versiones normativas.
2. Modelos fiscales distintos para impuestos distintos; ningún concepto de un país se asume universal.
3. **Vigencia temporal**: las reglas tienen fechas y cada documento congela lo que declaró; una reforma
   no cambia lo emitido.
4. Cuatro estados por capacidad y país: **Foundation**, **Implemented**, **Validated** y **Certified /
   Authorized**. Nada se comercializa sin Validated, ni sin Certified donde la autoridad lo exija.
5. El núcleo financiero no contiene reglas de ningún país.

## Consecuencias

República Dominicana llega primero al estado que permite operar legalmente; los demás países avanzan
en paralelo y no se anuncian hasta su validación.

## Estado en el código

19 paquetes en `markets/<cc>`, cobertura declarada por capacidad en cada paquete y mostrada al alta,
reglas con fechas de vigencia (tasas de impuesto sin solapes, impuestos, jurisdicciones, tramos y
aportes de nómina, retenciones, motivos fiscales, tipos de documento de identidad), documentos que
congelan lo que declararon y `verify:country-neutrality` en cero. Sin versión normativa por documento
ni registro de validación o certificación.

## Cómo se verifica

`verify:country-neutrality`, `verify:markets`, `verify:provisioning` y `verify:architecture-docs`, que
compara la matriz de [07 §5](../07-localizacion.md) con lo que declara cada paquete.
