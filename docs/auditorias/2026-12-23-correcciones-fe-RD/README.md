# Correcciones a la auditoría y a la QA de facturación electrónica RD (23-dic-2026)

- **Informe:** [INFORME.md](INFORME.md): qué se hizo con cada hallazgo, con sus commits, sus pruebas y sus figuras.
- **Resultado:** 42 de los 49 hallazgos corregidos y probados, 3 hechos en el repositorio y pendientes de aplicar o medir fuera, y 4 que dependen de terceros o de una decisión de la empresa. **El producto sigue sin estar listo para facturar en producción:** falta, entre otras cosas, la certificación ante la DGII (R-01).
- **Informes que responde:** [`../2026-12-18-auditoria-integral-fe-RD-c99e9b32/`](../2026-12-18-auditoria-integral-fe-RD-c99e9b32/) y [`../2026-12-19-qa-fe-RD-c99e9b32/`](../2026-12-19-qa-fe-RD-c99e9b32/).
- **Montaje de las capturas:** API, web y POS levantados en local sobre la misma base de la QA (`virtex_qa`), con el código corregido.
- **Autoridad fiscal:** el mismo **simulador local de la DGII** de la QA. Ningún resultado es una respuesta real de la DGII.

La evidencia se verifica con `cd evidencias && sha256sum -c SHA256SUMS.txt`.

## Contenido de `evidencias/`

| Carpeta o archivo | Qué es |
| --- | --- |
| `capturas/` | Las figuras del informe, en PNG. Se tomaron con Playwright y Chromium a 1440 × 900 y doble densidad, y se redujeron a 256 colores para que pesen menos: el contenido no está retocado |
| `descargas/` | Lo que entregó la aplicación en ese recorrido: el PDF de la factura E310000000031 (figura 8) y el borrador del IT-1 de diciembre de 2026 |
| `SHA256SUMS.txt` | La huella de cada archivo |

### Lo que no se archivó y por qué

- **Los guiones del recorrido** son variaciones del arnés ya archivado en `../2026-12-19-qa-fe-RD-c99e9b32/evidencias/arnes/`.
- **La sesión del navegador, las claves privadas y las contraseñas de prueba**, por las mismas razones que en la QA.
- **La salida de las suites y de los controles**: se repite con los comandos de la sección 9 del informe, y CI la conserva en cada ejecución.
