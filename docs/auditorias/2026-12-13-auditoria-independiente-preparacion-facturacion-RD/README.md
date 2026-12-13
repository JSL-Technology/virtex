# Auditoría independiente de preparación para facturar en RD — 13-dic-2026 (commit 006a5cdd)

- `INFORME.md`: dictamen completo (resumen ejecutivo, normativa, e-CF, emisor, PSFE, matrices, riesgos y roadmap).
- `MISION-10-10.md`: misión de ingeniería posterior. Matriz de hallazgos A-01 a A-07, cambios con evidencia, notas 0–10 por dimensión y acciones que requieren autorización.
- Hallazgos nuevos: **I-01** (ITBIS de la factura ≠ ITBIS del XML), **I-02** (`main` en rojo y sin ruleset), **I-03** (tabla sin clasificar en RLS).
- `evidencias/`: validación XSD con `xmllint`, firmas verificadas con `signxml`, aritmética, redondeo factura ↔ XML, verificaciones con base real, Jest y CI de `main`.
