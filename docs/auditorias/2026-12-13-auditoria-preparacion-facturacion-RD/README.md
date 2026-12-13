# Auditoría de preparación para facturar en RD — 13-dic-2026 (commit e1bec785)

- `INFORME.md`: dictamen completo (resumen ejecutivo, normativa, e-CF, emisor, PSFE, matrices, riesgos y roadmap).
- `evidencias/xsd-validacion-e1bec785.txt`: 23/23 XML contra los XSD oficiales con `xmllint`.
- `evidencias/aritmetica-xml-e1bec785.txt`: coherencia aritmética de los mismos XML, con un script independiente.
- `evidencias/verificaciones-base-real.txt`: 255 migraciones y 12 `verify:*` con PostgreSQL 16 y Redis reales.
- `evidencias/jest-modulos-fiscales.txt`: 105 suites y 1.752 pruebas de los módulos fiscales.
