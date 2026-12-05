import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { Observable, firstValueFrom, of } from 'rxjs';
import { AuthService } from '../services/auth';
import { permissionsGuard } from './permissions-guard';

/** The router's half of the access rule: an address does not open what the menu does not offer. */
describe('permissionsGuard', () => {
  const run = async (data: Record<string, unknown>, permissions: string[], features: string[], modules: string[] = ['inteligencia', 'reportes']) => {
    // Each run is its own module, so one case can ask several questions.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            resolveSession: () => of(true),
            hasPermissions: (required: string[]) => required.every((p) => permissions.includes(p)),
            hasFeature: (feature: string) => features.includes(feature),
            hasModule: (module: string) => modules.includes(module),
          },
        },
      ],
    });
    const route = { data } as unknown as ActivatedRouteSnapshot;
    const state = { url: '/e/qa/reports/anomalies' } as RouterStateSnapshot;
    const result = TestBed.runInInjectionContext(() => permissionsGuard(route, state)) as Observable<boolean | UrlTree>;
    const outcome = await firstValueFrom(result);
    const router = TestBed.inject(Router);
    return outcome instanceof UrlTree ? router.serializeUrl(outcome) : outcome;
  };

  afterEach(() => TestBed.resetTestingModule());

  it('opens when the role and the plan both allow it', async () => {
    await expect(run({ permissions: ['ai_anomalies:view'], feature: 'ai_anomalies' }, ['ai_anomalies:view'], ['ai_anomalies'])).resolves.toBe(true);
  });

  it('sends a plan that lacks the feature to the page that says so, naming the feature (IA-02)', async () => {
    await expect(run({ permissions: ['ai_anomalies:view'], feature: 'ai_anomalies' }, ['ai_anomalies:view'], [])).resolves.toBe(
      '/unauthorized?url=%2Fe%2Fqa%2Freports%2Fanomalies&feature=ai_anomalies',
    );
  });

  it('a missing permission says nothing about the plan', async () => {
    await expect(run({ permissions: ['ai_anomalies:view'], feature: 'ai_anomalies' }, [], [])).resolves.toBe(
      '/unauthorized?url=%2Fe%2Fqa%2Freports%2Fanomalies',
    );
  });

  it('a window of a module no product of the company runs on goes to the page that says so, naming the module', async () => {
    const anomalies = { permissions: ['ai_anomalies:view'], platformModule: 'inteligencia', feature: 'ai_anomalies' };
    // A company working under Retail: intelligence is none of its modules, whatever its plan says.
    await expect(run(anomalies, ['ai_anomalies:view'], ['ai_anomalies'], ['ventas', 'reportes'])).resolves.toBe(
      '/unauthorized?url=%2Fe%2Fqa%2Freports%2Fanomalies&module=inteligencia',
    );
    // With the product, the plan is the next question.
    await expect(run(anomalies, ['ai_anomalies:view'], [], ['inteligencia'])).resolves.toBe(
      '/unauthorized?url=%2Fe%2Fqa%2Freports%2Fanomalies&feature=ai_anomalies',
    );
    await expect(run(anomalies, ['ai_anomalies:view'], ['ai_anomalies'], ['inteligencia'])).resolves.toBe(true);
  });

  it('the permission is still said first: who may not open it learns nothing about the products', async () => {
    await expect(run({ permissions: ['payroll:view'], platformModule: 'rrhh' }, [], [], ['ventas'])).resolves.toBe(
      '/unauthorized?url=%2Fe%2Fqa%2Freports%2Fanomalies',
    );
  });
});
