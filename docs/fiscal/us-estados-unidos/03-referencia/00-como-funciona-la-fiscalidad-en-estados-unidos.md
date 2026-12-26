# Cómo funciona la fiscalidad y la "facturación" en Estados Unidos

> Documentos IRS en `01-irs-forms/`. Contexto crítico: **EE. UU. NO tiene factura electrónica fiscal obligatoria ni un formato nacional de comprobante** como el resto de países de este expediente.

## Diferencias fundamentales con LatAm
- **No existe autoridad de validación de facturas** ni NCF/CFDI/DTE. Una factura comercial (invoice) es un documento libre entre privados; no se "autoriza" ante el gobierno.
- El impuesto al consumo es el **Sales & Use Tax**, de nivel **estatal y local** (no federal), con ~11.000 jurisdicciones y reglas de **nexus** (económico desde *South Dakota v. Wayfair*, 2018).
- Lo que sí reporta el negocio al **IRS** (federal) son **declaraciones de renta** e **information returns** (serie 1099) sobre pagos a terceros.

## Documentos fiscales relevantes (`01-irs-forms/`)
| Formulario | Uso |
|---|---|
| **W-9** | Solicitud del TIN/EIN del proveedor (equivalente funcional a pedir el "RNC/RUC") |
| **W-8BEN** | Estatus de extranjero (pagos a no residentes) |
| **1099-NEC** + instrucciones | Reporte de pagos a contratistas (≥ USD 600) |
| **1099-K** | Pagos por tarjeta/plataformas (procesadores) |
| **1040** | Declaración de renta individual |

## Sales Tax (nivel estatal) — `02-sales-tax/`
- No hay esquema XML nacional. Cada estado define tasas, exenciones y presentación.
- Marco de armonización voluntario: **SST** (Streamlined Sales and Use Tax Agreement), ~24 estados miembros, con *certified service providers* (CSP) y el formato **SER** (Simplified Electronic Return).
- E-invoicing emergente (B2B): iniciativa **DBNAlliance** (Digital Business Networks Alliance) con intercambio tipo **Peppol**, aún **no obligatorio**.

## Qué implica para el SaaS (driver USA)
1. **No** generar NCF/CFDI ni enviar a una autoridad: la "factura" es un PDF/registro libre.
2. **Motor de sales tax** por jurisdicción (tasa por dirección/código postal + reglas de producto/exención) — típicamente vía un proveedor (Avalara/TaxJar) o tablas estatales.
3. Captura de **W-9/W-8** de proveedores y emisión de **1099** (information returns) a fin de año.
4. Identificador fiscal = **EIN** (negocios) / **SSN/ITIN** (personas) — de ahí el `taxIdLabel` "EIN/SSN" del driver.
5. Opcional/futuro: soporte Peppol/DBNA para B2B.

## Nota
Este directorio recoge los **documentos federales canónicos** del IRS. La normativa de sales tax es por estado; incorporar las tablas del/los estado(s) donde el cliente tenga nexus.
