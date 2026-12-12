# Re-auditoría integral 2026-12-12: preparación para la República Dominicana

- **[INFORME.md](INFORME.md)**: informe completo (resumen ejecutivo, matrices, riesgos, roadmap, dictamen).
- **[evidencias/](evidencias/)**:
  - `reproducir.sh`: regenera con el constructor real los e-CF de los 10 tipos y los RFCE, y los valida con `xmllint` nativo contra los XSD oficiales.
  - `resultado-validacion.txt`: 23/23 válidos (commit `48d9edbd`).
  - `xml/`: los documentos generados.
  - `verificaciones.txt`: 19 verificaciones del sistema contra PostgreSQL real, suite Jest, `npm audit`, estado del CI y la medición del hallazgo H-03.

Commit auditado: `48d9edbd` (HEAD de `main`, 2026-12-12). Fecha de corte normativa: 9-dic-2026, con nota sobre hechos oficiales posteriores (§4.1).
Calificación: **5,6 / 10**, **MVP EN DESARROLLO (avanzado)**. Antes, el 10-dic: 4,5.
