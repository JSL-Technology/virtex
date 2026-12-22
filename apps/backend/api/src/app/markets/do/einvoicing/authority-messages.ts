// Market package — see docs/ARQUITECTURA_MERCADOS.md.
import type { AuthorityMessagePattern, MarketAuthorityMessages } from '../../contracts';
import { publishedWording } from '../../kit/authority-messages';

/**
 * Where each wording is published. Page numbers are those of the PDFs archived in
 * `docs/fiscal/do-republica-dominicana/01-tecnica/` (*Descripción Técnica Servicios DGII*, update of
 * 02-01-2026; *Informe Técnico e-CF* v1.0).
 */
const SERVICES = 'DGII, «Descripción Técnica Servicios DGII»';
const RECEPTION = `${SERVICES}, Recepción RFCE (pág. 18) y Consulta de resultado e-CF (pág. 24-25): motivos de rechazo con «secuenciaUtilizada» falsa`;
const TRACK_IDS = `${SERVICES}, Consulta de trackId e-CF (pág. 30), validaciones`;
const APPROVAL = `${SERVICES}, Recepción de aprobación comercial (pág. 33), validaciones`;
const ANNULMENT = `${SERVICES}, Anulación de e-NCF (pág. 36), validaciones`;
const LOOKUP = 'DGII, «Informe Técnico e-CF» v1.0, §5.1 «Consulta en la página web de DGII», mensajes de respuesta';

/** An RNC (9 digits) or a cédula (11). */
const RNC = '\\d{9}|\\d{11}';

/** One published message, recognised by its published words (`publishedWording`). */
function message(id: string, sentence: string, source: string, parameters?: Record<string, string>): AuthorityMessagePattern {
  return { id, pattern: publishedWording(sentence, parameters), messageKey: `einvoicing.do.authority_message.${id}`, source };
}

/**
 * What the DGII says in its answers, in Spanish, recognised so a company working in English or
 * Portuguese reads it in its own language.
 *
 * Every wording here is one the DGII publishes, written as it publishes it, with the page. Where it
 * publishes none for a message its services are known to send, the wording is the one observed and
 * the source says so. A message matches only as a whole sentence: one that says more than the
 * published sentence is shown as the DGII wrote it, never translated in part.
 *
 * Nothing is keyed by the `codigo` that comes beside a message: the DGII documents no catalogue of
 * those codes (its examples show `"codigo": "string"` and `0`), so a meaning attributed to one would
 * be a guess presented as the authority's word. The code is kept and shown, untranslated.
 */
