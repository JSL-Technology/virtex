import { ArgumentsHost } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import { I18nExceptionFilter } from './i18n-exception.filter';
import { I18nService } from './i18n.service';
import { BadRequestError, ServiceUnavailableError } from './localized.exception';

/** What a database refusal tells the reader (QA A-17). */
describe('I18nExceptionFilter: duplicates', () => {
  function reply(driverError: Record<string, unknown>) {
    const sent: Array<{ body: Record<string, unknown>; status: number }> = [];
    const adapter = {
      reply: (_res: unknown, body: Record<string, unknown>, status: number) => sent.push({ body, status }),
      getRequestUrl: () => '/api/v1/inventory',
    };
    const filter = new I18nExceptionFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost, new I18nService());
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST' }), getResponse: () => ({}) }),
    } as unknown as ArgumentsHost;
    filter.catch(new QueryFailedError('INSERT …', [], Object.assign(new Error('duplicate key'), driverError)), host);
    return sent[0];
  }

  it('names the field and the value already taken, without the tenant column', () => {
    const { body, status } = reply({
      code: '23505',
      detail: 'Key (organization_id, sku)=(02c26dba-611f-4a7e-a30b-bb9ff8033270, QA-DUP-1) already exists.',
    });
    expect(status).toBe(409);
    expect(body['messageKey']).toBe('errors.duplicate_value');
    expect(body['params']).toEqual({ field: expect.any(String), value: 'QA-DUP-1' });
    expect(body['fieldErrors']).toEqual([expect.objectContaining({ property: 'sku' })]);
  });

  it('keeps the generic message for a column it has no label for (nothing about the schema leaks)', () => {
    const { body } = reply({ code: '23505', detail: 'Key (organization_id, zz_internal_hash)=(x, y) already exists.' });
    expect(body['messageKey']).toBe('errors.record_with_data_already_exists');
    expect(body['params']).toEqual({});
  });

  it('keeps the generic message for a composite key', () => {
    const { body } = reply({ code: '23505', detail: 'Key (organization_id, code, name)=(x, A, "B, C") already exists.' });
    expect(body['messageKey']).toBe('errors.record_with_data_already_exists');
  });
});

/**
 * A day the calendar does not have reached the database and answered a 500 (FINB-14: an asset
 * bought on the 30th of February). The DTOs refuse it now; the filter is the net under any that
 * does not, and it says what is wrong.
 */
describe('I18nExceptionFilter: impossible dates', () => {
  function reply(code: string) {
    const sent: Array<{ body: Record<string, unknown>; status: number }> = [];
    const adapter = {
      reply: (_res: unknown, body: Record<string, unknown>, status: number) => sent.push({ body, status }),
      getRequestUrl: () => '/api/v1/fixed-assets',
    };
    const filter = new I18nExceptionFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost, new I18nService());
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST' }), getResponse: () => ({}) }),
    } as unknown as ArgumentsHost;
    filter.catch(
      new QueryFailedError('INSERT …', [], Object.assign(new Error('date/time field value out of range: "2026-02-30"'), { code })),
      host,
    );
    return sent[0];
  }

  it.each(['22008', '22007'])('answers %s as a 400 that names the date, not a 500', (code) => {
    const { status, body } = reply(code);
    expect(status).toBe(400);
    expect(body['code']).toBe('INVALID_DATE');
    expect(body['messageKey']).toBe('errors.invalid_date');
    expect(JSON.stringify(body)).not.toContain('2026-02-30"');
  });
});

