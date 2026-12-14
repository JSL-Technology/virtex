import { dgiiMessages, isCredentialRefusal, isHtmlBody } from './dgii-error-message';

describe('dgiiMessages: what the DGII said, whatever shape it said it in', () => {
  const DELEGATION = 'El RNC 131190316 del certificado no está delegado para realizar transacciones.';

  it.each([
    ['a bare string', DELEGATION, [DELEGATION]],
    ['JSON served as text/plain', JSON.stringify({ mensaje: DELEGATION }), [DELEGATION]],
    ['a JSON-quoted string', JSON.stringify(DELEGATION), [DELEGATION]],
    ['{ mensaje }', { mensaje: 'Archivo no válido' }, ['Archivo no válido']],
    ['{ message }', { message: 'Token expirado' }, ['Token expirado']],
    ['{ error }', { error: 'invalid_request' }, ['invalid_request']],
    [
      'mensajes as { valor, codigo }',
      { trackId: null, mensajes: [{ valor: 'La firma del XML no es válida', codigo: 1 }, { valor: '', codigo: 0 }] },
      ['La firma del XML no es válida'],
    ],
    ['mensajes as strings', { Mensajes: ['Tipo de archivo no válido, favor proveer un XML'] }, ['Tipo de archivo no válido, favor proveer un XML']],
    [
      'ASP.NET ProblemDetails with ModelState',
      { title: 'One or more validation errors occurred.', status: 400, errors: { xml: ['The xml field is required.'] } },
      ['One or more validation errors occurred.', 'xml: The xml field is required.'],
    ],
    ['a buffered body', Buffer.from(DELEGATION, 'utf8'), [DELEGATION]],
    ['an estado that is itself the message', { codigo: 0, estado: 'TrackId no encontrado.' }, ['TrackId no encontrado.']],
  ])('reads %s', (_shape, body, expected) => {
    expect(dgiiMessages(body)).toEqual(expected);
  });

  it('reduces a gateway HTML page to its title', () => {
    const page = '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>Bad Gateway</h1></body></html>';
    expect(isHtmlBody(page)).toBe(true);
    expect(dgiiMessages(page)).toEqual(['502 Bad Gateway']);
  });

  it('says nothing about an empty or verdict-only body', () => {
    expect(dgiiMessages(undefined)).toEqual([]);
    expect(dgiiMessages('')).toEqual([]);
    expect(dgiiMessages({ trackId: 'abc', estado: 'Aceptado', mensajes: [] })).toEqual([]);
  });

  it('bounds a body that is not a message, and survives a cyclic one', () => {
    const cyclic: Record<string, unknown> = { mensaje: 'x'.repeat(2000) };
    cyclic['self'] = cyclic;
    const [message] = dgiiMessages(cyclic);
    expect(message.length).toBeLessThanOrEqual(501);
  });

  it('tells a refusal of the credentials from a verdict on the document', () => {
    expect(isCredentialRefusal([DELEGATION])).toBe(true);
    expect(isCredentialRefusal(['El certificado no es válido para el RNC'])).toBe(true);
    expect(isCredentialRefusal(['El contribuyente no está autorizado como emisor electrónico'])).toBe(true);
    // The literal answer of TesteCF's `validarsemilla` to a certificate it does not accept (T-03).
    expect(isCredentialRefusal(['Tipo de certificado no admitido'])).toBe(true);
    expect(isCredentialRefusal(['La firma del XML no es válida'])).toBe(false);
    expect(isCredentialRefusal(['El valor del campo MontoTotal no es correcto'])).toBe(false);
  });
});
