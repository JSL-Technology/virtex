import { schemaSynchronization } from './schema-synchronization';

describe('schemaSynchronization (AUDIT-011)', () => {
  it("reads the value strictly: the string 'false' does not enable it", () => {
    expect(schemaSynchronization('false', 'development')).toBe(false);
    expect(schemaSynchronization(undefined, 'production')).toBe(false);
    expect(schemaSynchronization('', 'production')).toBe(false);
    expect(schemaSynchronization('1', 'development')).toBe(false);
  });

  it('enables it in development and test when asked for', () => {
    expect(schemaSynchronization(true, 'development')).toBe(true);
    expect(schemaSynchronization('true', 'test')).toBe(true);
  });

  it('stops the process when a deployment asks for it, instead of ignoring the request', () => {
    for (const env of ['production', 'staging', undefined]) {
      expect(() => schemaSynchronization('true', env)).toThrow(/migrations only/);
    }
  });
});
