import type { EcfEmisor } from '@virtex/shared/ecf';
import type { OrganizationIssuerParticulars } from '../../../organizations/contracts/fiscal-identity.contract';
import { provinceCode } from './dgii-catalogues';

/** The company as the `Emisor` of its e-CF, everything but the document's own internal number. */
export function ecfIssuerOf(org: OrganizationIssuerParticulars): Omit<EcfEmisor, 'numeroFacturaInterna'> {
  return {
    rnc: (org.taxId || '').replace(/\D/g, ''),
    razonSocial: org.legalName,
    nombreComercial: org.commercialName || undefined,
    direccion: org.address || undefined,
    // The company's own answer, a code of the DGII's catalogue within its province, checked when it
    // was given (`markets/do/identity.ts`); no longer guessed from the city's free text (L-7).
    municipio: org.fiscalProfile?.municipio?.trim() || undefined,
    provincia: provinceCode(org.state) ?? undefined,
    telefono: org.phone || undefined,
    correo: org.email || undefined,
    webSite: org.website || undefined,
    // The activity registered in the RNC, from the fiscal profile (I-05); never `industry`,
    // which is the product's own category of the business.
    actividadEconomica: org.fiscalProfile?.actividadEconomica?.trim() || undefined,
  };
}
