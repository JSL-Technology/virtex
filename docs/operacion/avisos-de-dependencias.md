# Avisos de seguridad de las dependencias

Un aviso se publica sobre código que nadie ha tocado. Por eso se vigila en dos momentos: cuando
alguien propone un cambio, y todos los días aunque nadie proponga nada.

## Qué lo vigila

| Cuándo | Qué | Dónde |
|---|---|---|
| En cada pull request | Las dos puertas: `verify:dependency-advisories` (los archivos de bloqueo de npm y de PyPI) y `verify:desktop-supply-chain` (Electron y lo que viaja en el instalador). | `.github/workflows/ci.yml` |
| Cada día, sobre `main` | Las mismas dos puertas. Si una falla, abre una incidencia con la etiqueta `supply-chain`, la mantiene al día y la cierra cuando ambas pasan. | `.github/workflows/supply-chain.yml` |
| Al publicarse una versión que corrige | Dependabot abre el pull request. | `.github/dependabot.yml` |

## La regla

Un aviso se corrige o se acepta por escrito. Un aviso crítico, o uno sin calificar, nunca se acepta.

Las aceptaciones están en `tools/supply-chain/accepted-advisories.json`. Cada una dice por qué no
estamos expuestos, qué impide corregirlo, quién carga el paquete y hasta cuándo vale: 90 días como
máximo para un aviso alto y 180 para los demás. La puerta falla cuando vence, cuando aparece otro
paquete que lo carga y cuando el aviso sube de gravedad.

## Qué hacer cuando la puerta falla

1. **Mira quién trae el paquete:** `npm explain <paquete>`. Si nadie lo usa, quítalo. Es la mejor
   corrección: `@nestjs-modules/mailer` instalaba 169 paquetes para enviar un correo.
2. **Actualiza dentro del rango declarado**, sin tomar versiones de hoy mismo:

   ```bash
   npm update <paquete> --before=<fecha de hace tres días>
   ```

   La mayoría de las publicaciones maliciosas se retiran en ese plazo. Una corrección crítica no espera.
3. **Si quien lo carga fija otra versión**, usa `overrides` en `package.json`, limitado a ese
   paquete, y comprueba que sigue funcionando: compila las tres aplicaciones y corre las pruebas.
   `apps/desktop` tiene su propio `package.json` y su propio archivo de bloqueo.
4. **Si no hay corrección**, comprueba en el código instalado que la función vulnerable no se
   ejecuta y escribe la aceptación. Si se ejecuta, el paquete se sustituye.
5. Corre `npm run verify:dependency-advisories`, `npm run verify:desktop-supply-chain`,
   `npm run verify:supply-chain-policy` y `npm run verify:package-families`.
