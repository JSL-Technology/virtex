import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { I18nService } from '../../../i18n/i18n.service';
import { AUTHORITY_MESSAGES } from './authority-messages';
import { AUTHORITY_SAID_VERBATIM, authorityMessagesOf, citedAuthorityMessages } from '../../queries/authority-messages';

/**
 * The DGII's messages as it publishes them, copied from the PDFs archived in
 * `docs/fiscal/do-republica-dominicana/01-tecnica/` with their typography — the «e‐CF» with a
 * typographic hyphen, the quotes — and the catalogue entry each one is. The catalogue is written
 * from these same sentences (`publishedWording`); this is the check that it still reads them.
 */
const PUBLISHED: ReadonlyArray<readonly [string, string, Record<string, string>?]> = [
  // Descripción Técnica Servicios DGII, pág. 18 and 24-25.
  ['Certificado y/o firma inválida.', 'signature_invalid'],
  ['Estructura del comprobante (XML) no es válida.', 'xml_structure_invalid'],
  [
    'Firmante del comprobante fiscal electrónico no corresponde a un delegado autorizado para hacer transacciones para el RNC Emisor.',
    'signer_not_delegate',
  ],
  ['El e-NCF no está autorizado para el RNC Emisor del comprobante fiscal electrónico.', 'sequence_not_authorized'],
  ['El e-NCF autorizado se encuentra vencido a la fecha de envío del comprobante fiscal electrónico.', 'sequence_expired'],
  ['El RNC Emisor del comprobante no corresponde a un emisor electrónico.', 'issuer_not_electronic'],
  ['El RNC Emisor no existe.', 'issuer_does_not_exist'],
  ['El RNC Emisor no se encuentra activo.', 'issuer_inactive'],
  // pág. 30.
  ['El campo RNC Emisor es requerido.', 'field_required', { field: 'RNC Emisor' }],
  ['El campo ENCF es requerido.', 'field_required', { field: 'ENCF' }],
  ['La longitud del RNC Emisor es inválida.', 'field_length_invalid', { field: 'RNC Emisor' }],
  ['La longitud del ENCF es inválida.', 'field_length_invalid', { field: 'ENCF' }],
  ['El ENCF es inválido.', 'encf_invalid'],
  [
    'El RNC del token no está autorizado a consultar el trackid de este e-NCF, favor verificar que se encuentre delegado por el emisor y volver a intentarlo.',
    'token_not_delegated_for_tracking',
  ],
  ['TrackId no encontrado.', 'tracking_not_found'],
  // pág. 33.
  ['“Archivo no válido”', 'file_invalid'],
  ['“Tipo de archivo no válido, favor proveer un XML', 'file_type_invalid'],
  [
    '“La estructura del archivo XML no es válido, favor proveer un XML con una estructura válida, verificar el XSD correspondiente”',
    'xml_schema_invalid',
  ],
  [
    'La estructura del archivo XML no es válido, favor proveer un XML con una estructura válida, verificar el XSD correspondiente. The element \'Encabezado\' has invalid child element \'Versión\'.',
    'xml_schema_invalid_detail',
    { detail: "The element 'Encabezado' has invalid child element 'Versión'" },
  ],
  ['“La firma del XML no es válida”', 'xml_signature_invalid'],
  ['“El RNC del certificado no está delegado para realizar transacciones para el RNC: 199880732".', 'certificate_not_delegated_for', { rnc: '199880732' }],
  ['“Factura no encontrada para esta Aprobación comercial."', 'approval_invoice_not_found'],
  ['" Aprobación Comercial no es requerida para este tipo de e‐CF"', 'approval_not_required_for_type'],
  ['" Aprobación Comercial no es requerida para el e‐CF Referenciado"', 'approval_not_required_for_referenced'],
  ['"No se encuentra un e‐CF válido para esta aprobación comercial"', 'approval_no_valid_document'],
  ['"No fue posible procesar la Aprobación comercial. Favor intentar nuevamente"', 'approval_not_processed'],
  // pág. 36.
  ['"Tipo de archivo no valido, favor proveer un XML"', 'file_type_invalid'],
  ['"La firma del documento no es válida"', 'document_signature_invalid'],
  ['"El tipo de comprobante no es válido"', 'document_type_invalid'],
  ['"El valor del campoSecuenciaeNCFDesde es mayor al del campo SecuenciaeNCFHasta"', 'annulment_range_inverted'],
  ['El valor del campo SecuenciaeNCFDesde es mayor al del campo SecuenciaeNCFHasta', 'annulment_range_inverted'],
  ['"Las secuencias que está intentando anular han sido utilizadas"', 'annulment_sequences_used'],
  ['"Las secuencias fueron anuladas correctamente. Con excepción de las secuencias del detalle"', 'annulment_partial'],
  ['"El campo NoLinea no es válido, no cumple orden secuencial."', 'annulment_line_order_invalid'],
  ['"No fue posible anular las siguientes secuencias"', 'annulment_failed'],
  ['No fue posible anular las siguientes secuencias: E310000000001, E310000000002', 'annulment_failed_detail', { detail: 'E310000000001, E310000000002' }],
  ['"El RNC del certificado no está delegado para realizar transacciones para el RNC"', 'certificate_not_delegated'],
  // Seen in the answers of its authentication service, not published.
  ['El RNC 199880732 del certificado no está delegado para realizar transacciones.', 'certificate_rnc_not_delegated', { rnc: '199880732' }],
  // Informe Técnico e-CF v1.0, §5.1.
  ['Número de Comprobante Fiscal ingresado no es correcto o no corresponde a este RNC', 'number_not_for_rnc'],
  ['e-CF no encontrado', 'document_not_found'],
];

