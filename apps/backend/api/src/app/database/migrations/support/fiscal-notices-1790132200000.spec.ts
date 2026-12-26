import { authorityWordsOf, ownNoticeOf, sortLegacyMessages } from './fiscal-notices-1790132200000';

/**
 * QA-25: what the migration does with the `messages` the QA run left behind, row by row as they were
 * read from its database (docs/auditorias/2026-12-19-qa-fe-RD-c99e9b32).
 */
describe('sorting the stored messages into the authority\'s words and our notices (QA-25)', () => {
  const updatedAt = '2026-12-19T15:00:00.000Z';
  const unreachable = 'No se pudo contactar a la autoridad fiscal. El documento queda pendiente y se reintenta automáticamente.';

  it('a document the DGII never saw keeps none of the seven copies of its pre-flight error', () => {
    const line = 'Retencion: el e-CF tipo 45 no admite retenciones';
    const sorted = sortLegacyMessages({ id: 'e45', status: 'ERROR', messages: Array(7).fill(line), trackingId: null, sentAt: null, updatedAt });
    expect(sorted).toEqual({ messages: [], notice: null });
  });

  it('an accepted document keeps nothing of the outage it went through', () => {
    const sorted = sortLegacyMessages({ id: 'e31-6', status: 'ACCEPTED', messages: [unreachable], trackingId: 'trk', sentAt: updatedAt, updatedAt });
    expect(sorted).toEqual({ messages: [], notice: null });
  });

  it('a rejected document keeps the authority\'s reason, not our note about the session', () => {
    const sorted = sortLegacyMessages({
      id: 'e31-4',
      status: 'REJECTED',
      messages: [
        'La autoridad fiscal rechazó la sesión de autenticación. Se renueva y el documento se reintenta automáticamente.',
        'Simulador QA: rechazo forzado (código 613: el RNC del comprador no está activo)',
      ],
      trackingId: 'trk',
      sentAt: updatedAt,
      updatedAt,
    });
    expect(sorted).toEqual({ messages: ['Simulador QA: rechazo forzado (código 613: el RNC del comprador no está activo)'], notice: null });
  });

  it('an unfinished document keeps the authority\'s words once, and our last notice with its data and its count', () => {
    const overdue = (hours: number) => `El resultado de este documento ante la autoridad sigue sin conocerse después de ${hours} horas. Requiere revisión.`;
    const sorted = sortLegacyMessages({
      id: 'unknown',
      status: 'UNKNOWN',
      messages: ['Recibido', unreachable, 'Recibido', overdue(30), overdue(31)],
      trackingId: 'trk',
      sentAt: updatedAt,
      updatedAt,
    });
    expect(sorted.messages).toEqual(['Recibido']);
    expect(sorted.notice).toEqual({
      messageKey: 'einvoicing.submission_outcome_unknown_overdue',
      params: { hours: '31' },
      since: updatedAt,
      at: updatedAt,
      occurrences: 2,
    });
  });

  it('knows our notices in every language they were written in, the regimes\' prose and a transport\'s errors', () => {
    expect(ownNoticeOf('The tax authority could not be reached. The document is left pending and is retried automatically.')).toEqual({
      messageKey: 'einvoicing.transport.authority_unreachable',
      params: {},
    });
    expect(ownNoticeOf('La DGII ya había recibido este e-NCF (trackId 9f1c-22); se adoptó en lugar de retransmitir.')).toEqual({
      messageKey: 'einvoicing.do.adopted_existing_submission',
      params: { trackingId: '9f1c-22' },
    });
    expect(ownNoticeOf('timeout of 45000ms exceeded')).toEqual({ messageKey: 'einvoicing.transport.no_answer', params: { detail: 'timeout of 45000ms exceeded' } });
    expect(ownNoticeOf('einvoicing.note_awaits_modified_document')).toEqual({ messageKey: 'einvoicing.note_awaits_modified_document', params: {} });
    // The authority's own words are never taken for ours.
    expect(ownNoticeOf('El RNC del comprador no está activo')).toBeNull();
    expect(authorityWordsOf(['Aceptado', 'Aceptado', unreachable])).toEqual(['Aceptado']);
  });
});
