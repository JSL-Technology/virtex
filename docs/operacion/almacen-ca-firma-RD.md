# Almacén de CA acreditadas para la firma digital (República Dominicana)

> Cierra el hallazgo **N-05** de la auditoría independiente del 12-dic-2026.
> Herramienta: `tools/trust/build-ca-bundle.mjs`. Comprobación de arranque: `einvoicing/services/signing-trust-store.check.ts`.

## 1. Para qué sirve y qué pasa sin él

`SIGNING_TRUSTED_CA_BUNDLE_DO` apunta a un archivo PEM con las autoridades de certificación que la República Dominicana acredita. Con ese archivo Virtex:

- acepta o rechaza el certificado de firma (`.p12`) que sube cada empresa: la cadena tiene que llegar a una de esas CA y el titular tiene que ser el RNC de la empresa;
- verifica la firma de lo que recibe de terceros (e-CF de proveedores, aprobaciones comerciales y acuses de recibo de los compradores).

Sin el archivo, el sistema falla en cerrado: no se carga ningún certificado y no se acepta ninguna firma recibida. **Desde N-05, un proceso con `NODE_ENV=production` no arranca sin un almacén válido para DO.** El mensaje de error nombra la causa (`not_configured`, `unreadable`, `empty` o `all_expired`).

## 2. Qué CA incluir: la Lista de Confianza de INDOTEL

La fuente oficial es la **Lista Electrónica de Confianza de la República Dominicana** (TSL, formato ETSI TS 119 612). INDOTEL la firma y la publica en <https://tsl.indotel.gob.do/>. El XML está en `https://applin.indotel.gob.do/tsl/tsl.xml`.

El almacén contiene el certificado de cada servicio de tipo `CA/QC` (emisión de certificados cualificados) que esté en estado **Granted**. La herramienta descarta lo siguiente:

- los servicios de sellado de tiempo (`TSA/QTST`) y de entrega certificada (`EDS/REM`);
- los servicios retirados;
- los certificados que no son de CA;
- los vencidos;
- los duplicados.

Estado de la lista consultada el 12-dic-2026:

- **Secuencia y fechas:** secuencia 79289, emitida el 09-dic-2026, próxima actualización el 09-jun-2027.
- **Firma:** «INDOTEL - FIRMA DIGITAL» (VATDO-401508915).
- **SHA-256 del firmante:** `2424b71225cbe8ae41044c742a62c7054a6c5ded7108544581fe7f1b89567d88`.
- **Resultado:** 12 certificados de CA en vigor.

| Prestador (TSP) | CA | Tipo | Vence |
|---|---|---|---|
| Avansi S.R.L. | AVANSI CERTIFICACION | raíz | 2042-05-16 |
| Avansi S.R.L. | AVANSI CERTIFICADOS DIGITALES | subordinada | 2042-05-16 |
| Avansi S.R.L. (Viafirma Dominicana) | VIAFIRMA QUALIFIED CERTIFICATES (dos emisiones) | subordinada | 2033-09-08 / 2042-05-16 |
| Cámara de Comercio y Producción de Santo Domingo | digifirma CA Raíz | raíz | 2046-07-26 |
| Cámara de Comercio y Producción de Santo Domingo | digifirma CA Subordinada 1 | subordinada | 2034-07-23 |
| OGTIC | OGTIC ROOT CA | raíz | 2046-09-16 |
| OGTIC | OGTIC QUALIFIED CERTIFICATES | subordinada | 2041-09-23 |
| Novosit S.R.L. | NOVOSIT CA1 | subordinada | 2033-10-16 |
| Lleidanet Dominicana, S.R.L. | Subordinate CA Lleidanet Dominicana | subordinada | 2044-08-13 |
| Asociación de Bancos Múltiples (ABA) | ABA CA1 | subordinada | 2035-07-19 |
| Dígito Financial Technology Group | Digito Root CA | raíz | 2046-06-17 |

La lista cambia. Esta tabla es solo la foto del 12-dic-2026: lo que vale es el manifiesto que genera la herramienta en cada ejecución. Las CA subordinadas sirven como ancla tal como las publica la TSL: la cadena del certificado de la empresa se verifica hasta ellas (`certificate-trust.ts`).

