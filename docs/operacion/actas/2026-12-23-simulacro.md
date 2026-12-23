# Acta del simulacro de recuperación

**Resultado: superado.** 2026-12-23 15:43 UTC, commit `c0a2330b`.

| Medida | Valor | Objetivo |
|---|---|---|
| RPO: escrituras confirmadas que se perdieron | 8.3 s | ≤ 300 s |
| RTO: del desastre a la API lista | 17.8 s | ≤ 3600 s |
| de ello, recuperar la base | 0.6 s | — |
| Tamaño de la base | 33 MB | — |
| Archivado del registro de transacciones | cada 10 s | — |
| Ventas antes del desastre, y recuperadas | 118, y 76 | — |

| Comprobación | Resultado |
|---|---|
| números fiscales apartados | ✓ sí |
| contraseñas de los roles cambiadas | ✓ sí |
| la contraseña anterior ya no entra | ✓ sí |
| la API arranca | ✓ sí |
| RPO ≤ 300 s | ✓ 8.3 s |
| RTO ≤ 3600 s | ✓ 17.8 s |
| tablas con aislamiento por empresa | ✓ 208 |
| protecciones de la base activas | ✓ 271 |
| números fiscales repetidos | ✓ 0 |
| números de ventas perdidas que se volverían a emitir | ✓ 0 |
| rangos por detrás de un número usado | ✓ 0 |
| asientos que no cuadran | ✓ 0 |
| páginas e índices íntegros | ✓ sí |
| una copia lógica de lo recuperado se restaura | ✓ sí |
| se vuelve a facturar | ✓ sí |
| clientes un instante antes del error, y renombrados | ✓ 1 0 |

Medido en una máquina de pruebas, con el procedimiento y el producto reales. No mide la recuperación del proveedor ni una base del tamaño de producción.
