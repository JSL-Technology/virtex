import { FiscalEnvironment } from '../../entities/fiscal-regime-settings.entity';

/**
 * The SII's two environments: certification («Maullín», where a company is certified and tests)
 * and production («Palena»). Each is a host of its own, with the same services on both (SII, *Envío
 * automático de DTE*, *Autenticación automática*, *Consulta de estado de envío* and *de DTE*;
 * untrusted copies of the manuals kept with the audit of F-48).
 */
export type SiiEnvironment = 'Certificacion' | 'Produccion';

export const SII_ENVIRONMENTS: readonly SiiEnvironment[] = [
  'Certificacion',
  'Produccion',
];

const HOSTS: Readonly<Record<SiiEnvironment, string>> = {
  Certificacion: 'https://maullin.sii.cl',
  Produccion: 'https://palena.sii.cl',
};

/** The services, by their path on the environment's host. */
const PATHS = {
  seed: '/DTEWS/CrSeed.jws',
  token: '/DTEWS/GetTokenFromSeed.jws',
  upload: '/cgi_dte/UPL/DTEUpload',
  uploadStatus: '/DTEWS/QueryEstUp.jws',
  documentStatus: '/DTEWS/QueryEstDte.jws',
} as const;

export type SiiService = keyof typeof PATHS;
export type SiiSoapService = Exclude<SiiService, 'upload'>;

export interface SiiEndpoints {
  environment: SiiEnvironment;
  /** SOAP `getSeed`: the seed to sign. */
  seed: string;
  /** SOAP `getToken`: the signed seed for a token. */
  token: string;
  /** POST multipart/form-data: an `EnvioDTE`, answered with a `TRACKID`. */
  upload: string;
  /** SOAP `getEstUp`: the state of an envío, by its `TRACKID`. */
  uploadStatus: string;
  /** SOAP `getEstDte`: whether the SII holds a DTE, by its issuer, type, folio, date, amount and buyer. */
  documentStatus: string;
  /** The SOAP namespace of each web service: its URL on the environment's own host, as its WSDL says. */
  namespaces: Readonly<Record<SiiSoapService, string>>;
}

/**
 * The environment's endpoints. `baseUrl` moves every service to another host at once — a deployment
 * pinning a simulator, or the day the SII moves a host before this file follows (`SiiConfigService`
 * says who may pin it). The SOAP namespaces stay the SII's: they name the service, not its address.
 */
export function resolveSiiEndpoints(
  environment: SiiEnvironment,
  overrides: { baseUrl?: string } = {},
): SiiEndpoints {
  const host = (overrides.baseUrl ?? HOSTS[environment]).replace(/\/+$/, '');
  const official = HOSTS[environment];
  return {
    environment,
    seed: `${host}${PATHS.seed}`,
    token: `${host}${PATHS.token}`,
    upload: `${host}${PATHS.upload}`,
    uploadStatus: `${host}${PATHS.uploadStatus}`,
    documentStatus: `${host}${PATHS.documentStatus}`,
    namespaces: {
      seed: `${official}${PATHS.seed}`,
      token: `${official}${PATHS.token}`,
      uploadStatus: `${official}${PATHS.uploadStatus}`,
      documentStatus: `${official}${PATHS.documentStatus}`,
    },
  };
}

/** The SII environment of a company's stored one: production, or certification for anything else. */
export function siiEnvironmentOf(
  environment: FiscalEnvironment | string | null | undefined,
): SiiEnvironment {
  return environment === FiscalEnvironment.PRODUCTION
    ? 'Produccion'
    : 'Certificacion';
}

/** The product's name for an SII environment: what `fiscal_submissions.environment` records. */
export function fiscalEnvironmentOfSii(
  environment: SiiEnvironment,
): FiscalEnvironment {
  return environment === 'Produccion'
    ? FiscalEnvironment.PRODUCTION
    : FiscalEnvironment.CERTIFICATION;
}
