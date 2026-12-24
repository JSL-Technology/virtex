/**
 * DGII e-CF service endpoints, resolved per environment.
 *
 * The DGII exposes three environments — TesteCF (pruebas), CerteCF (certificación) and Producción —
 * each a path prefix (`testecf`, `certecf`, `ecf`) on the same hosts. The defaults are the URLs of
 * the DGII's *Descripción Técnica Servicios DGII* (May 2026, kept in
 * `docs/fiscal/do-republica-dominicana/01-tecnica`); every value can still be pinned through
 * configuration (see `DgiiConfigService`) should the DGII move one before this file follows.
 */
export type DgiiEnvironment = 'TesteCF' | 'CerteCF' | 'Produccion';

export interface DgiiEndpoints {
  environment: DgiiEnvironment;
  /** GET — obtains the authentication seed (semilla) XML to be signed. */
  seed: string;
  /** POST — exchanges the signed seed for a bearer token. */
  validateSeed: string;
  /** POST (multipart) — submits a signed e-CF for reception; returns a trackId. */
  reception: string;
  /**
   * POST (multipart) — «Recepción de resumen factura de consumo electrónica», on the consumo host.
   *
   * An E32 below RD$250,000 is declared here as a summary (RFCE), and answered synchronously; at or
   * above it, the full E32 goes to `reception` like any other type.
   */
  receptionConsumo: string;
  /** GET — the verdict on a summary, by RNC, e-NCF and código de seguridad (`consultarfce`). */
  consumoSummaryStatus: string;
  /** GET — polls the final DGII verdict for a trackId. */
  status: string;
  /**
   * GET — lists trackIds for an e-NCF: the idempotency check before a retry is transmitted.
   *
   * Published for TesteCF and production only (*Descripción Técnica Servicios DGII*, «Consulta
   * TrackIds»); certification has none, so it is `null` there unless a deployment pins one.
   */
  trackIds: string | null;
  /**
   * GET — «Consulta de estado e-CF»: whether a comprobante, by RNC emisor, e-NCF, RNC comprador and
   * código de seguridad, is Aceptado, Rechazado or unknown to the DGII. What a RECEPTOR asks before
   * crediting itself a supplier's ITBIS (audit 2026-12-12, H-04).
   *
   * Published for TesteCF and production only: the DGII withdrew it from certification (bitácora of
   * 28-12-2020), so it is `null` there unless a deployment pins one (R-21).
   */
  ecfValidity: string | null;
  /** POST — submits/receives a commercial approval (aprobación comercial) response. */
  commercialApproval: string;
  /**
   * POST — declares an authorized range as annulled (anulación de e-NCF). Published for TesteCF and
   * production only, like `ecfValidity`: `null` in certification unless pinned (R-21).
   */
  voidRange: string | null;
  /**
   * GET — «Consulta Directorio de Servicios», by RNC: whether a buyer is an electronic receptor and
   * the hosts of its reception, commercial-approval and (optional) authentication services. Where
   * the issuer reads the address it must deliver each e-CF to (audit 2026-12-12, N-01).
   *
   * Published for TesteCF — where it answers with the DGII's simulated receptor — and production
   * only; certification has none, so it is `null` there unless a deployment pins one.
   */
  directory: string | null;
  /** Public "consulta timbre" URL encoded in the QR of a fiscal-credit representación impresa. */
  timbre: string;
  /** Public "consulta timbre" URL of an E32 below RD$250,000, on the consumo host (four parameters). */
  timbreConsumo: string;
}

/**
 * The two DGII hosts. Every service lives under `{host}/{ambiente}/{servicio}`, and the consumo
 * services — summary reception, summary lookup and the consumo QR — live on their own host
 * (*Descripción Técnica Servicios DGII*, May 2026; *Informe Técnico e-CF* §18.2.3).
 */
const ECF_HOST = 'https://ecf.dgii.gov.do';
const FC_HOST = 'https://fc.dgii.gov.do';

const AMBIENTE: Record<DgiiEnvironment, string> = {
  TesteCF: 'testecf',
  CerteCF: 'certecf',
  Produccion: 'ecf',
};

/** Paths as the service description writes them; the DGII's hosts do not care about case. */
const PATHS = {
  seed: '/autenticacion/api/autenticacion/semilla',
  validateSeed: '/autenticacion/api/autenticacion/validarsemilla',
  reception: '/recepcion/api/facturaselectronicas',
  status: '/consultaresultado/api/consultas/estado',
  trackIds: '/consultatrackids/api/trackids/consulta',
  ecfValidity: '/consultaestado/api/consultas/estado',
  commercialApproval: '/aprobacioncomercial/api/aprobacioncomercial',
  voidRange: '/anulacionrangos/api/operaciones/anularrango',
  directory: '/consultadirectorio/api/consultas/obtenerdirectorioporrnc',
  timbre: '/consultatimbre',
};

const CONSUMO_PATHS = {
  receptionConsumo: '/recepcionfc/api/recepcion/ecf',
  consumoSummaryStatus: '/consultarfce/api/Consultas/Consulta',
  timbreConsumo: '/consultatimbrefc',
};

export function resolveDgiiEndpoints(
  environment: DgiiEnvironment,
  overrides: Partial<DgiiEndpoints> & { baseUrl?: string; consumoBaseUrl?: string } = {},
): DgiiEndpoints {
  const trim = (url: string) => url.replace(/\/+$/, '');
  const base = trim(overrides.baseUrl ?? `${ECF_HOST}/${AMBIENTE[environment]}`);
  // A deployment that pins one host (a simulator, a proxy) gets the consumo services there too.
  const consumo = trim(overrides.consumoBaseUrl ?? overrides.baseUrl ?? `${FC_HOST}/${AMBIENTE[environment]}`);
  // The services the DGII does not publish for certification (bitácora of 28-12-2020: anulación de
  // rangos, consulta estado, consulta trackids, consulta directorio). Asking there answered 404 every
  // time; a pinned host (a simulator) still gets each of them.
  const outsideCertification = (name: 'trackIds' | 'ecfValidity' | 'voidRange' | 'directory'): string | null =>
    overrides[name] !== undefined
      ? (overrides[name] as string | null)
      : environment === 'CerteCF' && !overrides.baseUrl
        ? null
        : `${base}${PATHS[name]}`;
  return {
    environment,
    seed: overrides.seed ?? `${base}${PATHS.seed}`,
    validateSeed: overrides.validateSeed ?? `${base}${PATHS.validateSeed}`,
    reception: overrides.reception ?? `${base}${PATHS.reception}`,
    receptionConsumo: overrides.receptionConsumo ?? `${consumo}${CONSUMO_PATHS.receptionConsumo}`,
    consumoSummaryStatus: overrides.consumoSummaryStatus ?? `${consumo}${CONSUMO_PATHS.consumoSummaryStatus}`,
    status: overrides.status ?? `${base}${PATHS.status}`,
    trackIds: outsideCertification('trackIds'),
    ecfValidity: outsideCertification('ecfValidity'),
    commercialApproval: overrides.commercialApproval ?? `${base}${PATHS.commercialApproval}`,
    voidRange: outsideCertification('voidRange'),
    directory: outsideCertification('directory'),
    timbre: overrides.timbre ?? `${base}${PATHS.timbre}`,
    timbreConsumo: overrides.timbreConsumo ?? `${consumo}${CONSUMO_PATHS.timbreConsumo}`,
  };
}