## 3. Construir el almacén

```bash
npm run trust:build-ca-bundle -- \
  --out /etc/virtex/trust/do-ca-bundle.pem \
  --signer-sha256 2424b71225cbe8ae41044c742a62c7054a6c5ded7108544581fe7f1b89567d88
```

**Qué hace la herramienta:**

1. Descarga la TSL por HTTPS (sin redirecciones), o la lee de `--tsl <archivo>`.
2. Verifica la firma XML de la lista y que esa firma cubra la lista completa. Con `--signer-sha256` exige además que la haya firmado el certificado de INDOTEL fijado. Una lista sin firma, alterada o firmada por otro se rechaza.
3. Rechaza una lista cuyo `NextUpdate` ya pasó. Solo la acepta con `--allow-stale`, y solo para una emergencia documentada.
4. Escribe el PEM y, junto a él, `do-ca-bundle.manifest.json`, con la secuencia de la lista, sus fechas, el firmante y el SHA-256 de cada CA.

`--extra <pem>` añade raíces que la TSL no trae, por ejemplo la raíz de una CA que la lista solo publica como subordinada. Úsalo únicamente con raíces obtenidas del propio prestador y verificadas por huella.

**Huella del firmante.** Antes de fijarla, compárala con la que INDOTEL publique en su portal o confírmala por un canal independiente. El valor de arriba es el observado en la lista firmada que se descargó el 12-dic-2026. Si INDOTEL renueva su certificado de sello, la herramienta falla con «not the pinned». En ese caso hay que confirmar la nueva huella antes de cambiarla.

## 4. Desplegar

- Monta el PEM como archivo de solo lectura. En Kubernetes, un `ConfigMap` o `Secret` montado en `/etc/virtex/trust/`. En Docker, un volumen. No es un secreto: son certificados públicos. Aun así, que solo el operador pueda escribirlo.
- `SIGNING_TRUSTED_CA_BUNDLE_DO=/etc/virtex/trust/do-ca-bundle.pem`. Donde no se puede montar un archivo, como en Fargate, la variable admite el propio PEM.
- `SIGNING_TRUST_STORES_REQUIRED` admite tres valores:
  - sin definir, que en producción equivale a `DO`;
  - una lista de países (`DO,MX`);
  - `none`, para una celda que no sirve a ningún mercado con firma.
- Al arrancar, el registro dice cuántas CA en vigor tiene el almacén y en cuántos días vence la primera: «DO: signing trust store with 12/12 certificate authorities in force; first expiry in N days».
- El proceso lee el almacén al arrancar. Tras regenerarlo hay que reiniciar las réplicas (rolling restart).

## 5. Mantener

- **Cuándo regenerar:**
  - en cada despliegue;
  - al menos una vez al mes;
  - siempre antes del `NextUpdate` de la lista;
  - cuando INDOTEL anuncie un alta, una baja o una revocación.
- **Revisar el cambio:** compara el `do-ca-bundle.manifest.json` nuevo con el anterior y revisa cualquier alta o baja.
- **Alertas** (`deploy/monitoring/fiscal-alerts.yml`):
  - `SigningTrustStoreExpiring` avisa cuando faltan menos de 60 días para que venza la primera CA del almacén (métrica `signing_trust_store_nearest_expiry_seconds`).
  - `CounterpartyDeliveryFailed` avisa de e-CF aceptados sin acuse del comprador (N-01). Suele ser la primera señal de que un acuse llega firmado por una CA que el almacén no tiene.
- **Retiro de una CA de la lista:**
  1. Regenera el almacén.
  2. Las empresas cuyo certificado dependía de esa CA ya no pueden subir uno nuevo emitido por ella.
  3. Avísales para que lo renueven con otro prestador.

## 6. Verificación

- `npm run verify:trust-store` corre en CI. Prueba la herramienta contra una lista firmada en la propia prueba:
  - qué servicios toma y cuáles descarta;
  - el rechazo de una lista sin firma, alterada, vencida o firmada por otro certificado que el fijado;
  - la deduplicación.
- `signing-trust-store.check.spec.ts` prueba la comprobación de arranque: producción sin almacén, archivo ilegible, vacío o vencido, y `none`.
