# 07 · Localización

Decisión: [ADR-0013](adr/0013-localizacion.md). Un motor de localización internacional y un paquete
por país. No un bloque de código distinto por país, y ninguna regla fiscal improvisada donde no haya
validación jurídica y fiscal.

## 1. Arquitectura

```text
Núcleo neutral (contabilidad, ventas, compras, inventario, nómina…)
   │  pregunta por contratos: impuestos, documentos, numeración, declaraciones, nómina
   ▼
Registro de mercados  (apps/backend/api/src/app/markets/registry.ts)
   │
   ├── markets/do   República Dominicana      ├── markets/ar   Argentina
   ├── markets/us   Estados Unidos            ├── markets/cl   Chile
   ├── markets/mx   México                    ├── markets/pe   Perú
   ├── markets/co   Colombia                  ├── markets/pa   Panamá
   ├── markets/br   Brasil                    ├── markets/cr   Costa Rica
   ├── markets/gt   Guatemala                 └── EC, UY, PY, BO, VE, SV, HN, NI
```

Cada paquete implementa el mismo contrato (`MarketDefinition`): perfil, identidad y documentos de
identidad, impuestos y su determinación, documentos fiscales y numeración, compras, medios de pago,
facturación electrónica, declaraciones periódicas, nómina y seguridad social, plan de cuentas y tasas
oficiales. Lo que un país no tiene se declara `not-applicable`, no se finge.

Separación del núcleo: `verify:country-neutrality` prohíbe ramas por país en el código genérico
(baseline en cero). Una regla nueva de un país entra en su paquete o no entra.

## 2. Modelos fiscales distintos, no nombres distintos

ITBIS, IVA, ICMS/ISS, GST y *sales tax* **no** son el mismo impuesto con otro nombre. El motor admite:

| Diferencia | Ejemplo | Cómo se modela |
|---|---|---|
| Base imponible | El ISC entra en la base del ITBIS | Composición de impuestos por línea en el paquete |
| Jurisdicción subnacional | *Sales tax* por estado, condado y ciudad; nexo | Determinación por jurisdicción con origen o destino (`tax_jurisdictions`) |
| Exento frente a tasa cero | Exportación con derecho a crédito frente a exento sin él | `TaxTreatment` por línea (TAXED, ZERO_RATED, EXEMPT) |
| Retenciones | ITBIS e ISR retenidos (DO), regímenes configurables (MX, CO…) | Regímenes con vigencia (`tenant_withholding_regimes`) |
| Selectivos y tasas fijas por unidad | ISC, IEPS, ICE | Impuesto *ad valorem* más importe por unidad |
| Documentos | e-CF, CFDI, DIAN, SII, NF-e | Constructores por régimen en `markets/<cc>/einvoicing` y un outbox común |

## 3. Vigencia temporal

Una reforma legal no cambia retroactivamente una factura emitida el año anterior:

- Las reglas tienen fechas de vigencia: tasas de impuesto (`statutory_tax_rates`, con un disparador
  que impide vigencias solapadas), impuestos y jurisdicciones (`taxes`, `tax_jurisdictions`), tramos
  y aportes de nómina (`payroll_income_tax_brackets`, `payroll_statutory_contributions`,
  `payroll_statutory_references`, `payroll_company_parameters`), retenciones, motivos fiscales y
  tipos de documento de identidad.
- Cada documento **congela** lo que declaró: la tasa, el tratamiento y los códigos fiscales de cada
  línea quedan en la línea (`invoice_line_item.tax_rate`, `fiscal_codes`).
- Destino: cada paquete lleva una versión normativa (por ejemplo `DO-2026.2`) y cada documento
  registra con qué versión se calculó.

## 4. Estados de madurez

| Estado | Significado | Cómo se registra |
|---|---|---|
| **Foundation** | Estructura técnica preparada: el paquete existe con su contrato completo | El paquete en `markets/<cc>` y `verify:markets` (alta de una empresa en cada mercado) |
| **Implemented** | Lógica implementada y pruebas superadas | Nivel `implemented`, `needs-configuration` o `needs-credentials` en la cobertura que declara cada paquete (`markets/*/…coverage`) |
| **Validated** | Revisada por especialistas locales | Destino: registro de validación por capacidad (quién, cuándo, alcance, versión normativa) junto a la cobertura |
| **Certified / Authorized** | Certificada o autorizada cuando la autoridad lo exige | Destino: registro de la homologación (autoridad, fecha, ambiente, alcance) |

**Ningún país se comercializa hasta llegar a Validated en lo que vende, y a Certified donde la
autoridad lo exija.** La cobertura se muestra a la empresa al darse de alta, desde la misma
declaración del código.

## 5. Matriz de países (generada desde el código)

Leyenda: ✅ implementado · ⚙️ implementado, requiere configuración de la empresa · 🔑 implementado,
requiere credenciales o homologación del contribuyente · ◐ parcial · — no implementado ·
n/a no aplica · · sin declaración.

