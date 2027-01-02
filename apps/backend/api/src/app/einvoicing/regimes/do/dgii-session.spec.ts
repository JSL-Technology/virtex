import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { DgiiTransportError } from './dgii-delivery';
import { DgiiSession, DgiiSessionRefusedError } from './dgii-session';
import type { AuthorityTokenSource } from '../authority-session';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import type { LoadedCertificate } from '../../services/certificate-vault.service';

/**
 * A 401 is the DGII refusing the token, not the document and not an outage (QA-19, 19-dic-2026):
 * the session renews the token and makes the request again, in the same attempt.
 */
describe('DgiiSession', () => {
  const certificate = { privateKeyPem: 'k', certificatePem: 'c' } as unknown as LoadedCertificate;
  const refusedToken = () => new DgiiTransportError('einvoicing.transport.authority_token_rejected', FiscalDelivery.NOT_DELIVERED, 401, 'HTTP 401');

  /** Hands out tok-1, tok-2, … and records, in order, what was asked of it. */
  function tokens(): AuthorityTokenSource & { log: string[]; getToken: jest.Mock; invalidate: jest.Mock } {
    const log: string[] = [];
    let issued = 0;
    return {
      log,
      getToken: jest.fn(async (_org: string, _cert: LoadedCertificate, force?: boolean) => {
        issued += 1;
        log.push(force ? `handshake tok-${issued}` : `token tok-${issued}`);
        return `tok-${issued}`;
      }),
      invalidate: jest.fn(async (org: string) => void log.push(`invalidate ${org}`)),
    };
  }

  it('answers a refused token by dropping it, shaking hands again and making the same request once more', async () => {
    const source = tokens();
    const session = new DgiiSession(source, 'org-1', certificate);
    const request = jest.fn(async (token: string) => {
      if (token === 'tok-1') throw refusedToken();
      return { trackId: 'trk-1', token };
    });

    await expect(session.call(request)).resolves.toEqual({ trackId: 'trk-1', token: 'tok-2' });
    expect(request.mock.calls.map(([token]) => token)).toEqual(['tok-1', 'tok-2']);
    // Dropped everywhere before the new handshake, so no instance presents the refused one again.
    expect(source.log).toEqual(['token tok-1', 'invalidate org-1', 'handshake tok-2']);
  });

  it('keeps the renewed token for the rest of the exchange', async () => {
    const source = tokens();
    const session = new DgiiSession(source, 'org-1', certificate);
    await session.call(async (token) => {
      if (token === 'tok-1') throw refusedToken();
      return token;
    });
    await expect(session.call(async (token) => token)).resolves.toBe('tok-2');
    expect(source.getToken).toHaveBeenCalledTimes(2);
  });

  it('renews once for requests refused together', async () => {
    const source = tokens();
    const session = new DgiiSession(source, 'org-1', certificate);
    const request = async (token: string) => {
      if (token === 'tok-1') throw refusedToken();
      return token;
    };
    await expect(Promise.all([session.call(request), session.call(request), session.call(request)])).resolves.toEqual(['tok-2', 'tok-2', 'tok-2']);
    expect(source.invalidate).toHaveBeenCalledTimes(1);
    expect(source.getToken).toHaveBeenCalledTimes(2);
  });

  it('stops at a second refusal, of a token issued moments before: a configuration, not an outage', async () => {
    const session = new DgiiSession(tokens(), 'org-1', certificate);
    const request = jest.fn(async () => {
      throw refusedToken();
    });
    const failure = await session.call(request).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DgiiSessionRefusedError);
    expect(failure).toMatchObject({
      messageKey: 'einvoicing.transport.authority_session_refused',
      delivery: FiscalDelivery.NOT_DELIVERED,
      httpStatus: 401,
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('leaves every other failure alone: no renewal, the same error', async () => {
    const source = tokens();
    const session = new DgiiSession(source, 'org-1', certificate);
    const outage = new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.UNKNOWN, 502, 'HTTP 502');
    await expect(session.call(async () => Promise.reject(outage))).rejects.toBe(outage);
    expect(source.invalidate).not.toHaveBeenCalled();
    expect(source.getToken).toHaveBeenCalledTimes(1);
  });

  it('reports a renewal that failed as nothing delivered: the request was never repeated', async () => {
    const source = tokens();
    source.getToken.mockResolvedValueOnce('tok-1').mockRejectedValueOnce(new ServiceUnavailableError('einvoicing.transport.authority_unreachable'));
    const session = new DgiiSession(source, 'org-1', certificate);
    await expect(session.call(async () => Promise.reject(refusedToken()))).rejects.toMatchObject({
      messageKey: 'einvoicing.transport.authority_unreachable',
      delivery: FiscalDelivery.NOT_DELIVERED,
    });
  });

  it('passes on a refusal of the credentials met while renewing, as it is', async () => {
    const source = tokens();
    const refused = new DgiiCredentialsRefusedError(['El RNC del certificado no está delegado']);
    source.getToken.mockResolvedValueOnce('tok-1').mockRejectedValueOnce(refused);
    const session = new DgiiSession(source, 'org-1', certificate);
    await expect(session.call(async () => Promise.reject(refusedToken()))).rejects.toBe(refused);
  });
});
