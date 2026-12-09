import { CallHandler, Controller, ExecutionContext, Get, Injectable, Module, NestInterceptor, Provider } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Observable } from 'rxjs';
import { UploadInterceptor } from '../../common/uploads/upload.interceptor';
import { TenancyModule } from './tenancy.module';
import { TenantConnectionInterceptor } from './tenant-connection.interceptor';

/**
 * What a module registers as global interceptors, in the order it registers them: the class, or the
 * provider itself when it is not a class provider (so a factory added later shows up, not vanishes).
 */
function globalInterceptors(module: object): unknown[] {
  const providers = (Reflect.getMetadata('providers', module) ?? []) as Provider[];
  return providers.flatMap((provider) =>
    typeof provider === 'object' && provider.provide === APP_INTERCEPTOR ? ['useClass' in provider ? provider.useClass : provider] : [],
  );
}

/** Every non-test source file of the API, for the assertion that nothing else registers these. */
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}

describe('TenancyModule', () => {
  it('reads an upload before it pins a connection: the upload interceptor is registered first', () => {
    // The order of global interceptors is the order of this array (see the test below), and the
    // upload must be read — within its route's limits — before a pooled connection is held for it.
    expect(globalInterceptors(TenancyModule)).toEqual([UploadInterceptor, TenantConnectionInterceptor]);
  });

  it('is the only place either of them is registered, so their order cannot be split or doubled', () => {
    // A second registration — another module's provider, `app.useGlobalInterceptors` in main.ts, or
    // `@UseInterceptors` on a controller — would run one of them again, or out of this order.
    const registers = /(useClass:\s*|useGlobalInterceptors\([^)]*?|UseInterceptors\([^)]*?)\b(UploadInterceptor|TenantConnectionInterceptor)\b/;
    const root = path.resolve(__dirname, '..', '..', '..');
    const registrations = sourceFiles(root)
      .filter((file) => registers.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file));
    expect(registrations).toEqual([path.join('app', 'shared', 'tenancy', 'tenancy.module.ts')]);
  });

  describe('the premise: global interceptors run in the order one module registers them', () => {
    const calls: string[] = [];

    @Injectable()
    class First implements NestInterceptor {
      intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
        calls.push('first');
        return next.handle();
      }
    }

    @Injectable()
    class Second implements NestInterceptor {
      intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
        calls.push('second');
        return next.handle();
      }
    }

    @Controller('order')
    class OrderController {
      @Get()
      handle() {
        calls.push('handler');
        return {};
      }
    }

    @Module({
      controllers: [OrderController],
      providers: [
        { provide: APP_INTERCEPTOR, useClass: First },
        { provide: APP_INTERCEPTOR, useClass: Second },
      ],
    })
    class OrderedModule {}

    let app: NestFastifyApplication;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({ imports: [OrderedModule] }).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    });

    afterAll(async () => {
      await app?.close();
    });

    it('so a framework upgrade that changed it would fail here, not in production', async () => {
      const response = await app.inject({ method: 'GET', url: '/order' });
      expect(response.statusCode).toBe(200);
      expect(calls).toEqual(['first', 'second', 'handler']);
    });
  });
});
