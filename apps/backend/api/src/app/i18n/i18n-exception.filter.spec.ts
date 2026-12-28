import { ArgumentsHost } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import { I18nExceptionFilter } from './i18n-exception.filter';
import { I18nService } from './i18n.service';
import { AmountOutOfRangeError, lineAmount } from '@virtex/shared/money';
import { BadRequestError } from './localized.exception';

/** What a database refusal tells the reader (QA A-17). */
describe('I18nExceptionFilter: duplicates', () => {
  function reply(driverError: Record<string, unknown>, dataSource?: unknown) {
    const sent: Array<{ body: Record<string, unknown>; status: number }> = [];
    const adapter = {
      reply: (_res: unknown, body: Record<string, unknown>, status: number) => sent.push({ body, status }),
      getRequestUrl: () => '/api/v1/inventory',
    };
    const filter = new I18nExceptionFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost, new I18nService(), dataSource as never);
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

  /**
   * Under row-level security — every tenant table, as the application connects — PostgreSQL leaves
   * the detail out; the constraint's name still names the field, through the entity's own index.
   */
  it('names the field from the unique index when the database withholds the detail', () => {
    const dataSource = {
      isInitialized: true,
      entityMetadatas: [
        {
          indices: [
            { isUnique: true, name: 'UQ_products_organization_scale_plu', columns: [{ propertyName: 'organizationId' }, { propertyName: 'scalePlu' }] },
            { isUnique: true, name: 'UQ_composite', columns: [{ propertyName: 'organizationId' }, { propertyName: 'code' }, { propertyName: 'name' }] },
          ],
          uniques: [],
        },
      ],
    };
    const { body, status } = reply({ code: '23505', constraint: 'UQ_products_organization_scale_plu' }, dataSource);
    expect(status).toBe(409);
    expect(body['messageKey']).toBe('errors.duplicate_field');
    expect(body['params']).toEqual({ field: expect.any(String) });
    expect(body['fieldErrors']).toEqual([expect.objectContaining({ property: 'scalePlu' })]);
    expect(reply({ code: '23505', constraint: 'UQ_composite' }, dataSource).body['messageKey']).toBe('errors.record_with_data_already_exists');
    expect(reply({ code: '23505', constraint: 'UQ_unknown' }, dataSource).body['messageKey']).toBe('errors.record_with_data_already_exists');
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

/** The sentence named a section of settings by hand; now the refusal says which one (auditoría V-34). */
describe('I18nExceptionFilter: where it is solved', () => {
  function reply(exception: unknown) {
    const sent: Array<Record<string, unknown>> = [];
    const adapter = { reply: (_res: unknown, body: Record<string, unknown>) => sent.push(body), getRequestUrl: () => '/api/v1/invoices' };
    const host = { switchToHttp: () => ({ getRequest: () => ({ method: 'POST' }), getResponse: () => ({}) }) } as unknown as ArgumentsHost;
    new I18nExceptionFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost, new I18nService()).catch(exception, host);
    return sent[0];
  }

  it('goes with the refusal, when there is one place', () => {
    expect(reply(new BadRequestError('invoices.issuer_tax_id_required'))['remedy']).toEqual({
      labelKey: 'remedy.complete_company_profile',
      destination: { type: 'settings_company' },
    });
    expect(reply(new BadRequestError('invoices.line_p1_has_no_price_enter', { p1: 1 }))['remedy']).toBeUndefined();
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

  /** Each figure valid by itself, and together more than an amount can hold: the caller's document, not our failure. */
  it('answers figures that come to more than an amount can hold as the caller\'s mistake', () => {
    let thrown: unknown;
    try {
      lineAmount(999_999_999, 999_999_999, 'DOP');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AmountOutOfRangeError);
    const { body, status } = reply('/api/v1/invoices', thrown);
    expect(status).toBe(400);
    expect(body).toMatchObject({ messageKey: 'errors.value_out_of_range' });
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
