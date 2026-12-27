import { Controller, Get, Param } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AccessAuditPort } from '../contracts/audit/access-audit.contract';
import { AuditAccess } from '../contracts/audit/audit-access';
import { AccessAuditAdapter } from './access-audit.adapter';
import { AuditTrailService } from './audit.service';

@Controller('reports')
class ReportsController {
  @Get(':id/file')
  @AuditAccess({ entity: 'fiscal_return', action: 'EXPORT', identifiers: ['id', 'period', 'absent'] })
  file(@Param('id') id: string) {
    if (id === 'refused') throw new Error('refused');
    return { id };
  }

  @Get('list')
  list() {
    return [];
  }
}

/** `@AuditAccess` alone leaves the row: there is no second decorator to forget. */
describe('@AuditAccess', () => {
  let app: NestFastifyApplication;
  const record = jest.fn();
  let user: { id: string; organizationId: string } | undefined;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ReportsController],
      providers: [{ provide: AuditTrailService, useValue: { record } }, { provide: AccessAuditPort, useClass: AccessAuditAdapter }],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.getHttpAdapter().getInstance().addHook('onRequest', (req, _res, next) => {
      Object.assign(req, { user });
      next();
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  beforeEach(() => {
    record.mockReset().mockResolvedValue(undefined);
    user = { id: 'u1', organizationId: 'o1' };
  });
  afterAll(() => app.close());
  const get = async (url: string) => (await app.inject({ method: 'GET', url })).statusCode;

  it('records who took what, and which one', async () => {
    expect(await get('/reports/7/file?period=2026-12')).toBe(200);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('u1', 'fiscal_return', 'fiscal_return', 'EXPORT', { action: 'export', endpoint: 'GET /reports/7/file?period=2026-12', id: '7', period: '2026-12' }, undefined, expect.any(String), 'o1');
  });

  it('records nothing for a refused request, one nobody is behind, or an endpoint that does not ask', async () => {
    expect(await get('/reports/refused/file')).toBe(500);
    expect(await get('/reports/list')).toBe(200);
    user = undefined;
    expect(await get('/reports/7/file')).toBe(200);
    expect(record).not.toHaveBeenCalled();
  });

  it('answers all the same when the row cannot be written', async () => {
    record.mockRejectedValue(new Error('down'));
    expect(await get('/reports/7/file')).toBe(200);
  });
});
