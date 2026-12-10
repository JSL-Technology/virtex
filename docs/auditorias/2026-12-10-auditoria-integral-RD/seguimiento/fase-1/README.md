# Seguimiento — Fase 1: constructor e-CF conforme al XSD oficial

Fecha: 2026-12-10 · Rama: `claude/software-audit-dominican-republic-usb7d0` · Hallazgos atendidos: **C-01**, **C-02**, **C-10** (parcial)

## Resultado

Los **diez tipos de e-CF** (31, 32, 33, 34, 41, 43, 44, 45, 46 y 47) generados por el constructor del producto
**validan contra los XSD oficiales de la DGII**. Son 18 documentos, que cubren:

- contado y crédito; tasas 18 %, 16 %, 0 % y exento; descuento por línea; cantidades fraccionarias;
- moneda extranjera; retenciones de ITBIS e ISR; propina legal; ISC; descuento global;
- consumo anónimo y con comprador; notas de débito y crédito; compras; gastos menores; regímenes especiales;
  gubernamental; exportación; pagos al exterior.

La validación se comprobó de tres formas independientes:

| Verificación | Motor | Resultado |
|---|---|---|
| `ecf-xsd-conformance.spec.ts` (jest, en CI) | libxml2 (wasm) | 18/18 válidos + 12 pruebas de semántica por tipo |
| `npm run verify:ecf` | libxml2 (wasm) | el e-CF 31 valida **sin firmar y firmado** con certificado real |
| `reproducir.sh` (esta carpeta) | `xmllint` nativo 2.9.14 | 18/18 `validates` → `resultado-validacion.txt` |

Hasta este cambio, la evidencia `../../evidencias/xsd/` mostraba **0 de 10 tipos válidos**. Esa evidencia reproduce
el commit auditado `11a739e8`; ejecutada sobre esta rama, sus casos antiguos fallan antes de generar XML, porque
el constructor ahora rechaza entradas sin sentido fiscal (por ejemplo, ITBIS en un E43).

## Qué cambió

1. **El orden y la presencia de los elementos salen del XSD de cada tipo** (`dgii-xsd.ts`), no de una transcripción
   manual. Si un elemento no existe en el tipo, se rechaza con `EcfBuildError`; si falta uno obligatorio, también.
   Corregido:
   - `IndicadorEnvioDiferido=0` (el XSD solo admite `1`);
   - `CorreoEmisor` duplicado en `InformacionesAdicionales`;
   - `Paginacion` sin `Pagina`;
   - `FechaVencimientoSecuencia` en E32/E34, y `IndicadorNotaCredito` ausente en E34 (ahora se calcula: más de 30 días);
   - `Retencion` por línea en E41/E47;
   - `Comprador` en E43;
   - `SubDescuentoPorcentaje` vacío.
2. **Validación XSD obligatoria en el pipeline de emisión** (`DgiiSchemaValidatorService`, `dgii.adapter.ts`).
   - Ocurre después de las reglas de negocio y antes de firmar.
   - Un documento que el esquema rechaza no se firma ni se transmite.
   - El usuario ve el motivo traducido (es/en/pt).
   - Los XSD se empaquetan con la API (`dist/.../dgii-xsd/`) desde `docs/fiscal/.../05-xsd`.
   - Dos defectos de los XSD oficiales se corrigen solo en memoria, y con aserción. Son el espacio inicial en un
     nombre de tipo del e-CF 31 y `(?:` en ACECF.
3. **Montos con la semántica del *Formato e-CF v1.0*:**
   - `IndicadorMontoGravado=0`, porque los precios nunca incluyen ITBIS; antes decía `1`.
   - `TotalITBISn = MontoGravadoIn × tasa`, la fórmula que recalcula la DGII.
   - Propina legal como impuesto adicional **001**, en lugar de un `MontoPropinaLegal` que no existe en el XSD.
   - ISC por su código de la Tabla I, en lugar de un elemento de ítem que ningún XSD tiene.
   - Descuento global en `DescuentosORecargos` por tasa, en lugar de `MontoNoFacturable`, que significa otra cosa.
4. **Moneda extranjera:**
   - Los totales se expresan en pesos y los montos en la divisa en `OtraMoneda` / `OtraMonedaDetalle`.
   - Antes una factura en USD declaraba sus dólares como pesos.
5. **Catálogos oficiales (C-02):**
   - **Provincias y municipios:** los 582 códigos de 6 dígitos del XSD (`dgii-territorial-codes.ts`, con prueba de
     deriva contra los 10 XSD). Se aceptan los códigos antiguos de 2 o 4 dígitos ya guardados. Un municipio
     desconocido se omite; antes se declaraba la cabecera de la provincia.
   - **Unidades de medida:** corregidas (antes `KG→1`, que es «Barril»; ahora `21`, «Kilogramo»).
   - **Formas de pago:** corregidas (antes permuta `5` y bonos `6`, invertidos; «otras» era `7`, que es nota de crédito).
6. **`verify:ecf` ya no afirma conformidad sin comprobarla (C-10):** valida contra el XSD y declara lo que no cubre.

## Cambios de comportamiento a comunicar

- **Líneas con ISC:** se rechazan con un mensaje claro. El producto guarda el monto del ISC pero no su código de la
  Tabla I (006–039). Antes se transmitían con un XML que la DGII rechazaba.
- **Tipos exentos o de tasa cero por definición:** un E43, E44 o E47 con ITBIS, o un E46 con ITBIS, se rechaza
  antes de firmar.
- **Formas de pago:** cambian los códigos de permuta, bonos y «otras».

## Lo que esta fase NO resuelve

- **Validar el XSD no equivale a la aceptación de la DGII.** Las reglas de negocio del *Formato e-CF* que van más
  allá del esquema están cubiertas solo en parte: cuadres con tolerancia, montos contra el e-CF modificado, tasas
  vigentes de ISC. La prueba definitiva es la **certificación en TesteCF/CerteCF (C-09)**.
- **Interpretaciones a confirmar durante la certificación:**
  - la propina legal como código 001 repartido entre las líneas;
  - el `Comprador` vacío en el E32 anónimo, que el XSD exige como elemento;
  - la reexpresión del precio cuando la cantidad tiene más de 2 decimales.
- **Pendientes de la Fase 1 que no son el constructor** (estado actualizado en [`../README.md`](../README.md)):
  - **C-03:** RFCE, host `fc.dgii.gov.do` y umbral de RD$250 000;
  - **C-04:** servicios de receptor y ARECF;
  - **C-05:** estructura de ANECF; su constructor sigue fuera del XSD;
  - **C-06:** e-CF en el POS;
  - **C-07:** Ley 30-26 y NG 02-2026;
  - CI en rojo por migraciones duplicadas.
