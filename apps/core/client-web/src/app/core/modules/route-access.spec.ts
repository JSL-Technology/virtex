import type { PlatformModule } from '@virtex/shared/types';
import { accessDenial, canAccess, type AccessRequirement } from './route-access';
import { AUTHENTICATED_ONLY } from './module-manifest';

/** The one rule for offering and opening a window: the role, then the company's products, then its plan. */
describe('route access', () => {
  const holder = (permissions: string[], features: string[], modules: PlatformModule[] = ['ventas', 'reportes', 'inteligencia']) => ({
    hasPermissions: (required: readonly string[]) => required.every((p) => permissions.includes(p)),
    hasModule: (module: PlatformModule) => modules.includes(module),
    hasFeature: (feature: string) => features.includes(feature),
  });

  it('a window with no feature needs only its permission', () => {
    expect(canAccess(holder(['invoices:view'], []), { permission: 'invoices:view' })).toBe(true);
    expect(accessDenial(holder([], []), { permission: 'invoices:view' })).toBe('permission');
    expect(canAccess(holder([], []), { permission: AUTHENTICATED_ONLY })).toBe(true);
  });

  it('a window behind a plan feature needs the permission and the feature', () => {
    const anomalies: AccessRequirement = { permission: 'ai_anomalies:view', feature: 'ai_anomalies' };
    expect(canAccess(holder(['ai_anomalies:view'], ['ai_anomalies']), anomalies)).toBe(true);
    expect(accessDenial(holder(['ai_anomalies:view'], []), anomalies)).toBe('plan');
  });

  /** Collections lists what customers owe: with only its own permission the server refused every read. */
  it('a window that cannot read anything without a second permission asks for both', () => {
    const collections: AccessRequirement = { permission: 'collections:view', alsoNeeds: ['accounts_receivable:view'] };
    expect(accessDenial(holder(['collections:view'], []), collections)).toBe('permission');
    expect(canAccess(holder(['collections:view', 'accounts_receivable:view'], []), collections)).toBe(true);
  });

  /** Data quality lists repeated customers, suppliers and products: any of them is a reason to open it. */
  it('a window that gathers several kinds of record opens to who holds one of their permissions', () => {
    const duplicates: AccessRequirement = { permission: AUTHENTICATED_ONLY, anyOf: ['customers:view', 'suppliers:view', 'products:view'] };
    expect(canAccess(holder(['suppliers:view'], []), duplicates)).toBe(true);
    expect(accessDenial(holder(['invoices:view'], []), duplicates)).toBe('permission');
    // «At least one of» is on top of what the window itself takes, not instead of it.
    expect(accessDenial(holder(['suppliers:view'], []), { ...duplicates, permission: 'reports:view_financial' })).toBe('permission');
  });

  it('the permission is said first: who may not open it learns nothing about the company', () => {
    expect(accessDenial(holder([], []), { permission: 'ai_anomalies:view', feature: 'ai_anomalies' })).toBe('permission');
    expect(accessDenial(holder([], [], []), { permission: 'payroll:view', module: 'rrhh' })).toBe('permission');
  });

  it('a window of a module no product of the company runs on is refused for the product, not the role', () => {
    // A company working under Retail: payroll is not one of its modules, whatever the person's role.
    const payroll: AccessRequirement = { permission: 'payroll:view', module: 'rrhh' };
    expect(accessDenial(holder(['payroll:view'], [], ['ventas', 'inventario']), payroll)).toBe('product');
    expect(canAccess(holder(['payroll:view'], [], ['rrhh']), payroll)).toBe(true);
  });

  it('the product is said before the plan: no plan of a product the company lacks would open it', () => {
    const anomalies: AccessRequirement = { permission: 'ai_anomalies:view', module: 'inteligencia', feature: 'ai_anomalies' };
    expect(accessDenial(holder(['ai_anomalies:view'], [], ['ventas']), anomalies)).toBe('product');
    expect(accessDenial(holder(['ai_anomalies:view'], [], ['inteligencia']), anomalies)).toBe('plan');
    expect(canAccess(holder(['ai_anomalies:view'], ['ai_anomalies'], ['inteligencia']), anomalies)).toBe(true);
  });
});