const catalogue = (language: string): Record<string, string> =>
  JSON.parse(readFileSync(join(__dirname, '../../../i18n/messages', `${language}.json`), 'utf8')) as Record<string, string>;

describe('the DGII\'s messages (DO authority catalogue)', () => {
  it.each(PUBLISHED.map(([text, id, params]) => [id, text, params ?? {}] as const))('recognises %s: %s', (id, text, params) => {
    const [view] = authorityMessagesOf('DO', [text]);
    expect(view).toEqual({ text, code: null, language: 'es', messageKey: `einvoicing.do.authority_message.${id}`, params });
  });

  it('recognises every message it lists, from the published wording', () => {
    const seen = new Set(PUBLISHED.map(([, id]) => id));
    expect(AUTHORITY_MESSAGES.catalogue.map((entry) => entry.id).filter((id) => !seen.has(id))).toEqual([]);
  });

  it('reads a message whatever its case, accents, hyphens and spacing', () => {
    for (const text of ['CERTIFICADO Y/O FIRMA INVALIDA', 'certificado  y/o  firma   inválida .', 'El eNCF no esta autorizado para el RNC Emisor del comprobante fiscal electronico']) {
      expect([text, authorityMessagesOf('DO', [text])[0].messageKey]).not.toEqual([text, null]);
    }
  });

  it('never translates part of a message: one that says more than the wording is shown as written', () => {
    const [view] = authorityMessagesOf('DO', ['El RNC Emisor no existe en el directorio de contribuyentes receptores.']);
    expect(view.messageKey).toBeNull();
    expect(view.text).toBe('El RNC Emisor no existe en el directorio de contribuyentes receptores.');
  });

  it('says each message in English and Portuguese, with the parameters its wording reads', () => {
    const languages = { es: catalogue('es'), en: catalogue('en'), pt: catalogue('pt') };
    for (const entry of AUTHORITY_MESSAGES.catalogue) {
      const groups = [...entry.pattern.source.matchAll(/\(\?<([a-zA-Z]+)>/g)].map((match) => match[1]).sort();
      for (const [language, messages] of Object.entries(languages)) {
        const text = messages[entry.messageKey];
        expect([entry.messageKey, language, typeof text]).toEqual([entry.messageKey, language, 'string']);
        const placeholders = [...text.matchAll(/\{\{\s*([a-zA-Z]+)\s*\}\}/g)].map((match) => match[1]).sort();
        expect([entry.messageKey, language, placeholders]).toEqual([entry.messageKey, language, groups]);
      }
      // A translation, not the Spanish copied: the reader would read the DGII's words twice.
      expect([entry.messageKey, languages.en[entry.messageKey] !== languages.es[entry.messageKey]]).toEqual([entry.messageKey, true]);
      expect([entry.messageKey, languages.pt[entry.messageKey] !== languages.es[entry.messageKey]]).toEqual([entry.messageKey, true]);
    }
    expect(Object.keys(languages.en)).toContain(AUTHORITY_SAID_VERBATIM);
  });

  it('keeps the code the DGII sent beside a message, and only beside the message it came with', () => {
    const views = authorityMessagesOf('DO', ['El ENCF es inválido.', 'Otra cosa'], { 'El ENCF es inválido.': 2 as never, 'Otra cosa': '' });
    expect(views.map((view) => view.code)).toEqual(['2', '']);
    expect(authorityMessagesOf('DO', ['El ENCF es inválido.'], { 'el encf es inválido.': '2' })[0].code).toBeNull();
  });

  it('cites a known message by its key and quotes an unknown one, for a sentence of this application\'s', () => {
    expect(citedAuthorityMessages('DO', ['El RNC Emisor no existe.', 'Algo que la DGII nunca publicó'])).toEqual([
      { messageKey: 'einvoicing.do.authority_message.issuer_does_not_exist', params: {} },
      { messageKey: AUTHORITY_SAID_VERBATIM, params: { text: 'Algo que la DGII nunca publicó' } },
    ]);
  });

  it('words a refusal of the credentials in one language: no Spanish pasted into an English sentence', () => {
    const i18n = new I18nService();
    const detail = citedAuthorityMessages('DO', ['El RNC del certificado no está delegado para realizar transacciones para el RNC: 199880732']);
    const word = (language: 'es' | 'en' | 'pt') => i18n.translate('einvoicing.do.authority_refused_credentials', language, { detail });
    expect(word('en')).toContain("The certificate's RNC is not delegated to carry out transactions for RNC 199880732");
    expect(word('en')).not.toContain('no está delegado');
    expect(word('pt')).toContain('O RNC do certificado não está delegado para realizar transações para o RNC 199880732');
    // A Spanish reader reads the DGII's own sentence.
    expect(word('es')).toContain('El RNC del certificado no está delegado para realizar transacciones para el RNC: 199880732');

    // One the catalogue does not know is quoted, and said to be untranslated outside Spanish.
    const unknown = citedAuthorityMessages('DO', ['Tipo de certificado no admitido']);
    expect(i18n.translate('einvoicing.do.authority_refused_credentials', 'en', { detail: unknown })).toContain('“Tipo de certificado no admitido” (not translated)');
    expect(i18n.translate('einvoicing.do.authority_refused_credentials', 'es', { detail: unknown })).toContain('«Tipo de certificado no admitido»');
  });

  it('serves the words of a market without a catalogue as they are, in no stated language', () => {
    expect(authorityMessagesOf('MX', ['Comprobante timbrado'])).toEqual([
      { text: 'Comprobante timbrado', code: null, language: null, messageKey: null, params: {} },
    ]);
    expect(authorityMessagesOf(null, ['  ', 7 as never, 'Hola'])).toEqual([{ text: 'Hola', code: null, language: null, messageKey: null, params: {} }]);
  });
});