export const AUTHORITY_MESSAGES: MarketAuthorityMessages = {
  language: 'es',
  catalogue: [
    // Reception of an e-CF or a consumo summary: the reasons it is rejected with its number reusable.
    message('signature_invalid', 'Certificado y/o firma inválida.', RECEPTION),
    message('xml_structure_invalid', 'Estructura del comprobante (XML) no es válida.', RECEPTION),
    message(
      'signer_not_delegate',
      'Firmante del comprobante fiscal electrónico no corresponde a un delegado autorizado para hacer transacciones para el RNC Emisor.',
      RECEPTION,
    ),
    message('sequence_not_authorized', 'El e-NCF no está autorizado para el RNC Emisor del comprobante fiscal electrónico.', RECEPTION),
    message(
      'sequence_expired',
      'El e-NCF autorizado se encuentra vencido a la fecha de envío del comprobante fiscal electrónico.',
      RECEPTION,
    ),
    message('issuer_not_electronic', 'El RNC Emisor del comprobante no corresponde a un emisor electrónico.', RECEPTION),
    message('issuer_does_not_exist', 'El RNC Emisor no existe.', RECEPTION),
    message('issuer_inactive', 'El RNC Emisor no se encuentra activo.', RECEPTION),

    // The trackIds of an e-NCF, and a trackId the DGII does not know.
    message('field_required', 'El campo {field} es requerido.', TRACK_IDS),
    message('field_length_invalid', 'La longitud del {field} es inválida.', TRACK_IDS),
    message('encf_invalid', 'El ENCF es inválido.', TRACK_IDS),
    message(
      'token_not_delegated_for_tracking',
      'El RNC del token no está autorizado a consultar el trackid de este e-NCF, favor verificar que se encuentre delegado por el emisor y volver a intentarlo.',
      TRACK_IDS,
    ),
    message(
      'tracking_not_found',
      'TrackId no encontrado.',
      `${SERVICES}, Consulta de resultado e-CF (pág. 25), estado «No encontrado (0)»; la redacción «TrackId no encontrado.» es la observada en sus respuestas, no publicada`,
    ),

    // A commercial approval (ACECF), and the files the DGII receives as XML.
    message('file_invalid', 'Archivo no válido', APPROVAL),
    message('file_type_invalid', 'Tipo de archivo no válido, favor proveer un XML', `${APPROVAL}; ${ANNULMENT}`),
    message(
      'xml_schema_invalid',
      'La estructura del archivo XML no es válido, favor proveer un XML con una estructura válida, verificar el XSD correspondiente',
      APPROVAL,
    ),
    message(
      'xml_schema_invalid_detail',
      'La estructura del archivo XML no es válido, favor proveer un XML con una estructura válida, verificar el XSD correspondiente. {detail}',
      APPROVAL,
    ),
    message('xml_signature_invalid', 'La firma del XML no es válida', APPROVAL),
    message('certificate_not_delegated_for', 'El RNC del certificado no está delegado para realizar transacciones para el RNC: {rnc}', APPROVAL, { rnc: RNC }),
    message('certificate_not_delegated', 'El RNC del certificado no está delegado para realizar transacciones para el RNC', ANNULMENT),
    message(
      'certificate_rnc_not_delegated',
      'El RNC {rnc} del certificado no está delegado para realizar transacciones.',
      'Respuesta observada del servicio de autenticación de la DGII, recogida por el SDK «dgii-ecf» v1.8.5 (extractDgiiErrorMessage); no publicada por la DGII',
      { rnc: RNC },
    ),
    message('approval_invoice_not_found', 'Factura no encontrada para esta Aprobación comercial.', APPROVAL),
    message('approval_not_required_for_type', 'Aprobación Comercial no es requerida para este tipo de e-CF', APPROVAL),
    message('approval_not_required_for_referenced', 'Aprobación Comercial no es requerida para el e-CF Referenciado', APPROVAL),
    message('approval_no_valid_document', 'No se encuentra un e-CF válido para esta aprobación comercial', APPROVAL),
    message('approval_not_processed', 'No fue posible procesar la Aprobación comercial. Favor intentar nuevamente', APPROVAL),

    // Annulment of unused e-NCF ranges (ANECF).
    message('document_signature_invalid', 'La firma del documento no es válida', ANNULMENT),
    message('document_type_invalid', 'El tipo de comprobante no es válido', ANNULMENT),
    {
      // Printed «campoSecuenciaeNCFDesde», with the space lost: matched with it and without.
      id: 'annulment_range_inverted',
      pattern: /^(?:el\s+)?valor\s+del\s+campo\s*secuencia\s*e-?ncf\s*desde\s+es\s+mayor\s+al\s+del\s+campo\s*secuencia\s*e-?ncf\s*hasta\s*\.?$/i,
      messageKey: 'einvoicing.do.authority_message.annulment_range_inverted',
      source: ANNULMENT,
    },
    message('annulment_sequences_used', 'Las secuencias que está intentando anular han sido utilizadas', ANNULMENT),
    message('annulment_partial', 'Las secuencias fueron anuladas correctamente. Con excepción de las secuencias del detalle', ANNULMENT),
    message('annulment_line_order_invalid', 'El campo NoLinea no es válido, no cumple orden secuencial.', ANNULMENT),
    message('annulment_failed', 'No fue posible anular las siguientes secuencias', ANNULMENT),
    message('annulment_failed_detail', 'No fue posible anular las siguientes secuencias: {detail}', ANNULMENT),

    // The DGII's public lookup of an e-CF.
    message('number_not_for_rnc', 'Número de Comprobante Fiscal ingresado no es correcto o no corresponde a este RNC', LOOKUP),
    message('document_not_found', 'e-CF no encontrado', LOOKUP),
  ],
};
