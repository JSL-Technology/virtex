# Registro de cambios hechos por la auditoría

## 2026-12-09 · Sesión 1

**Antes de modificar:** rama `ccr-57149fa1-zpxb45`, commit `df1edb40`, árbol limpio, sin cambios sin confirmar.

**Código del producto:** sin cambios. Ninguna corrección estaba autorizada; todas las que se
proponen figuran en BRECHAS_Y_CORRECCIONES.md y PLAN_DE_CERTIFICACION.md.

**Archivos añadidos (todos en `docs/`):**

| Ruta | Tipo | Riesgo |
| --- | --- | --- |
| `docs/auditoria-dgii/**` | Expediente: informes, matriz, registros, logs, hashes | Ninguno (documentación) |
| `docs/auditoria-dgii/PRUEBAS/scripts/ecf-xml-probe.ts` | Script de evidencia: genera XML de muestra con el constructor real, con datos ficticios | Ninguno: no forma parte de ningún proyecto Nx ni de CI |
| `docs/dgii/README.md`, `manifiesto.tsv`, `descargar-documentacion.sh`, carpetas con `.gitkeep` | Estructura y herramienta para guardar la documentación oficial | Ninguno; el script solo se ejecuta si usted lo lanza |

**Entorno (fuera del repositorio):** PostgreSQL 16 en `/var/lib/postgresql/virtex-test` y Redis 7,
ambos locales y desechables en el contenedor de la sesión. No se tocó ninguna base real.