<!-- matriz-localizacion:inicio -->
| País | Contab. | Impuestos | e-factura | Declar. | Contab. electr. | Retenc. | Nómina | N. débito | Anulación |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| República Dominicana (DO) | ✅ | ✅ | 🔑 | ◐ | · | ✅ | ✅ | ✅ | ✅ |
| Estados Unidos (US) | ✅ | ⚙️ | n/a | — | · | n/a | — | ✅ | ✅ |
| México (MX) | ✅ | ✅ | 🔑 | · | ⚙️ | ⚙️ | — | ✅ | — |
| Colombia (CO) | ✅ | ✅ | 🔑 | — | · | ⚙️ | — | ✅ | ✅ |
| Chile (CL) | ✅ | ✅ | 🔑 | — | · | ⚙️ | — | ✅ | ✅ |
| Perú (PE) | ✅ | ✅ | 🔑 | — | · | ⚙️ | — | ✅ | — |
| Argentina (AR) | ✅ | ✅ | 🔑 | — | · | ⚙️ | — | ✅ | ✅ |
| Brasil (BR) | ✅ | ⚙️ | 🔑 | — | · | ⚙️ | — | ✅ | — |
| Ecuador (EC) | ✅ | ✅ | 🔑 | — | · | ⚙️ | — | ✅ | — |
| Uruguay (UY) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| Paraguay (PY) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| Bolivia (BO) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| Venezuela (VE) | ✅ | ✅ | n/a | — | · | ⚙️ | — | ✅ | ✅ |
| Panamá (PA) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| Costa Rica (CR) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| Guatemala (GT) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| El Salvador (SV) | ✅ | ✅ | — | — | · | ⚙️ | — | ✅ | ✅ |
| Honduras (HN) | ✅ | ✅ | n/a | — | · | ⚙️ | — | ✅ | ✅ |
| Nicaragua (NI) | ✅ | ✅ | n/a | — | · | ⚙️ | — | ✅ | ✅ |
<!-- matriz-localizacion:fin -->

Lectura (29-11-2026): los 19 paquetes están en **Foundation**. República Dominicana está en
**Implemented** en todas las capacidades salvo parte de las declaraciones. Están hechos el 606, 607,
608 y 609; faltan IT-1, IR-17 e IR-3. Ningún país está en **Validated** ni en **Certified**. El e-CF
está construido y requiere la certificación ante la DGII.

## 6. República Dominicana: condiciones para operar

Antes del lanzamiento comercial de VIRTEX Retail en República Dominicana:

| Requisito | Estado | Responsable |
|---|---|---|
| Comprobantes fiscales electrónicos (e-CF) emitidos, firmados y transmitidos | Construido; transmisión apagada en este entorno | Certificación ante la DGII con el certificado del contribuyente |
| Calendario de obligatoriedad del e-CF por tipo de contribuyente | Por confirmar | **Verificar con contador local** (Ley 32-23 y su reglamento) |
| Formatos 606, 607, 608 y 609 | Implementados | Validación por contador local |
| IT-1, IR-17 e IR-3 | No implementados | Fase 2 |
| Nómina (AFP, SFS, SRL, INFOTEP, ISR asalariados) | Implementada | Validación por contador local; archivo de la TSS por confirmar |
| Protección de datos personales | — | **Verificar con abogado local** (Ley 172-13) |
| Conservación de registros | — | Plazo del Código Tributario; **verificar con contador local** |

## 7. Avance en paralelo de los demás países

Los demás paquetes avanzan en paralelo con su propia validación y sin ramas en el núcleo. El orden
lo fija la comercialización. La propuesta nombra a EE. UU., México, Colombia, Brasil, Argentina,
Chile, Perú, Panamá, Costa Rica y Guatemala. Para cada país el camino es el mismo: Foundation,
Implemented con pruebas, Validated por un especialista local y Certified donde la autoridad lo pida.

Regenerar la matriz: `npm run architecture:localization-matrix -- --write`. La puerta
`verify:architecture-docs` falla si el documento no coincide con lo que el código declara.

## 8. El idioma de cada país

Decisión: [ADR-0028](adr/0028-idioma-por-pais.md). Cada país habla su variante: español dominicano
en República Dominicana, español de México en México, portugués de Brasil en Brasil, y así en cada
mercado.

| Pieza | Regla | Dónde |
|---|---|---|
| Idioma | Lo elige la persona: `es`, `en` o `pt` | Preferencia del usuario (`LanguageAxis.Interface`) |
| Variante | La da el país de la empresa: `<idioma>-<PAÍS>` (es-DO, es-MX, pt-BR, en-US…). Los términos legales y administrativos son de la empresa, no de quien lee | `markets/<cc>/profile.ts` (`locale`) |
| Base | Neutra: `es` es español latinoamericano neutro, `pt` portugués de Brasil ([ADR-0024](adr/0024-portugues-de-brasil.md)) y `en` inglés con ortografía de Estados Unidos | `libs/shared/locales/src/base/` |
| Parche de la variante | Solo lo que cambia en ese país, y solo para empresas de ese país. Sin parche para el par, rige la base: nunca el de otro país | `libs/shared/locales/src/regional/` |
| Terminología | Los términos en que el país difiere de la base, con su fuente. Una puerta exige adaptar cada cadena que los contiene | Registro por variante (entrega L1) |
| Formato | Fechas, números, monedas y orden alfabético con `Intl`, por la variante y las preferencias de la empresa y de la persona | `SUPPORTED_LOCALES`, `RegionalFormat` |

**Estado (30-11-2026).** El mecanismo de parches existe y lo aplican el cliente web, el POS y la API,
pero cubre muy poco: es-DO adapta 57 claves de 11.598, pt-BR 10, es-MX 8, en-US 1 y los demás 4 o 5.
Además, el parche de la variante neutra de un idioma (`en-US`, `pt-BR`) se aplica hoy a quien lee
en ese idioma en una empresa de otro país. Las entregas L1 a L4 de [12](12-hoja-de-ruta.md) lo
corrigen y completan: primero el mecanismo y es-DO, el mercado del piloto.
