/**
 * A collaborator of a unit test's subject: the members the test gives it, and nothing else.
 *
 * Reading any other member throws, naming the collaborator and the member — `invoices.db.run was
 * used, but the test did not provide it` — where an object literal answers `undefined` and the
 * subject fails later, somewhere else (`this.db.run is not a function`, `Cannot read properties of
 * undefined (reading 'transaction')`). A test that does not give a collaborator at all passes
 * `testDouble('name')`: any use of it is the same clear failure.
 *
 * Specs used to build a service with `Object.create(Service.prototype)` and assign the private
 * fields they thought it read. The constructor never ran, so when it changed nothing failed to
 * compile, and the service read `undefined` at run time. A service built for a test goes through
 * its constructor (a factory in its module's `testing/` folder), with these as its collaborators.
 *
 * Tooling reads a few members of any object to learn what it is — `await` reads `then`, Jest's
 * printer and matchers `toJSON`, `asymmetricMatch`, `$$typeof`, `nodeType`, and symbols. Those
 * answer what a plain object would (as do `Object.prototype`'s own members), so a double can be
 * awaited, compared and printed in a failure message. The names of `members` are checked against
 * the collaborator's type: a member the collaborator no longer has does not compile.
 */
export function testDouble<T>(name: string, members: Partial<{ [K in keyof T]: unknown }> = {}): T {
  const given = members as Record<PropertyKey, unknown>;
  return new Proxy(given, {
    get(target, property, receiver) {
      if (property in target) return Reflect.get(target, property, receiver);
      if (typeof property === 'symbol' || INTROSPECTED.has(property)) return undefined;
      throw new Error(`${name}.${property} was used, but the test did not provide it`);
    },
  }) as T;
}

/** What `await`, Jest's matchers and its printer read of an object before using it. */
const INTROSPECTED = new Set(['then', 'toJSON', 'asymmetricMatch', '$$typeof', 'nodeType', '@@__IMMUTABLE_ITERABLE__@@', '@@__IMMUTABLE_RECORD__@@']);
