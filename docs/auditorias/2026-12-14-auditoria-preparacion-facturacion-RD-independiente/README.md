# Auditoría independiente de preparación técnica para facturar en RD (14-dic-2026)

- `INFORME.md`: informe completo (resumen ejecutivo, matrices, riesgos, roadmap, dictamen).
- `evidencias/xml-firmados/`: 21 e-CF (10 tipos) y 3 RFCE generados y firmados con el código del commit `c99e9b32`, con un certificado de prueba autofirmado (`evidencias/certificado-prueba-autofirmado.pem`, solo la parte pública). Huellas en `evidencias/SHA256SUMS.txt`.
- `evidencias/semilla-testecf-*.xml`: semilla real obtenida de TesteCF y la misma firmada por el producto.
- `evidencias/scripts/verificar.sh`: valida los XML con el `xmllint` nativo contra los XSD oficiales y verifica las firmas con `signxml` (Python). Requiere `xmllint`, `python3`, `lxml` y `signxml`.
