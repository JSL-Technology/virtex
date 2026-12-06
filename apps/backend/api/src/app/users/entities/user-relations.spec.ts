import * as fs from 'fs';
import * as path from 'path';
import { getMetadataArgsStorage } from 'typeorm';
import { User } from './user.entity/user.entity';

/**
 * No entity loads a person's whole row along with itself.
 *
 * An eager relation is joined by every `find` on the entity that declares it, and serialised with
 * it wherever that entity is returned as it is. `Quote.owner` and `Customer.accountOwner` were
 * eager, so listing quotes or customers sent each salesperson's whole `users` row — e-mail, phone,
 * the identity provider's subject, the hash of a pending invitation, the storage key of their
 * photo — to everyone who could list them, for screens that read none of it. A relation to a
 * person is loaded when a query asks for it, and projected to what that response needs.
 */
describe('Relations to a person', () => {
  const sourceRoots = [path.resolve(__dirname, '../..'), path.resolve(__dirname, '../../../../../../../libs')];

  const entityFiles = (dir: string): string[] =>
    fs.existsSync(dir)
      ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : entityFiles(full);
          return entry.name.endsWith('.entity.ts') ? [full] : [];
        })
      : [];

  it('are never eager', () => {
    const files = sourceRoots.flatMap(entityFiles);
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) require(file);

    const targetsUser = (type: unknown): boolean => {
      if (type === 'User') return true;
      if (typeof type !== 'function') return false;
      if (type === User) return true;
      try {
        // `() => User`: a thunk, called with no argument, returns the class.
        return (type as () => unknown)() === User;
      } catch {
        return false;
      }
    };

    const eager = getMetadataArgsStorage()
      .relations.filter((relation) => relation.options.eager && targetsUser(relation.type))
      .map((relation) => `${(relation.target as { name?: string }).name ?? String(relation.target)}.${relation.propertyName}`);

    expect(eager).toEqual([]);
  });
});
