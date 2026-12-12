# Auditoría integral 2026-12-10 — Preparación para la República Dominicana

- **[INFORME.md](INFORME.md)** — informe completo (resumen ejecutivo, matrices, riesgos, roadmap, dictamen).
- **[evidencias/xsd/](evidencias/xsd/)** — prueba reproducible de conformidad de los e-CF contra los XSD oficiales de la DGII:
  - `reproducir.sh` — genera los XML con el constructor real del producto y los valida con `xmllint`.
  - `resultado-validacion.txt` — salida obtenida el 2026-12-10 (13 e-CF y ANECF fallan; ACECF valida).
  - `xml/` — los documentos generados.

- **[seguimiento/fase-1/](seguimiento/fase-1/)** — corrección del constructor e-CF (C-01, C-02, C-10): los diez tipos validan contra el XSD oficial; qué cambió y qué queda pendiente.

Commit auditado: `11a739e8`. Fecha de corte normativa: 9-dic-2026.

> **Superada por** la re-auditoría del 2026-12-12 sobre `48d9edbd`: [`../2026-12-12-reauditoria-integral-RD/`](../2026-12-12-reauditoria-integral-RD/README.md).