describe('I18nExceptionFilter: database availability (AUDIT-002)', () => {
  function reply(exception: unknown) {
    const sent: Array<{ body: Record<string, unknown>; status: number; headers: Record<string, string> }> = [];
    const headers: Record<string, string> = {};
    const adapter = {
      setHeader: (_res: unknown, name: string, value: string) => (headers[name] = value),
      reply: (_res: unknown, body: Record<string, unknown>, status: number) => sent.push({ body, status, headers }),
      getRequestUrl: () => '/api/v1/x',
    };
    const filter = new I18nExceptionFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost, new I18nService());
    const host = {
      switchToHttp: () => ({ getResponse: () => ({}), getRequest: () => ({ url: '/x', method: 'GET', headers: {} }) }),
    } as unknown as ArgumentsHost;
    filter.catch(exception, host);
    return sent[0];
  }
  const queryFailure = (code: string, message = 'x') =>
    new QueryFailedError('select 1', [], Object.assign(new Error(message), { code }));

  it('answers a saturated pool with 503 SERVER_BUSY and a Retry-After', () => {
    const { status, body, headers } = reply(new Error('timeout exceeded when trying to connect'));
    expect(status).toBe(503);
    expect(body.code).toBe('SERVER_BUSY');
    expect(headers['Retry-After']).toBe('5');
  });

  it('answers a request that waited its whole turn the same way, with the same Retry-After', () => {
    const { status, body, headers } = reply(new ServiceUnavailableError('errors.server_busy', {}, 'SERVER_BUSY'));
    expect(status).toBe(503);
    expect(body.code).toBe('SERVER_BUSY');
    expect(headers['Retry-After']).toBe('5');
  });

  it.each(['57P01', '57P03', '53300', '08006'])('answers SQLSTATE %s with 503 DATABASE_UNAVAILABLE', (code) => {
    const { status, body } = reply(queryFailure(code));
    expect(status).toBe(503);
    expect(body.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('answers an unreachable server with 503 DATABASE_UNAVAILABLE', () => {
    const { status, body } = reply(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }));
    expect(status).toBe(503);
    expect(body.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('answers a statement cut by its timeout with 503 DATABASE_TIMEOUT', () => {
    const { status, body } = reply(queryFailure('57014'));
    expect(status).toBe(503);
    expect(body.code).toBe('DATABASE_TIMEOUT');
  });

  it('answers a lock that could not be taken with 409', () => {
    expect(reply(queryFailure('55P03')).status).toBe(409);
  });

  it('keeps an RLS refusal a 500 — it is a defect, not an availability problem', () => {
    const { status } = reply(queryFailure('42501', 'new row violates row-level security policy for table "x"'));
    expect(status).toBe(500);
  });

  it('keeps any other database error a 500 (not every failure is a 503)', () => {
    expect(reply(queryFailure('42P01')).status).toBe(500);
    expect(reply(new Error('boom')).status).toBe(500);
  });
});

/**
 * The public API answers a failure as RFC 9457 states it (ADR-0017): a program decides on `code`,
 * and the sentence it shows is already written, in the language it asked for.
 */
describe('I18nExceptionFilter: the public API', () => {
  function reply(url: string, exception: unknown) {
    const sent: Array<{ body: Record<string, unknown>; status: number }> = [];
    const headers: Record<string, string> = {};
    const adapter = {
      reply: (_res: unknown, body: Record<string, unknown>, status: number) => sent.push({ body, status }),
      setHeader: (_res: unknown, name: string, value: string) => (headers[name] = value),
      getRequestUrl: () => url,
    };
    const filter = new I18nExceptionFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost, new I18nService());
    const host = { switchToHttp: () => ({ getRequest: () => ({ method: 'GET', id: 'req-1' }), getResponse: () => ({}) }) } as unknown as ArgumentsHost;
    filter.catch(exception, host);
    return { ...sent[0], headers };
  }

  it('answers a problem, worded, with the request it belongs to', () => {
    const { body, status, headers } = reply('/api/v1/public/customers?cursor=abc', new BadRequestError('common.invalid_cursor'));
    expect(status).toBe(400);
    expect(headers['content-type']).toBe('application/problem+json');
    expect(body).toEqual({
      type: 'urn:virtex:problem:common.invalid-cursor',
      title: 'Bad Request',
      status: 400,
      detail: expect.stringContaining('nextCursor'),
      code: 'common.invalid_cursor',
      instance: '/api/v1/public/customers',
      requestId: 'req-1',
    });
  });

  it('writes every code one way, whichever way it is kept inside', () => {
    const { body } = reply('/api/v1/public/invoices', new QueryFailedError('INSERT …', [], Object.assign(new Error('out of range'), { code: '22008' })));
    expect(body).toMatchObject({ code: 'invalid_date', type: 'urn:virtex:problem:invalid-date' });
  });

  it('answers a pool that ran out as busy, not as broken', () => {
    const { body, status } = reply('/api/v1/public/customers', new Error('timeout exceeded when trying to connect'));
    expect(status).toBe(503);
    expect(body).toMatchObject({ code: 'server_busy', detail: expect.not.stringContaining('timeout') });
  });

  it('says of what it did not expect only that it failed', () => {
    const { body, status } = reply('/api/v1/public/customers', new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('10.0.0.5');
  });

  it.each(['/api/v1/customers', '/api/v1/publications', '/api/v1/customers?next=/v1/public/'])('leaves the screens their own shape: %s', (url) => {
    const { body, headers } = reply(url, new BadRequestError('common.invalid_cursor'));
    expect(headers).toEqual({});
    expect(body).toMatchObject({ statusCode: 400, messageKey: 'common.invalid_cursor' });
  });
});
