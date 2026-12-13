# Auditoría independiente de preparación para facturar en RD — 13-dic-2026 (commit 006a5cdd)

- `INFORME.md`: dictamen completo (resumen ejecutivo, normativa, e-CF, emisor, PSFE, matrices, riesgos y roadmap).
- Hallazgos nuevos: **I-01** (ITBIS de la factura ≠ ITBIS del XML), **I-02** (`main` en rojo y sin ruleset), **I-03** (tabla sin clasificar en RLS).
- `evidencias/`: validación XSD con `xmllint`, firmas verificadas con `signxml`, aritmética, redondeo factura ↔ XML, verificaciones con base real, Jest y CI de `main`.
