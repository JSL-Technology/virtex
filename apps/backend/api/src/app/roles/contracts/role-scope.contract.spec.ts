import { permissionsIn, roleCountsIn, rolesIn } from './role-scope.contract';

/** Which of a person's roles count in one company (FU-31). */
describe('the roles that count in a company', () => {
  const roles = [
    { name: 'Cajera en A', organizationId: 'A', permissions: ['pos:sell'] },
    { name: 'Administradora en B', organizationId: 'B', permissions: ['*'] },
    { name: 'Soporte', organizationId: null, permissions: ['support:read', 'pos:sell'] },
  ];

  it('are the ones of that company and the platform ones', () => {
    expect(rolesIn(roles, 'A').map((role) => role.name)).toEqual(['Cajera en A', 'Soporte']);
    expect(permissionsIn(roles, 'A')).toEqual(['pos:sell', 'support:read']);
    expect(permissionsIn(roles, 'B')).toEqual(['*', 'support:read', 'pos:sell']);
  });

  it('are only the platform ones when there is no company', () => {
    expect(rolesIn(roles, null).map((role) => role.name)).toEqual(['Soporte']);
    expect(rolesIn(undefined, 'A')).toEqual([]);
  });

  it('refuses to guess about a role read without its company', () => {
    expect(() => roleCountsIn({ permissions: ['*'] } as never, 'A')).toThrow('without the company');
  });
});
