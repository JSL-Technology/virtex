import { Environment, replaceProcessEnvironment } from '../environment';
import type { NumberFamilyName, TextFamilyName, VariableName } from '../variables';

/** Variables as a process is given them: always text, and only names that exist. */
export type Variables = Readonly<Partial<Record<VariableName | TextFamilyName | NumberFamilyName, string>>>;

/**
 * An environment for a test: a test process with what the test sets.
 *
 * It goes through the same declarations as the real one, so a test cannot run with a value no
 * process could have, nor with a variable that does not exist.
 */
export const environmentWith = (variables: Variables = {}): Environment => new Environment({ NODE_ENV: 'test', ...variables });

/**
 * The same for the code that asks for the environment of the process (`processEnvironment`,
 * `isDevLikeEnvironment`, the external effects). Set before each test and undone after it; what it
 * returns changes it in the middle of one, on top of what was set for all of them.
 */
export function useEnvironment(variables: Variables = {}): (changes?: Variables) => Environment {
  const set = (changes: Variables = {}): Environment => {
    const environment = environmentWith({ ...variables, ...changes });
    replaceProcessEnvironment(environment);
    return environment;
  };
  beforeEach(() => void set());
  afterEach(() => replaceProcessEnvironment(undefined));
  return set;
}
