# ADR-0028 · Idioma por país: cada mercado habla su variante

**Estado:** Aceptada · 2026-11-30
**Decide:** responsable del producto (el requisito); dirección técnica (el diseño, [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0013](0013-localizacion.md), [ADR-0024](0024-portugues-de-brasil.md), [07 §8](../07-localizacion.md), [12](../12-hoja-de-ruta.md)

## Contexto

El responsable del producto pidió que cada país tenga su propio idioma: español dominicano en
República Dominicana, español de México en México, y así en cada mercado.

**Lo que ya existe:**
- Tres catálogos base: `es`, `en` y `pt`.
- Un formato regional por país con `Intl`, de `SUPPORTED_LOCALES` en `@virtex/shared/types`.
- La variante que declara cada mercado en `profile.locale` (`markets/<cc>/profile.ts`).
- Un parche por variante en `libs/shared/locales/src/regional/`, con solo lo que cambia. Lo aplican
  el cliente web, el POS y la API.

**Tres defectos:**
1. **Cobertura sin medida.** Los parches cubren muy poco de las 11.598 claves del catálogo: es-DO 57,
   pt-BR 10, es-MX 8, en-US 1 y los demás 4 o 5. Nada registra en qué términos difiere cada país, y ninguna puerta
   exige adaptarlos. Una clave nueva con «aguinaldo» se ve igual en Santo Domingo, donde se dice
   «regalía pascual».
2. **Términos legales de otro país.** Cuando el par idioma del lector × país de la empresa no tiene
   variante, se aplica el parche de la variante neutra de ese idioma, y esa variante es la de un
   país (`en-US`, `pt-BR`). Quien lee en portugués en una empresa dominicana ve «CNPJ», «NIT / PIS»
   y «décimo terceiro salário». Quien lee en inglés ve «Social Security Number».
3. **Invisible.** El selector ofrece «Español» y no dice qué variante rige.

## Decisión

1. **La variante la da el país de la empresa; el idioma lo elige la persona.**
   - Una empresa dominicana se lee en es-DO.
   - Quien eligió inglés la lee en inglés, con los términos de República Dominicana.
   - Los términos legales y administrativos (RNC, NCF, ITBIS, regalía pascual, TSS) son del país de
     la empresa, no de quien lee.
2. **Los catálogos base son neutros.**
   - `es` es español latinoamericano neutro (es-419).
   - `pt` es portugués de Brasil ([ADR-0024](0024-portugues-de-brasil.md)).
   - `en` es inglés con ortografía de Estados Unidos.

   Ninguna cadena base usa la palabra de un país donde los países difieren. Tampoco usa formas de
   España en `es` ni de Portugal en `pt`.
3. **Una variante por par idioma × país** (`<idioma>-<PAÍS>`), como parche que solo nombra lo que
   cambia.
   - Se aplica únicamente a las empresas de ese país.
   - Si el par no tiene variante, rige la base neutra. Nunca el parche de otro país.
   - El formato (`Intl`) se resuelve aparte y conserva su respaldo neutro: un número puede escribirse
     como en Estados Unidos sin que una empresa dominicana hable de «Social Security Number».
4. **Un registro de terminología por variante**, con los términos en que ese país difiere de la base
   y la fuente de cada uno (la ley o el uso). Una puerta exige que toda cadena base que contenga un
   término registrado esté adaptada en la variante, y que la adaptación ya no lo contenga. Una clave
   nueva que diga «aguinaldo» falla hasta que es-DO diga «regalía pascual».
5. **Todas las superficies resuelven igual**: el cliente web, el POS, el escritorio, los mensajes de
   la API, los correos, los PDF y las exportaciones. Hay una sola función de resolución y una prueba
   por superficie.
6. **La variante se ve.** El selector y el perfil la muestran en su propio idioma: «Español
   (República Dominicana)», «Português (Brasil)».
7. **Lo regulatorio se verifica.** Un término que nombra un concepto legal (un impuesto, una
   prestación, un documento) se verifica con contador o abogado local antes de declararlo.

## Consecuencias

- Cada mercado nuevo trae su variante y su terminología, igual que trae sus impuestos.
- El contenido se adapta por entregas ([12](../12-hoja-de-ruta.md), «Idioma por país»):
  - **L1:** el mecanismo (resolución por par, registro, puerta, selector, una prueba por superficie);
  - **L2:** es-DO completo, el mercado del piloto;
  - **L3:** las otras dieciséis variantes del español y es-US;
  - **L4:** pt-BR, que es la normalización de [ADR-0024](0024-portugues-de-brasil.md), y en-US.
- Un parche existente con términos de un país, aplicado hoy a lectores de otros países, deja de
  aplicarse fuera de él. Es el arreglo del defecto 2: nadie pierde un término de su propio país.

## Estado en el código

**Lo que existe:**
- `SUPPORTED_LANGUAGES`, `SUPPORTED_LOCALES`, `resolveLocale` y `LanguageAxis` en
  `libs/shared/types/src/lib/i18n/locale.contract.ts`.
- `profile.locale` en los 19 mercados.
- Los 19 parches de `libs/shared/locales/src/regional/`, construidos por
  `tools/i18n/build-catalogues.mjs`.
- La aplicación de los parches en `translate-loader.ts` y `regional-locale.effect.ts` (cliente web),
  en el POS y en `i18n.service.ts` (API).

**Lo que falta:** todo lo de L1 a L4.

## Cómo se verifica

- La puerta de terminología, en CI:
  - cada variante adapta toda cadena base que contiene uno de sus términos;
  - `es` no tiene formas de España;
  - `pt` no tiene formas de Portugal ([ADR-0024](0024-portugues-de-brasil.md)).
- Una prueba de resolución: el parche de un país no se aplica a una empresa de otro, en cada
  superficie.
- Revisión de una muestra por un hablante nativo de cada país antes de abrir el mercado.
